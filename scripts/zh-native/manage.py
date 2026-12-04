#!/usr/bin/env python3
"""Install, stage, activate or roll back LD7 in a Linux managed npm installation."""

import argparse
from contextlib import contextmanager
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile


BASE = "2026.1202.0"
OLD = "2026.1117.0"
RELEASE = "ld-2026.1202.0-zh.7"
SERVER_COMMIT = "1ffe1fecb0d2dab06987d89069fe502842f75d9b"
RUNNER_SHA256 = "762aa38ca9839cf1be799e719c4895b0edacfc5bc91f64e5b709c750788e2566"
RUNNER = "server/dist/vendor/paperclip-runner/bin/ld-bookworm-x64/paperclip-runnerd"
CONTROLLER = "server/dist/services/native-runtime/native-codex-runner.js"
EXECUTOR = "server/dist/services/native-runtime/native-session-executor.js"
CODEX = "adapter/dist/server/acp.js"
PLATFORM = "server/dist/lib/agent-runner-platform.js"
BOOKWORM_PROBE = "server/dist/lib/local-bookworm-runner.js"
RUNNER_VENDOR = "server/dist/vendor/paperclip-runner/"
CODEX_SECURITY_CONFIG = RUNNER_VENDOR + "drivers/codex/codex-security-config.js"
CODEX_TRANSPORT = RUNNER_VENDOR + "live/runnerd-codex-transport.js"
CODEX_HELPER_MODULE = RUNNER_VENDOR + "live/codex-sandbox-helper.js"
CODEX_HELPER = RUNNER_VENDOR + "bin/ld-bookworm-x64/codex-sandbox-tools/bwrap"
CODEX_HELPER_SHA256 = "15fd5f2673d2e1c2f80e34e5108462fd014f5e8bbc7b0731f1ab23d1ff1ac140"
LAUNCH_CONTRACT = "server/dist/services/native-runtime/codex-launch-contract.js"
SUMMARY_SKILL = "skills/catalog/bundled/paperclip-operations/summarize-status/SKILL.md"
SERVER_RUNTIME = (
    CODEX_TRANSPORT,
    CODEX_HELPER_MODULE,
    CODEX_SECURITY_CONFIG,
    LAUNCH_CONTRACT,
    "server/dist/services/native-runtime/native-sandbox-disk-full.js",
    BOOKWORM_PROBE,
    PLATFORM,
    "server/dist/services/agent-runner-selection.js",
    "server/dist/services/built-in-agents.js",
    "server/dist/services/summary-slots.js",
    "server/dist/services/summary-slot-finalization.js",
    "server/dist/services/issues.js",
    "server/dist/routes/openapi.js",
    "server/dist/routes/summary-slots.js",
    "server/dist/services/native-runtime/setup-readiness.js",
    "server/dist/services/heartbeat/runtime-execution.js",
)
ADDED_RUNTIME = (RUNNER, BOOKWORM_PROBE, BOOKWORM_PROBE + ".map", LAUNCH_CONTRACT, LAUNCH_CONTRACT + ".map",
                 CODEX_HELPER_MODULE, CODEX_HELPER_MODULE + ".map")
RUNTIME = (
    RUNNER, CONTROLLER, CONTROLLER + ".map", EXECUTOR, EXECUTOR + ".map", CODEX, CODEX + ".map",
    *(name for entry in SERVER_RUNTIME for name in (entry, entry + ".map")),
    SUMMARY_SKILL, "skills/generated/catalog.json", "skills/dist/generated/catalog.json",
)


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


def runtime_manifest(files):
    return "".join(f"{digest(files[name])}  runtime/{name}\n" for name in sorted(RUNTIME)).encode()


def bundle_files(bundle):
    files = {name: bundle / "runtime" / name for name in RUNTIME}
    for path in files.values():
        require(path.resolve(strict=True) == path and path.is_file(), f"Invalid runtime artifact: {path}")
    require(digest(files[RUNNER]) == RUNNER_SHA256, "The official Bookworm Runner digest does not match.")
    return files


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
        raise OSError(error, f"Atomic payload exchange failed: {os.strerror(error)}")
    sync_dir(left.parent)
    sync_dir(right.parent)


def package(payload, importer, name):
    # Node searches from the actual importing package, including nested npm dependencies.
    directory = importer
    while directory.is_relative_to(payload):
        candidate = directory / "node_modules" / name
        if directory.name != "node_modules" and (candidate / "package.json").is_file():
            require(candidate.resolve() == candidate, f"Unexpected symlink in managed package: {candidate}")
            metadata = json.loads((candidate / "package.json").read_text("utf-8"))
            require(metadata["name"] == name and metadata["version"] == BASE, f"Unexpected package: {candidate}")
            return candidate
        directory = directory.parent
    raise ValueError(f"Cannot resolve {name} from {importer}.")


def package_roots(payload):
    cli = package(payload, payload, "paperclipai")
    server = package(payload, cli, "@paperclipai/server")
    build = json.loads((server / "dist/build-info.json").read_text("utf-8"))
    require(build["commit"] == SERVER_COMMIT, "Unexpected official server source revision.")
    return {"server": server, "adapter": package(payload, server, "@paperclipai/adapter-codex-local"),
            "skills": package(payload, server, "@paperclipai/skills-catalog")}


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
        with tempfile.TemporaryDirectory(dir=installs, prefix=f".{RELEASE}-npm-") as temp:
            candidate = Path(temp) / "payload"
            subprocess.run(["npm", "install", "--prefix", str(candidate), "--save-exact", "--no-fund",
                            "--no-audit", "--include=optional", "--registry=https://registry.npmjs.org",
                            "--@paperclipai:registry=https://registry.npmjs.org", f"paperclipai@{BASE}"],
                           cwd=candidate.parent, check=True)
            package_roots(candidate)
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


def runner_platform():
    if sys.platform != "linux" or platform.machine().lower() not in ("amd64", "x86_64"):
        return False
    try:
        return (os.confstr("CS_GNU_LIBC_VERSION") or "").startswith("glibc ")
    except (ValueError, OSError):
        return False


def runtime_paths(roots):
    paths = {}
    for name in RUNTIME:
        group, relative = name.split("/", 1)
        path = roots[group] / relative
        require(path.resolve() == path, f"Unexpected symlink in runtime file: {path}")
        require(name in ADDED_RUNTIME or path.is_file(), f"Missing managed runtime component: {path}")
        paths[name] = path
    return paths


def managed_codex_helper(payload, server):
    """Resolve the platform optional dependency owned by the published server, including npm hoisting."""
    alias = "@openai/codex-linux-x64"
    version = "0.170.0-linux-x64"
    metadata = json.loads((server / "package.json").read_text("utf-8"))
    if metadata.get("optionalDependencies", {}).get(alias) != f"npm:@openai/codex@{version}":
        return None
    directory = server
    while directory.is_relative_to(payload):
        package_dir = directory / "node_modules" / alias
        if directory.name != "node_modules" and (package_dir.exists() or package_dir.is_symlink()):
            manifest = package_dir / "package.json"
            require(manifest.resolve(strict=True) == manifest, "Unexpected symlink in the official Codex platform package.")
            package_info = json.loads(manifest.read_text("utf-8"))
            require((package_info["name"], package_info["version"]) == ("@openai/codex", version),
                    "The installed Codex platform dependency does not match the server's pinned version.")
            source = package_dir / "vendor/x86_64-unknown-linux-musl/codex-resources/bwrap"
            require(source.resolve(strict=True) == source and source.is_file()
                    and digest(source) == CODEX_HELPER_SHA256, "The official Codex sandbox helper checksum does not match.")
            return source
        directory = directory.parent
    return None


def codex_helper_path(server):
    dest = server / CODEX_HELPER.split("/", 1)[1]
    require(dest.resolve() == dest, "Unexpected symlink in the Codex sandbox tools directory.")
    if dest.parent.exists():
        require(dest.parent.is_dir() and all(p == dest and p.is_file() for p in dest.parent.iterdir()),
                "Unexpected entries in the Codex sandbox tools directory.")
    return dest


def requires_bookworm_helper():
    os_release = Path("/etc/os-release")
    system_helper = Path("/usr/bin/bwrap")
    if not os_release.is_file() or not system_helper.exists():
        return False
    release = os_release.read_text()
    if not re.search(r'^ID=(?:debian|"debian")$', release, re.M) or not re.search(r'^VERSION_ID=(?:12|"12")$', release, re.M):
        return False
    info = system_helper.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            "Cannot verify Debian's system bubblewrap executable.")
    help_text = subprocess.run([str(system_helper), "--help"], capture_output=True, text=True,
                               timeout=4, check=True, env={"LANG": "C"}).stdout
    return "--perms" in help_text and "--argv0" not in help_text


def payload_record(payload):
    require(payload.is_dir() and not payload.is_symlink(), f"Invalid payload: {payload}")
    roots = package_roots(payload)
    files = runtime_paths(roots)
    hashes = {name: [digest(path), stat.S_IMODE(path.stat().st_mode)]
              for name, path in files.items() if path.exists()}
    helper = codex_helper_path(roots["server"])
    if helper.exists():
        hashes[CODEX_HELPER] = [digest(helper), stat.S_IMODE(helper.stat().st_mode)]
    cli = payload / "node_modules/paperclipai"
    identity = [cli / "package.json", cli / "dist/index.js", roots["server"] / "dist/build-info.json",
                *(directory / "package.json" for directory in roots.values())]
    require(all(path.resolve(strict=True) == path for path in identity), "Unexpected managed package symlink.")
    packages = {path.relative_to(payload).as_posix(): digest(path) for path in identity}
    marker = payload / ".paperclip-zh-revision"
    return {"packages": packages, "ui": tree_id(roots["server"] / "ui-dist"),
            "runtime": hashes, "revision": marker_at(marker)}


def payload_inventory(root):
    # Also detect out-of-band changes to dependencies between online prepare and activation.
    inventory = hashlib.sha256()
    def visit(parent):
        for entry in sorted(os.scandir(parent), key=lambda item: item.name):
            path = Path(entry.path)
            st = entry.stat(follow_symlinks=False)
            value = [os.fspath(path.relative_to(root)), st.st_mode]
            if stat.S_ISREG(st.st_mode):
                value += [st.st_size, st.st_mtime_ns]
            elif stat.S_ISLNK(st.st_mode):
                value.append(os.readlink(path))
            else:
                require(stat.S_ISDIR(st.st_mode), f"Unexpected managed payload entry: {path}")
            inventory.update(json.dumps(value, ensure_ascii=True).encode())
            inventory.update(b"\n")
            if stat.S_ISDIR(st.st_mode):
                visit(path)
    visit(root)
    return inventory.hexdigest()


def prepare(bundle, payload, area, wanted):
    previous = payload_record(payload)
    if area.exists():
        state = json.loads((area / "state.json").read_text("utf-8"))
        require(state["release"] == RELEASE and state["revision"] == wanted["revision"], "A different build is staged.")
        if state["from_version"] is not None:
            return
        require(previous == state["previous"] and payload_record(area / "swap") == state["target"],
                "The unactivated staging area changed. Preserve it before preparing again.")
        if payload_inventory(payload) == state["inventory"]:
            return
    require(previous["revision"] != wanted["revision"] + "\n", f"{RELEASE} is installed without its rollback record.")
    live = package_roots(payload)["server"] / "ui-dist"
    require(worker_id(live) != wanted["worker"], "The changed board must have a fresh service worker build ID.")
    original_inventory = payload_inventory(payload)
    with tempfile.TemporaryDirectory(dir=area.parent, prefix=f".{RELEASE}-stage-") as temp:
        stage = Path(temp) / "release"
        stage.mkdir(mode=0o700)
        swap = stage / "swap"
        # Copy on the target host to retain its platform-specific npm dependencies.
        subprocess.run(["cp", "--archive", "--reflink=auto", "--", str(payload), str(swap)], check=True)
        require(payload_inventory(swap) == original_inventory, "Managed dependencies changed during staging.")
        roots = package_roots(swap)
        ui = roots["server"] / "ui-dist"
        require(ui.resolve() == ui and ui.is_dir(), "Unexpected UI path.")
        shutil.rmtree(ui)
        shutil.copytree(bundle / "ui-dist", ui)
        for name, dest in runtime_paths(roots).items():
            if name == RUNNER and not runner_platform():
                continue
            source = bundle / "runtime" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            atomic_write(dest, source.read_bytes(), 0o755 if name == RUNNER else 0o644)
        if runner_platform():
            source = managed_codex_helper(swap, roots["server"])
            if source:
                dest = codex_helper_path(roots["server"])
                dest.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                atomic_write(dest, source.read_bytes(), 0o555)
            elif requires_bookworm_helper():
                raise ValueError("This Debian 12 installation needs the server's official @openai/codex-linux-x64 optional "
                                 "dependency. Restore the pinned managed npm installation with --include=optional and retry prepare.")
        atomic_write(swap / ".paperclip-zh-revision", (wanted["revision"] + "\n").encode(), 0o644)
        target = payload_record(swap)
        require(target["ui"] == wanted["ui_sha256"], "Staged UI differs from the release.")
        for name, record in target["runtime"].items():
            if name == CODEX_HELPER:
                require(record == [CODEX_HELPER_SHA256, 0o555], "Staged Codex sandbox helper differs from the release.")
            elif name != RUNNER or runner_platform():
                require(record[0] == digest(bundle / "runtime" / name), f"Staged component differs: {name}")
        save_state(stage, {"release": RELEASE, "revision": wanted["revision"], "previous": previous,
                           "target": target, "inventory": original_inventory, "from_version": None})
        if area.exists():
            exchange(stage, area)
        else:
            stage.rename(area)
            sync_dir(area.parent)


@contextmanager
def install_lock(store):
    # Participate in the official CLI's exclusive hard-link lock protocol.
    lock = store / ".install.lock"
    with tempfile.NamedTemporaryFile(dir=store, prefix=f".{RELEASE}-lock-") as tmp:
        token = f"{os.getpid()}:{RELEASE}:{Path(tmp.name).name}\n"
        tmp.write(token.encode())
        tmp.flush()
        while True:
            try:
                os.link(tmp.name, lock)
                break
            except FileExistsError:
                try:
                    with lock.open("r", encoding="utf-8") as stream:
                        owner = stream.readline().split(":", 1)[0]
                        observed = os.fstat(stream.fileno())
                    if owner.isdecimal() and 0 < int(owner) <= 2**31 - 1:
                        try:
                            os.kill(int(owner), 0)
                        except ProcessLookupError:
                            if os.path.samestat(observed, lock.stat()):
                                lock.unlink()
                            continue
                        except PermissionError:
                            pass
                except FileNotFoundError:
                    continue
                raise ValueError(f"Another managed installation holds {lock}.")
    try:
        yield
    finally:
        if lock.exists() and lock.read_text("utf-8") == token:
            lock.unlink()


def check_stopped(args):
    if args.unit:
        for prop, allowed in (("LoadState", ("loaded",)), ("ActiveState", ("inactive", "failed"))):
            actual = subprocess.check_output(["systemctl", "show", "--value", "-p", prop, "--", args.unit], text=True).strip()
            require(actual in allowed, f"Unit {args.unit} must be stopped ({prop}={actual}).")
    else:
        require(args.services_stopped, "Stop every instance first, then pass --unit NAME or --services-stopped.")


def bootstrap(home, cli):
    require(cli == Path.home() / ".local/bin/paperclipai", "The official installer uses ~/.local/bin/paperclipai.")
    store = home / "cli"
    receipt = store / f".{RELEASE}-bootstrap"
    require(not os.path.lexists(home / "instances"), "An instance already exists. Use prepare and apply.")
    if os.path.lexists(store):
        require(store.resolve() == store and receipt.resolve() == receipt and receipt.is_file()
                and receipt.read_text("utf-8").strip() == RELEASE and store.stat().st_uid == os.geteuid(),
                "An installation already exists. Use prepare and apply.")
    else:
        require(not os.path.lexists(cli), "An existing CLI shim was found. Use prepare and apply.")
        home.mkdir(mode=0o700, parents=True, exist_ok=True)
        store.mkdir(mode=0o700)
        atomic_write(receipt, (RELEASE + "\n").encode(), 0o600)
    with install_lock(store):
        installs = store / "installs/npm"
        require(installs.resolve() == installs, "Unexpected managed npm directory.")
        installs.mkdir(parents=True, mode=0o700, exist_ok=True)
        payload = stage_server(installs)
        package_roots(payload)
    # Official install reuses this complete payload, smoke-tests it, and writes its own shim and manifest.
    entry = payload / "node_modules/paperclipai/dist/index.js"
    require(entry.resolve() == entry and entry.is_file(), "Missing official CLI entry.")
    subprocess.run(["node", str(entry), "install", "--version", BASE, "--yes"], cwd=home,
                   check=True, stdin=subprocess.DEVNULL)
    require(active_version(store) == BASE and cli.is_file(), "Managed installation did not activate the pinned version.")
    receipt.unlink()
    sync_dir(store)


def run(args):
    import fcntl

    bundle = Path(__file__).resolve().parent
    wanted = json.loads((bundle / "release.json").read_text("utf-8"))
    require(wanted["release"] == RELEASE and wanted["version"] == BASE and wanted["backend"] == SERVER_COMMIT
            and re.fullmatch(r"[0-9a-f]{40}", wanted["revision"]), "Unexpected release metadata.")
    require(digest(bundle / "UI_SHA256SUMS") == wanted["ui_sha256"]
            and tree_id(bundle / "ui-dist") == wanted["ui_sha256"]
            and worker_id(bundle / "ui-dist") == wanted["worker"], "Bundle UI verification failed.")
    require(digest(bundle / "RUNTIME_SHA256SUMS") == wanted["runtime_sha256"]
            and (bundle / "RUNTIME_SHA256SUMS").read_bytes() == runtime_manifest(bundle_files(bundle)),
            "Bundle runtime verification failed.")
    home = Path(os.environ.get("PAPERCLIP_HOME", Path.home() / ".paperclip")).expanduser().resolve()
    cli = Path(os.environ.get("PAPERCLIP_CLI", Path.home() / ".local/bin/paperclipai"))
    if args.action == "install":
        bootstrap(home, cli)
    store = home / "cli"
    require(store.is_dir() and not store.is_symlink() and store.stat().st_uid == os.geteuid(),
            "Use the service account that owns the managed CLI installation.")
    require((store / ".managed-install").read_bytes() == b"paperclipai managed install store v1\n"
            and (store / "install.json").is_file(), "An existing managed CLI installation is required.")
    require(cli.is_file() and os.access(cli, os.X_OK), "The managed CLI shim is missing.")
    installs = store / "installs/npm"
    require(installs.resolve(strict=True) == installs, "Unexpected managed npm directory.")
    with (store / ".ld-native-ui.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        activate_version = None
        with install_lock(store):
            source = active_version(store)
            staging = args.action in ("prepare", "install")
            payload = stage_server(installs) if staging else installs / BASE
            require(payload.is_dir() and not payload.is_symlink(), "First run prepare to stage the official version.")
            area = installs / f".{RELEASE}"
            require(not area.is_symlink(), "Invalid release directory.")
            if staging:
                prepare(bundle, payload, area, wanted)
            require(area.is_dir(), "First run prepare to stage the release and its rollback record.")
            state = json.loads((area / "state.json").read_text("utf-8"))
            require(state["release"] == RELEASE and state["revision"] == wanted["revision"]
                    and state["target"]["ui"] == wanted["ui_sha256"], "A different build is recorded.")
            swap = area / "swap"
            current, stored = payload_record(payload), payload_record(swap)
            require((current, stored) in ((state["previous"], state["target"]), (state["target"], state["previous"])),
                    "The installed or saved components changed. Preserve both before switching.")
            activating = args.action in ("apply", "install")
            if activating or args.action == "rollback":
                if args.action != "install":
                    check_stopped(args)
                if state["from_version"] is None:
                    if not activating:
                        print(f"{RELEASE} has not been activated.")
                        return
                    require(payload_inventory(payload) == state["inventory"],
                            "The npm installation changed after prepare. Run prepare again.")
                    state["from_version"] = source
                    save_state(area, state)
                previous_version = state["from_version"]
                require(previous_version in (OLD, BASE) and source in (previous_version, BASE),
                        "The active CLI no longer matches this release's recorded installation.")
                activate_version = BASE if activating else previous_version
                desired = state["target"] if activating else state["previous"]
                if current != desired:
                    exchange(payload, swap)
                    current = desired
        if activate_version is not None:
            if source != activate_version:
                subprocess.run([str(cli), "install", "--version", activate_version, "--yes"], check=True)
            require(active_version(store) == activate_version, "The expected managed CLI was not activated.")
        print(f"Active CLI: {active_version(store)}; {BASE} payload: "
              f"{RELEASE if current == state['target'] else 'previous'}")
        print(f"Saved counterpart and activation record: {area}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("install", "prepare", "status", "apply", "rollback"))
    stop = parser.add_mutually_exclusive_group()
    stop.add_argument("--unit", help="verify a stopped systemd unit")
    stop.add_argument("--services-stopped", action="store_true", help="all instances using this installation are stopped")
    try:
        run(parser.parse_args())
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"{RELEASE}: {error}")
