#!/usr/bin/env python3
"""Create a byte-reproducible native LD2 board archive from a production Vite build."""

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

from manage import BASE, RELEASE, SERVER_COMMIT, require, tree_manifest, worker_id


def pack(dist, revision, output):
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
    info = {"release": RELEASE, "version": BASE, "backend": SERVER_COMMIT, "revision": revision,
            "ui_sha256": hashlib.sha256(files).hexdigest(), "worker": worker}
    here = Path(__file__).resolve().parent
    content = {"UI_SHA256SUMS": files, "release.json": (json.dumps(info, indent=2) + "\n").encode(),
               "manage.py": (here / "manage.py").read_text("utf-8").encode(),
               "UPGRADE.zh-CN.md": (here / "UPGRADE.zh-CN.md").read_text("utf-8").encode(),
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
                header.mode = 0o644
                archive.addfile(header, io.BytesIO(data))

            for name, data in sorted(content.items()):
                add(name, data)
            for line in files.decode("utf-8").splitlines():
                sha, name = line.split("  ", 1)
                data = (dist / name.removeprefix("ui-dist/")).read_bytes()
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
    parser.add_argument("--output", type=Path, default=Path(f"paperclip-{RELEASE}.tar.gz"))
    args = parser.parse_args()
    pack(args.dist, args.revision, args.output)
