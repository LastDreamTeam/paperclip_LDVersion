"""Stage the official Paperclip 2026.1202.0 Linux/amd64 Bookworm Runner."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request


REGISTRY = "https://ghcr.io/v2/paperclipai/paperclip-runner"
INDEX = "d5ce17623db1870915f95f1fd25f0db404af144b6923e14c2c3bf06ce6044c97"
MANIFEST = "d4529d53c6577ccdc87052e50e2162701f8f11d5e5c5bbab3566b405292fef68"
LAYER = "40e957747d1ef0cf52dcab9a1b4b26bc0b77b0cb154e7ebcafdbad7e27591c74"
BINARY = "762aa38ca9839cf1be799e719c4895b0edacfc5bc91f64e5b709c750788e2566"
MEMBER = "runner-package/dist/bin/paperclip-runnerd"
SOURCE_STAGE = (Path(__file__).resolve().parents[1] / "packages/paperclip-runner"
                / "dist/bin/ld-bookworm-x64/paperclip-runnerd")


def fetch(destination):
    token_url = "https://ghcr.io/token?service=ghcr.io&scope=repository:paperclipai/paperclip-runner:pull"
    with urllib.request.urlopen(token_url, timeout=60) as response:
        token = json.load(response)["token"]

    def registry_get(url, accept):
        request = urllib.request.Request(url, headers={"Accept": accept})
        # Authorization is valid at GHCR only. Redirects to the blob CDN use
        # their own signed URL, and must never receive the registry token.
        request.add_unredirected_header("Authorization", "Bearer " + token)
        return urllib.request.urlopen(request, timeout=90)

    def manifest(digest, media_type):
        with registry_get(f"{REGISTRY}/manifests/sha256:{digest}", media_type) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Unexpected OCI manifest SHA-256")
        return json.loads(data)

    index = manifest(INDEX, "application/vnd.oci.image.index.v1+json")
    if not any(item["digest"] == f"sha256:{MANIFEST}"
               and item.get("platform", {}).get("os") == "linux"
               and item["platform"].get("architecture") == "amd64"
               for item in index["manifests"]):
        raise ValueError("Expected Linux/amd64 manifest missing from OCI index")
    image = manifest(MANIFEST, "application/vnd.oci.image.manifest.v1+json")
    layer = next(item for item in image["layers"] if item["digest"] == f"sha256:{LAYER}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        layer_path = Path(tmp, "layer")
        with registry_get(f"{REGISTRY}/blobs/sha256:{LAYER}", "*/*") as stream, layer_path.open("wb") as out:
            shutil.copyfileobj(stream, out)
        with layer_path.open("rb") as stream:
            if layer_path.stat().st_size != layer["size"] or hashlib.file_digest(stream, "sha256").hexdigest() != LAYER:
                raise ValueError("Unexpected Runner layer size or SHA-256")

        staged = Path(tmp, "paperclip-runnerd")
        with tarfile.open(layer_path, "r:gz") as archive:
            member = archive.getmember(MEMBER)
            if not member.isfile():
                raise ValueError("Runner layer member must be a regular file")
            with archive.extractfile(member) as source, staged.open("xb") as out:
                shutil.copyfileobj(source, out)
        with staged.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != BINARY:
                raise ValueError("Unexpected Runner executable SHA-256")
        staged.chmod(0o755)
        os.replace(staged, destination)
    print(f"{BINARY}  {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", nargs="?", type=Path, default=SOURCE_STAGE)
    destination = parser.parse_args().destination
    if destination.resolve() == SOURCE_STAGE:
        # A checkout on a different upstream revision must use its own Rust
        # build. Staging old protocol implementations into that tree is unsafe.
        source = "1ffe1fecb0d2dab06987d89069fe502842f75d9b"
        subprocess.run(["git", "diff", "--quiet", source, "--",
                        "packages/paperclip-runner/runner", "packages/paperclip-runner/protocol"],
                       cwd=Path(__file__).resolve().parents[1], check=True)
    fetch(destination)
