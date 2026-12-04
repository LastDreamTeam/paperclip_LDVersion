"""Check candidate archive closure using disposable build artifacts."""

import hashlib
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import build
from manage import BOOKWORM_PROBE, CODEX, CODEX_HELPER_MODULE, CODEX_HELPER_SHA256, CODEX_SECURITY_CONFIG, CODEX_TRANSPORT, CONTROLLER, EXECUTOR, PLATFORM, RELEASE, RUNNER, RUNNER_VENDOR, RUNTIME, SUMMARY_SKILL


class NativeArchiveTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.here = self.root / "scripts/zh-native"
        self.here.mkdir(parents=True)
        self.dist = self.root / "ui/dist"
        (self.dist / "assets").mkdir(parents=True)
        self.revision = "c" * 40
        (self.dist / "index.html").write_text('<!doctype html><script src="/assets/candidate.js"></script>')
        (self.dist / "assets/candidate.js").write_text(self.revision)
        (self.dist / "sw.js").write_text('const BUILD_ID = "candidate";\n')
        self.runner = self.root / "runner"
        self.runner.write_bytes(b"test runner artifact")
        self.runner_sha256 = hashlib.sha256(self.runner.read_bytes()).hexdigest()
        self.roots = {"server": self.root / "server", "adapter": self.root / "packages/adapters/codex-local",
                      "skills": self.root / "packages/skills-catalog"}
        for name in RUNTIME:
            if name == RUNNER:
                continue
            path = self.source(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(name)
        self.source(BOOKWORM_PROBE).write_text(self.runner_sha256 + " --build-metadata bin/ld-bookworm-x64/paperclip-runnerd")
        self.source(CONTROLLER).write_text("bookwormRunnerCandidate")
        self.source(PLATFORM).write_text("/lib64/ld-linux-x86-64.so.2")
        self.source("server/dist/services/agent-runner-selection.js").write_text("localBookwormCodexRunnerSupported")
        self.source(EXECUTOR).write_text('resolvePaperclipRunnerBinaryAsync(undefined, "remote")')
        self.source(CODEX).write_text("resolveCodexLocalCli")
        self.source(CODEX_SECURITY_CONFIG).write_text("function codexFilesystemOverride() {}")
        self.source(CODEX_TRANSPORT).write_text("applyBookwormCodexSandboxTool localCodexCommandSource")
        self.source(CODEX_HELPER_MODULE).write_text(CODEX_HELPER_SHA256)
        skill_bytes = self.source(SUMMARY_SKILL).read_bytes()
        skill_hash = hashlib.sha256(skill_bytes).hexdigest()
        content_hash = hashlib.sha256(json.dumps(
            [{"path": "SKILL.md", "sha256": skill_hash}], separators=(",", ":")).encode()).hexdigest()
        catalog = {"skills": [{"key": "paperclipai/bundled/paperclip-operations/summarize-status",
                              "files": [{"path": "SKILL.md", "kind": "skill", "sizeBytes": len(skill_bytes), "sha256": skill_hash}],
                              "contentHash": f"sha256:{content_hash}"}]}
        for name in ("skills/generated/catalog.json", "skills/dist/generated/catalog.json"):
            self.source(name).write_text(json.dumps(catalog))
        for name in ("manage.py", "verify-codex.mjs", "UPGRADE.zh-CN.md", "CODEX.zh-CN.md"):
            (self.here / name).write_text(name)
        (self.root / "LICENSE").write_text("test license")
        self.output = self.root / f"paperclip-{RELEASE}.tar.gz"

    def source(self, name):
        if name.startswith(RUNNER_VENDOR):
            return self.root / "packages/paperclip-runner/dist" / name.removeprefix(RUNNER_VENDOR)
        group, relative = name.split("/", 1)
        return self.roots[group] / relative

    def pack(self):
        with patch.object(build, "__file__", str(self.here / "build.py")), \
                patch.object(build, "RUNNER_SHA256", self.runner_sha256):
            with redirect_stdout(io.StringIO()):
                build.pack(self.dist, self.revision, self.runner, self.output)

    def test_archive_contains_every_runtime_file_and_verifiable_manifest(self):
        self.pack()
        with tarfile.open(self.output) as archive:
            names = set(archive.getnames())
            self.assertTrue({"runtime/" + name for name in RUNTIME}.issubset(names))
            manifest = archive.extractfile("RUNTIME_SHA256SUMS").read()
            for line in manifest.decode().splitlines():
                expected, name = line.split("  ", 1)
                self.assertEqual(hashlib.sha256(archive.extractfile(name).read()).hexdigest(), expected)
            metadata = json.loads(archive.extractfile("release.json").read())
            self.assertEqual(metadata["release"], RELEASE)
            self.assertEqual(metadata["runtime_sha256"], hashlib.sha256(manifest).hexdigest())
            self.assertEqual(archive.getmember("runtime/" + RUNNER).mode, 0o755)
            for name in (CODEX_SECURITY_CONFIG, CODEX_SECURITY_CONFIG + ".map"):
                self.assertEqual(archive.extractfile("runtime/" + name).read(), self.source(name).read_bytes())
            self.assertEqual(archive.extractfile("runtime/" + SUMMARY_SKILL).read(), self.source(SUMMARY_SKILL).read_bytes())

    def test_stale_compiled_runner_sdk_is_rejected(self):
        self.source(CODEX_SECURITY_CONFIG).write_text("// previous SDK build")
        with self.assertRaisesRegex(ValueError, "Rebuild the Runner SDK"):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_stale_provider_helper_is_rejected(self):
        self.source(CODEX_HELPER_MODULE).write_text("// stale artifact")
        with self.assertRaisesRegex(ValueError, "Rebuild the Runner SDK"):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_stale_catalog_build_is_rejected_without_an_archive(self):
        self.source("skills/dist/generated/catalog.json").write_text('{"skills":["stale"]}\n')
        with self.assertRaisesRegex(ValueError, "both packaged manifests match"):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_typescript_catalog_formatting_is_accepted(self):
        manifest = self.source("skills/dist/generated/catalog.json")
        manifest.write_text(json.dumps(json.loads(manifest.read_text()), indent=4))
        self.pack()
        self.assertTrue(self.output.is_file())

    def test_missing_new_probe_is_rejected_without_an_archive(self):
        self.source(BOOKWORM_PROBE).unlink()
        with self.assertRaises(FileNotFoundError):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_matching_stale_catalogs_are_rejected_without_an_archive(self):
        self.source(SUMMARY_SKILL).write_text("Changed after both manifest builds.")
        with self.assertRaisesRegex(ValueError, "file hash or size is stale"):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_matching_stale_content_hashes_are_rejected_without_an_archive(self):
        catalog = json.loads(self.source("skills/generated/catalog.json").read_text())
        catalog["skills"][0]["contentHash"] = "sha256:" + "0" * 64
        for name in ("skills/generated/catalog.json", "skills/dist/generated/catalog.json"):
            self.source(name).write_text(json.dumps(catalog))
        with self.assertRaisesRegex(ValueError, "content hash is stale"):
            self.pack()
        self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
