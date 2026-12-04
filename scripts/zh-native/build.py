#!/usr/bin/env python3
"""Package the reproducible native LD7 release from production UI, TypeScript and catalog builds."""

import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tarfile
import tempfile

from manage import (BASE, BOOKWORM_PROBE, CODEX, CODEX_HELPER_MODULE, CODEX_HELPER_SHA256, CODEX_SECURITY_CONFIG, CODEX_TRANSPORT, CONTROLLER, EXECUTOR, PLATFORM, RELEASE, RUNNER, RUNNER_SHA256, RUNNER_VENDOR, RUNTIME, SUMMARY_SKILL,
                    SERVER_COMMIT, digest, require, runtime_manifest, tree_manifest, worker_id)


def pack(dist, revision, runner, output):
    require(re.fullmatch(r"[0-9a-f]{40}", revision), "A full UI source commit is required.")
    require((dist / "index.html").read_text("utf-8").lstrip().lower().startswith("<!doctype html"),
            "Missing production index.html.")
    files = tree_manifest(dist)
    worker = worker_id(dist)
    entry = re.search(r'<script\b[^>]*\bsrc="/assets/([^"]+\.js)"', (dist / "index.html").read_text("utf-8"))
    require(entry and (dist / "assets" / entry[1]).is_file() and Path(entry[1]).stem == worker,
            "The service worker build ID does not match the production JavaScript entry.")
    require(any(revision.encode("ascii") in path.read_bytes() for path in (dist / "assets").glob("*.js")),
            "The requested UI source revision is absent from the compiled JavaScript.")
    here = Path(__file__).resolve().parent
    repo = here.parent.parent
    roots = {"server": repo / "server", "adapter": repo / "packages/adapters/codex-local",
             "skills": repo / "packages/skills-catalog"}
    runtime = {}
    for name in RUNTIME:
        group, path = name.split("/", 1)
        if name == RUNNER:
            runtime[name] = runner
        elif name.startswith(RUNNER_VENDOR):
            # The upstream server build vendors the compiled SDK from this directory.
            runtime[name] = repo / "packages/paperclip-runner/dist" / name.removeprefix(RUNNER_VENDOR)
        else:
            runtime[name] = roots[group] / path
    require(digest(runner) == RUNNER_SHA256, "Unexpected Bookworm Runner binary.")
    require("function codexFilesystemOverride(" in runtime[CODEX_SECURITY_CONFIG].read_text("utf-8"),
            "Rebuild the Runner SDK before packaging the Codex filesystem policy.")
    transport = runtime[CODEX_TRANSPORT].read_text("utf-8")
    require(CODEX_HELPER_SHA256 in runtime[CODEX_HELPER_MODULE].read_text("utf-8")
            and "applyBookwormCodexSandboxTool" in transport and "localCodexCommandSource" in transport,
            "Rebuild the Runner SDK before packaging the Debian 12 Codex helper integration.")
    require(RUNNER_SHA256 in runtime[BOOKWORM_PROBE].read_text("utf-8")
            and "--build-metadata" in runtime[BOOKWORM_PROBE].read_text("utf-8")
            and "bin/ld-bookworm-x64/paperclip-runnerd" in runtime[BOOKWORM_PROBE].read_text("utf-8")
            and "bookwormRunnerCandidate" in runtime[CONTROLLER].read_text("utf-8")
            and "/lib64/ld-linux-x86-64.so.2" in runtime[PLATFORM].read_text("utf-8")
            and "localBookwormCodexRunnerSupported" in runtime["server/dist/services/agent-runner-selection.js"].read_text("utf-8")
            and 'resolvePaperclipRunnerBinaryAsync(undefined, "remote")' in runtime[EXECUTOR].read_text("utf-8")
            and "resolveCodexLocalCli" in runtime[CODEX].read_text("utf-8"), "Rebuild the LD7 runtime packages before packaging.")
    catalog = json.loads(runtime["skills/generated/catalog.json"].read_text("utf-8"))
    require(catalog == json.loads(runtime["skills/dist/generated/catalog.json"].read_text("utf-8")),
            "Rebuild the skills catalog so both packaged manifests match.")
    summary = [entry for entry in catalog["skills"]
               if entry["key"] == "paperclipai/bundled/paperclip-operations/summarize-status"]
    skill_bytes = runtime[SUMMARY_SKILL].read_bytes()
    skill_hash = hashlib.sha256(skill_bytes).hexdigest()
    require(len(summary) == 1 and summary[0]["files"] == [
        {"path": "SKILL.md", "kind": "skill", "sizeBytes": len(skill_bytes), "sha256": skill_hash}],
        "Rebuild the skills catalog: the Summarizer file hash or size is stale.")
    content_hash = hashlib.sha256(json.dumps(
        [{"path": "SKILL.md", "sha256": skill_hash}], separators=(",", ":")).encode()).hexdigest()
    require(summary[0]["contentHash"] == f"sha256:{content_hash}",
            "Rebuild the skills catalog: the Summarizer content hash is stale.")
    runtime_files = runtime_manifest(runtime)
    info = {"release": RELEASE, "version": BASE, "backend": SERVER_COMMIT, "revision": revision,
            "ui_sha256": hashlib.sha256(files).hexdigest(), "runtime_sha256": hashlib.sha256(runtime_files).hexdigest(),
            "worker": worker}
    content = {"UI_SHA256SUMS": files, "RUNTIME_SHA256SUMS": runtime_files,
               "release.json": (json.dumps(info, indent=2) + "\n").encode(),
               "manage.py": (here / "manage.py").read_text("utf-8").encode(),
               "verify-codex.mjs": (here / "verify-codex.mjs").read_text("utf-8").encode(),
               "UPGRADE.zh-CN.md": (here / "UPGRADE.zh-CN.md").read_text("utf-8").encode(),
               "CODEX.zh-CN.md": (here / "CODEX.zh-CN.md").read_text("utf-8").encode(),
               "LICENSE": (here.parent.parent / "LICENSE").read_text("utf-8").encode()}
    content["SHA256SUMS"] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                                    for name, data in sorted(content.items())).encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with temporary.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw,
                                                       compresslevel=6, mtime=0) as gz, tarfile.open(
                                                           fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as archive:
            def add(name, data):
                header = tarfile.TarInfo(name)
                header.size = len(data)
                header.mode = 0o755 if name == "runtime/" + RUNNER else 0o644
                archive.addfile(header, io.BytesIO(data))

            for name, data in sorted(content.items()):
                add(name, data)
            for line in (files + runtime_files).decode("utf-8").splitlines():
                sha, name = line.split("  ", 1)
                path = runtime[name[8:]] if name.startswith("runtime/") else dist / name.removeprefix("ui-dist/")
                data = path.read_bytes()
                require(hashlib.sha256(data).hexdigest() == sha, f"Asset changed during packaging: {name}")
                add(name, data)
        os.replace(temporary, output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{hashlib.sha256(output.read_bytes()).hexdigest()}  {output.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=Path("ui/dist"))
    parser.add_argument("--revision", required=True)
    parser.add_argument("--runner", type=Path, required=True, help="verified official Bookworm linux/amd64 Runner")
    parser.add_argument("--output", type=Path, default=Path(f"paperclip-{RELEASE}.tar.gz"))
    args = parser.parse_args()
    pack(args.dist, args.revision, args.runner, args.output)
