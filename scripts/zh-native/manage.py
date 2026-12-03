#!/usr/bin/env python3
"""Stage, activate or roll back the LD2 board in an official managed npm install."""

import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


BASE = "2026.1202.0"
OLD = "2026.1117.0"
RELEASE = "ld-2026.1202.0-zh.2"
SERVER_COMMIT = "1ffe1fecb0d2dab06987d89069fe502842f75d9b"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        result = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
        return result.hexdigest()


def tree_manifest(root):
    """Inventory the whole directory, including files absent from a newer board."""
    require(root.is_dir() and not root.is_symlink(), f"Invalid UI directory: {root}")
    files = []
    for path in sorted(root.rglob("*"), key=lambda item: item.relative_to(root).as_posix()):
        require(not path.is_symlink(), f"Unexpected symlink: {path}")
        if path.is_dir():
            continue
        name = path.relative_to(root).as_posix()
        require(path.is_file() and "\n" not in name and "\\" not in name, f"Invalid asset: {path}")
        files.append(f"{digest(path)}  ui-dist/{name}\n")
    require(files, f"No static files in {root}")
    return "".join(files).encode("utf-8")


def tree_id(root):
    return hashlib.sha256(tree_manifest(root)).hexdigest()


def worker_id(root):
    script = (root / "sw.js").read_text("utf-8")
    match = re.search(r'^const BUILD_ID = "([^"]+)";', script, re.MULTILINE)
    require(match and "__PAPERCLIP_" not in match[1], f"Missing production service worker ID: {root}")
    return match[1]


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write(path, data, mode=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            if mode is not None:
                os.fchmod(stream.fileno(), mode)
            os.fsync(stream.fileno())
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, path)
        sync_dir(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def exchange(left, right):
    """Linux swaps two existing directories in a single namespace operation."""
    libc = ctypes.CDLL(None, use_errno=True)
    require(hasattr(libc, "renameat2"), "This Linux system lacks renameat2(RENAME_EXCHANGE).")
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(-100, os.fsencode(left), -100, os.fsencode(right), 2):
        error = ctypes.get_errno()
        raise OSError(error, f"Atomic UI directory exchange failed: {os.strerror(error)}")
    sync_dir(left.parent)
    sync_dir(right.parent)


def base_server(payload):
    cli_root = payload / "node_modules/paperclipai"
    cli = json.loads((cli_root / "package.json").read_text("utf-8"))
    require(cli["name"] == "paperclipai" and cli["version"] == BASE, "Unexpected CLI package.")
    for modules in (cli_root / "node_modules", payload / "node_modules"):
        server = modules / "@paperclipai/server"
        if (server / "package.json").is_file():
            require(server.resolve().is_relative_to(payload.resolve()), "Server is outside the payload.")
            pkg = json.loads((server / "package.json").read_text("utf-8"))
            build = json.loads((server / "dist/build-info.json").read_text("utf-8"))
            require(pkg["name"] == "@paperclipai/server" and pkg["version"] == BASE
                    and build["commit"] == SERVER_COMMIT, "Unexpected official server version or source revision.")
            return server
    raise ValueError("Cannot locate the CLI's official server package.")


def active_version(store):
    current = store / "current"
    require(current.is_symlink(), "The active managed CLI link is missing.")
    target = current.resolve(strict=True)
    require(target.parent == (store / "installs/npm").resolve() and target.name in (OLD, BASE),
            "Supported starting versions are managed npm 2026.1117.0 and 2026.1202.0.")
    return target.name


def stage_server(installs):
    payload = installs / BASE
    if not payload.exists():
        with tempfile.TemporaryDirectory(dir=installs, prefix=".ld2-npm-") as temp:
            candidate = Path(temp) / "payload"
            subprocess.run(["npm", "install", "--prefix", str(candidate), "--save-exact", "--no-fund",
                            "--no-audit", "--registry=https://registry.npmjs.org",
                            "--@paperclipai:registry=https://registry.npmjs.org", f"paperclipai@{BASE}"], check=True)
            base_server(candidate)
            candidate.rename(payload)
            sync_dir(installs)
    return payload


def marker_at(path):
    if not path.exists() and not path.is_symlink():
        return None
    require(not path.is_symlink() and path.is_file(), f"Invalid previous UI marker: {path}")
    marker = path.read_bytes().decode("ascii")
    require(re.fullmatch(r"[0-9a-f]{40}\n?", marker), f"Unknown previous UI marker: {path}")
    return marker


def save_state(directory, state):
    atomic_write(directory / "state.json", (json.dumps(state, indent=2) + "\n").encode("utf-8"))


def prepare(bundle, live, area, marker, wanted):
    if area.exists():
        return
    previous = tree_id(live)
    require(previous != wanted["ui_sha256"], "This UI is already installed without an LD2 rollback record.")
    require(worker_id(live) != wanted["worker"], "The changed board must have a fresh service worker build ID.")
    with tempfile.TemporaryDirectory(dir=area.parent, prefix=".ld2-ui-") as temp:
        stage = Path(temp) / "release"
        stage.mkdir(mode=0o700)
        shutil.copytree(bundle / "ui-dist", stage / "swap")
        require(tree_id(stage / "swap") == wanted["ui_sha256"], "Copy of the new UI did not verify.")
        previous_marker = marker_at(marker)
        save_state(stage, {"release": RELEASE, "revision": wanted["revision"], "previous": previous,
                           "target": wanted["ui_sha256"], "previous_marker": previous_marker,
                           "marker_mode": marker.stat().st_mode & 0o777 if previous_marker is not None else None,
                           "from_version": None})
        stage.rename(area)
        sync_dir(area.parent)


def check_stopped(args):
    if args.unit:
        for prop, allowed in (("LoadState", ("loaded",)), ("ActiveState", ("inactive", "failed"))):
            actual = subprocess.check_output(["systemctl", "show", "--value", "-p", prop, "--", args.unit], text=True).strip()
            require(actual in allowed, f"Unit {args.unit} must be stopped ({prop}={actual}).")
    else:
        require(args.services_stopped, "Stop every instance first, then pass --unit NAME or --services-stopped.")


def run(args):
    import fcntl

    bundle = Path(__file__).resolve().parent
    wanted = json.loads((bundle / "release.json").read_text("utf-8"))
    require(wanted["release"] == RELEASE and wanted["backend"] == SERVER_COMMIT
            and re.fullmatch(r"[0-9a-f]{40}", wanted["revision"]), "Unexpected release metadata.")
    require(digest(bundle / "UI_SHA256SUMS") == wanted["ui_sha256"]
            and tree_id(bundle / "ui-dist") == wanted["ui_sha256"]
            and worker_id(bundle / "ui-dist") == wanted["worker"], "Bundle UI verification failed.")
    store = (Path(os.environ.get("PAPERCLIP_HOME", Path.home() / ".paperclip")) / "cli").resolve(strict=True)
    require(store.stat().st_uid == os.geteuid(), "Use the existing service account.")
    require((store / ".managed-install").read_bytes() == b"paperclipai managed install store v1\n"
            and (store / "install.json").is_file(), "An existing managed CLI installation is required.")
    cli = Path(os.environ.get("PAPERCLIP_CLI", Path.home() / ".local/bin/paperclipai"))
    require(cli.is_file() and os.access(cli, os.X_OK), "The managed CLI shim is missing.")
    installs = store / "installs/npm"
    require(installs.resolve() == installs, "Unexpected managed npm directory.")
    with (store / ".ld-native-ui.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        source = active_version(store)
        if args.action != "status":
            require(not (store / ".install.lock").exists(), "Another managed CLI operation holds the install lock.")
        payload = stage_server(installs) if args.action == "prepare" else installs / BASE
        require(payload.is_dir() and not payload.is_symlink(), "First run prepare to stage the official version.")
        live = base_server(payload) / "ui-dist"
        marker = payload / ".paperclip-zh-revision"
        area = payload / f".{RELEASE}"
        require(not area.is_symlink(), "Invalid UI release directory.")
        if args.action == "prepare":
            prepare(bundle, live, area, marker, wanted)
        require(area.is_dir(), "First run prepare to stage the UI and its rollback record.")
        state = json.loads((area / "state.json").read_text("utf-8"))
        require(state["release"] == RELEASE and state["revision"] == wanted["revision"]
                and state["target"] == wanted["ui_sha256"], "A different build is recorded for this release.")
        swap = area / "swap"
        current, stored = tree_id(live), tree_id(swap)
        require({current, stored} == {state["previous"], state["target"]},
                "The live UI or saved UI has changed. Preserve both and inspect before switching.")
        new_marker = wanted["revision"] + "\n"
        require(marker_at(marker) in (state["previous_marker"], new_marker), "Unexpected change to the UI marker.")
        activating = args.action == "apply"
        if activating or args.action == "rollback":
            check_stopped(args)
            if state["from_version"] is None:
                if not activating:
                    print("Already at the original UI; LD2 has not been activated.")
                    return
                state["from_version"] = source
                save_state(area, state)
            previous_version = state["from_version"]
            require(previous_version in (OLD, BASE) and source in (previous_version, BASE),
                    "The current CLI no longer matches this release's recorded activation.")
            target_version = BASE if activating else previous_version
            if not activating and source != target_version:
                subprocess.run([str(cli), "install", "--version", target_version, "--yes"], check=True)
            desired = state["target"] if activating else state["previous"]
            if current != desired:
                exchange(live, swap)
                current = desired
            expected_marker = new_marker if activating else state["previous_marker"]
            if marker_at(marker) != expected_marker:
                if expected_marker is None:
                    marker.unlink()
                    sync_dir(marker.parent)
                else:
                    atomic_write(marker, expected_marker.encode("ascii"), state["marker_mode"])
            if activating and source != target_version:
                subprocess.run([str(cli), "install", "--version", target_version, "--yes"], check=True)
            require(active_version(store) == target_version, "The expected managed CLI was not activated.")
        print(f"Active CLI: {active_version(store)}; {BASE} UI: "
              f"{RELEASE if current == state['target'] else 'previous'}; worker: {worker_id(live)}")
        print(f"Saved counterpart and activation record: {area}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "status", "apply", "rollback"))
    stop = parser.add_mutually_exclusive_group()
    stop.add_argument("--unit", help="verify a stopped systemd unit")
    stop.add_argument("--services-stopped", action="store_true", help="all instances using this installation are stopped")
    try:
        run(parser.parse_args())
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"LD2: {error}")
