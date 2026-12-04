"""Exercise native activation, dependency resolution, and recovery in a temporary Linux store."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from manage import (BASE, CODEX, CODEX_HELPER, CODEX_HELPER_SHA256, CODEX_SECURITY_CONFIG, CONTROLLER, LAUNCH_CONTRACT, OLD, RELEASE, RUNNER, RUNNER_SHA256, RUNTIME,
                    SERVER_COMMIT, exchange, requires_bookworm_helper, runner_platform, runtime_manifest, tree_manifest)


@unittest.skipUnless(sys.platform == "linux", "native manager targets Linux")
class NativeReleaseTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.store = self.root / ".paperclip/cli"
        self.target = self.store / "installs/npm" / BASE
        self.server = self.target / "node_modules/@paperclipai/server"
        self.adapter = self.server / "node_modules/@paperclipai/adapter-codex-local"
        self.skills = self.server / "node_modules/@paperclipai/skills-catalog"
        self.live = self.server / "ui-dist"
        self.bundle = self.root / "bundle"
        self.marker = self.target / ".paperclip-zh-revision"
        self.area = self.target.parent / f".{RELEASE}"
        for directory in (self.target / "node_modules/paperclipai", self.server / "dist", self.live,
                          self.store / "installs/npm" / OLD, self.root / ".local/bin", self.bundle / "ui-dist"):
            directory.mkdir(parents=True, exist_ok=True)
        (self.store / ".managed-install").write_text("paperclipai managed install store v1\n")
        (self.store / "install.json").write_text("{}")
        (self.store / "current").symlink_to(self.target, target_is_directory=True)
        (self.target / "node_modules/paperclipai/package.json").write_text(json.dumps({"name": "paperclipai", "version": BASE}))
        (self.target / "node_modules/paperclipai/dist").mkdir()
        (self.target / "node_modules/paperclipai/dist/index.js").write_text("// CLI entry")
        alias = "@openai/codex-linux-x64"
        version = "0.170.0-linux-x64"
        (self.server / "package.json").write_text(json.dumps({"name": "@paperclipai/server", "version": BASE,
            "optionalDependencies": {alias: f"npm:@openai/codex@{version}"}}))
        platform_dir = self.target / "node_modules" / alias
        self.helper_source = platform_dir / "vendor/x86_64-unknown-linux-musl/codex-resources/bwrap"
        self.helper_source.parent.mkdir(parents=True)
        self.helper_source.write_bytes(b"test helper")
        (platform_dir / "package.json").write_text(json.dumps({"name": "@openai/codex", "version": version}))
        (self.server / "dist/build-info.json").write_text(json.dumps({"commit": SERVER_COMMIT}))
        self.adapter.mkdir(parents=True)
        (self.adapter / "package.json").write_text(json.dumps({"name": "@paperclipai/adapter-codex-local", "version": BASE}))
        self.skills.mkdir(parents=True)
        (self.skills / "package.json").write_text(json.dumps({"name": "@paperclipai/skills-catalog", "version": BASE}))
        inputs = {}
        for name in RUNTIME:
            package, relative = name.split("/", 1)
            path = {"adapter": self.adapter, "server": self.server, "skills": self.skills}[package] / relative
            if name != RUNNER:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"official")
            source = self.bundle / "runtime" / name
            source.parent.mkdir(parents=True, exist_ok=True)
            source.write_bytes(b"fixture" if name == RUNNER else name.encode())
            inputs[name] = source
        self.original_runner = self.server / "dist/vendor/paperclip-runner/bin/linux-x64/paperclip-runnerd"
        self.original_runner.parent.mkdir(parents=True)
        self.original_runner.write_bytes(b"npm-original")
        self.legacy_state = self.target / ".ld-2026.1202.0-zh.2/state.json"
        self.legacy_state.parent.mkdir()
        self.legacy_state.write_bytes(b"old release record")
        for directory, build in ((self.live, "old"), (self.bundle / "ui-dist", "new")):
            (directory / "sw.js").write_text(f'const BUILD_ID = "{build}";\n')
            (directory / f"{build}.js").write_text(build)
        self.legacy = "a" * 40 + "\n"
        self.marker.write_text(self.legacy)
        self.marker.chmod(0o640)
        files = tree_manifest(self.bundle / "ui-dist")
        (self.bundle / "UI_SHA256SUMS").write_bytes(files)
        manifest = runtime_manifest(inputs)
        (self.bundle / "RUNTIME_SHA256SUMS").write_bytes(manifest)
        (self.bundle / "release.json").write_text(json.dumps({"release": RELEASE, "version": BASE, "backend": SERVER_COMMIT,
            "revision": "b" * 40, "ui_sha256": hashlib.sha256(files).hexdigest(), "worker": "new",
            "runtime_sha256": hashlib.sha256(manifest).hexdigest()}))
        manager = Path(__file__).with_name("manage.py").read_text()
        (self.bundle / "manage.py").write_text(manager.replace(RUNNER_SHA256, hashlib.sha256(b"fixture").hexdigest())
                                             .replace(CODEX_HELPER_SHA256, hashlib.sha256(b"test helper").hexdigest()))
        cli = self.root / ".local/bin/paperclipai"
        cli.write_text('#!/bin/sh\nset -eu\nstore="$HOME/.paperclip/cli"\n'
                       'test "$1" = install && test "$2" = --version\n'
                       'ln -sfn "$store/installs/npm/$3" "$store/current"\n')
        cli.chmod(0o700)

    def manage(self, *args, success=True):
        env = {**os.environ, "HOME": str(self.root), "PAPERCLIP_HOME": str(self.store.parent),
               "PAPERCLIP_CLI": str(self.root / ".local/bin/paperclipai"),
               "PATH": str(self.root / ".local/bin") + os.pathsep + os.environ["PATH"]}
        run = subprocess.run([sys.executable, str(self.bundle / "manage.py"), *args],
                             env=env, text=True, capture_output=True)
        self.assertEqual(run.returncode == 0, success, run.stderr)

    def test_ld1_same_version_restores_the_exact_previous_tree(self):
        self.manage("prepare")
        self.manage("apply", success=False)
        for _ in range(2):
            self.manage("apply", "--services-stopped")
            self.manage("prepare")
            self.assertFalse((self.live / "old.js").exists())
            self.assertEqual(self.marker.read_text(), "b" * 40 + "\n")
            self.assertEqual((self.adapter / CODEX.split("/", 1)[1]).read_text(), CODEX)
            self.assertEqual((self.server / CONTROLLER.split("/", 1)[1]).read_text(), CONTROLLER)
            self.assertEqual(self.original_runner.read_bytes(), b"npm-original")
            sidecar = self.server / RUNNER.split("/", 1)[1]
            if runner_platform():
                self.assertEqual(sidecar.read_bytes(), b"fixture")
                self.assertEqual(sidecar.stat().st_mode & 0o777, 0o755)
        self.manage("rollback", "--services-stopped")
        self.manage("rollback", "--services-stopped")
        self.assertEqual(self.marker.read_text(), self.legacy)
        self.assertEqual(self.marker.stat().st_mode & 0o777, 0o640)
        self.assertEqual((self.live / "old.js").read_text(), "old")
        self.assertFalse((self.live / "new.js").exists())
        self.assertFalse(sidecar.exists())
        self.assertEqual((self.adapter / CODEX.split("/", 1)[1]).read_bytes(), b"official")
        self.assertEqual(self.legacy_state.read_bytes(), b"old release record")

    def test_official_same_version_restores_absent_marker_and_keeps_managed_record(self):
        self.marker.unlink()
        record = (self.store / "install.json").read_bytes()
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        self.manage("rollback", "--services-stopped")
        self.assertFalse(self.marker.exists())
        self.assertEqual((self.store / "install.json").read_bytes(), record)

    def test_repeat_after_exchange_finishes_cli_activation(self):
        self.marker.unlink()
        (self.store / "current").unlink()
        (self.store / "current").symlink_to(self.store / "installs/npm" / OLD)
        self.manage("prepare")
        state_file = self.area / "state.json"
        state = json.loads(state_file.read_text())
        state["from_version"] = OLD
        state_file.write_text(json.dumps(state))
        exchange(self.target, self.area / "swap")  # interruption before the official CLI switch
        self.manage("apply", "--services-stopped")
        self.assertEqual((self.store / "current").resolve().name, BASE)
        self.manage("rollback", "--services-stopped")
        self.assertEqual((self.store / "current").resolve().name, OLD)
        self.assertFalse(self.marker.exists())

    def test_refuses_damaged_saved_snapshot(self):
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        (self.area / "swap" / self.live.relative_to(self.target) / "old.js").write_text("changed independently")
        self.manage("rollback", "--services-stopped", success=False)
        self.assertTrue((self.live / "new.js").is_file())

    def test_file_level_restore_can_roll_back_and_reapply(self):
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        # Restores assign new inodes to both directories and preserve relative package layouts.
        previous_tree = self.root / "original-install-tree"
        self.target.parent.rename(previous_tree)
        shutil.copytree(previous_tree, self.target.parent, symlinks=True)
        self.assertNotEqual(self.target.stat().st_ino, (previous_tree / BASE).stat().st_ino)
        self.manage("rollback", "--services-stopped")
        self.assertEqual(self.legacy_state.read_bytes(), b"old release record")
        self.manage("apply", "--services-stopped")
        (self.target / "node_modules/paperclipai/dist/index.js").write_text("altered CLI")
        self.manage("rollback", "--services-stopped", success=False)

    def test_rejects_changed_runtime_or_bundle(self):
        self.manage("prepare")
        (self.adapter / CODEX.split("/", 1)[1]).write_text("operator edit")
        self.manage("apply", "--services-stopped", success=False)
        (self.bundle / "runtime" / RUNNER).write_text("different executable")
        self.manage("prepare", success=False)

    def test_does_not_overwrite_changes_between_prepare_and_apply(self):
        self.manage("prepare")
        self.original_runner.write_bytes(b"changed after prepare")
        self.manage("apply", "--services-stopped", success=False)
        self.assertEqual(self.marker.read_text(), self.legacy)
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        self.assertEqual(self.original_runner.read_bytes(), b"changed after prepare")

    def test_refuses_external_managed_module_and_respects_store_lock(self):
        lock = self.store / ".install.lock"
        lock.write_text(f"{os.getpid()}:test:owner\n")
        self.manage("prepare", success=False)
        self.assertTrue(lock.exists())
        lock.write_text("2147483647:test:interrupted\n")
        self.manage("prepare")
        self.assertFalse(lock.exists())
        outside = self.root / "external"
        self.adapter.rename(outside)
        self.adapter.symlink_to(outside, target_is_directory=True)
        self.manage("prepare", success=False)

    def test_fresh_install_requires_empty_home_and_invokes_the_pinned_official_installer(self):
        self.manage("install", success=False)
        seed = self.root / "seed"
        self.store.rename(seed)
        cli = self.root / ".local/bin/paperclipai"
        cli.rename(self.root / "seed-shim")
        fake = self.root / ".local/bin/npm"
        fake.write_text('#!/bin/sh\nset -eu\n'
                        'printf "%s\\n" "$@" > "$HOME/npm-invocation"\n'
                        f'cp -a "$HOME/seed/installs/npm/{BASE}" "$3"\n')
        fake.chmod(0o755)
        node = self.root / ".local/bin/node"
        node.write_text('#!/bin/sh\nset -eu\n'
                        'printf "%s\\n" "$@" > "$HOME/node-invocation"\n'
                        'cp -a "$HOME/seed/current" "$HOME/seed/install.json" "$HOME/seed/.managed-install" "$PAPERCLIP_HOME/cli/"\n'
                        'mv "$HOME/seed-shim" "$HOME/.local/bin/paperclipai"\n')
        node.chmod(0o755)
        instances = self.store.parent / "instances"
        instances.mkdir()
        self.manage("install", success=False)
        instances.rmdir()
        self.manage("install")
        invocation = (self.root / "npm-invocation").read_text().splitlines()
        self.assertIn(f"paperclipai@{BASE}", invocation)
        node_args = (self.root / "node-invocation").read_text().splitlines()
        self.assertEqual(node_args[-4:], ["install", "--version", BASE, "--yes"])
        self.assertEqual(self.marker.read_text(), "b" * 40 + "\n")
        self.manage("rollback", "--services-stopped")

    def test_summary_release_has_a_distinct_identity_and_complete_runtime(self):
        self.assertEqual(RELEASE, "ld-2026.1202.0-zh.7")
        expected = {
            "server/dist/vendor/paperclip-runner/drivers/codex/codex-security-config.js",
            "server/dist/vendor/paperclip-runner/drivers/codex/codex-security-config.js.map",
            "server/dist/services/native-runtime/codex-launch-contract.js",
            "server/dist/services/native-runtime/native-sandbox-disk-full.js",
            "server/dist/lib/local-bookworm-runner.js",
            "server/dist/lib/agent-runner-platform.js",
            "server/dist/services/agent-runner-selection.js",
            "server/dist/services/built-in-agents.js",
            "server/dist/services/summary-slots.js",
            "server/dist/services/summary-slot-finalization.js",
            "server/dist/services/issues.js",
            "skills/catalog/bundled/paperclip-operations/summarize-status/SKILL.md",
        }
        self.assertTrue(expected.issubset(RUNTIME), expected.difference(RUNTIME))

    @unittest.skipUnless(runner_platform(), "requires Linux glibc amd64")
    def test_ld6_upgrade_resolves_server_optional_helper_and_restores_previous_tree(self):
        previous_revision = "655f484be74bc1d55d13428e2b3167c279c8c657\n"
        self.marker.write_text(previous_revision)
        source = self.helper_source
        dest = self.server / CODEX_HELPER.split("/", 1)[1]
        source.write_bytes(b"incorrect helper")
        self.manage("prepare", success=False)
        self.assertFalse(dest.exists())
        source.write_bytes(b"test helper")
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        self.assertEqual(list(dest.parent.iterdir()), [dest])
        self.assertEqual(dest.read_bytes(), source.read_bytes())
        self.assertEqual(dest.stat().st_mode & 0o777, 0o555)
        self.manage("rollback", "--services-stopped")
        self.assertFalse(dest.exists())
        self.assertEqual(self.marker.read_text(), previous_revision)
        self.assertEqual(source.read_bytes(), b"test helper")

    @unittest.skipUnless(runner_platform() and requires_bookworm_helper(), "requires legacy Bookworm bubblewrap")
    def test_bookworm_missing_required_optional_dependency_refuses_online_staging(self):
        candidate = self.target / "node_modules/@openai/codex-linux-x64"
        candidate.rename(self.root / "omitted-platform")
        self.manage("prepare", success=False)
        self.assertEqual(self.marker.read_text(), self.legacy)
        self.assertFalse(self.area.exists())

    def test_ld3_upgrade_preserves_documents_and_its_rollback_record(self):
        previous = self.target.parent / ".ld-2026.1202.0-zh.3/state.json"
        previous.parent.mkdir()
        previous.write_text('{"release":"ld-2026.1202.0-zh.3"}\n')
        document = self.store.parent / "instances/default/agents/summarizer/AGENTS.md"
        document.parent.mkdir(parents=True)
        document.write_text("Custom instructions retained unchanged.\n")
        custom_catalog = self.skills / "catalog/custom-summary.md"
        custom_catalog.parent.mkdir(parents=True, exist_ok=True)
        custom_catalog.write_text("Local catalog addition.\n")
        added = self.server / "dist/lib/local-bookworm-runner.js"
        added_map = added.with_suffix(".js.map")
        added.unlink(missing_ok=True)
        added_map.unlink(missing_ok=True)
        skill = self.skills / "catalog/bundled/paperclip-operations/summarize-status/SKILL.md"
        before_skill = skill.read_bytes() if skill.exists() else None
        self.manage("prepare")
        self.assertFalse(added.exists())
        self.manage("apply", "--services-stopped")
        self.assertTrue(added.is_file())
        self.assertIn(b"summarize-status", skill.read_bytes())
        self.assertEqual(document.read_text(), "Custom instructions retained unchanged.\n")
        self.assertEqual(custom_catalog.read_text(), "Local catalog addition.\n")
        self.assertEqual(previous.read_text(), '{"release":"ld-2026.1202.0-zh.3"}\n')
        self.manage("rollback", "--services-stopped")
        self.assertFalse(added.exists())
        self.assertFalse(added_map.exists())
        self.assertEqual(skill.read_bytes() if skill.exists() else None, before_skill)
        self.assertEqual(document.read_text(), "Custom instructions retained unchanged.\n")
        self.assertEqual(previous.read_text(), '{"release":"ld-2026.1202.0-zh.3"}\n')

    def test_ld5_upgrade_restores_active_components_and_keeps_its_rollback_pair(self):
        ld5_revision = "58e4bc7fe58e7674d2a82a586d37fafbd77d9f30\n"
        self.marker.write_text(ld5_revision)
        new_components = [self.server / (LAUNCH_CONTRACT.split("/", 1)[1] + suffix) for suffix in ("", ".map")]
        for file in new_components:
            file.unlink()
        controller = self.server / CONTROLLER.split("/", 1)[1]
        controller.write_bytes(b"LD5 controller")
        policy = self.server / CODEX_SECURITY_CONFIG.split("/", 1)[1]
        policy.write_bytes(b"LD5 policy")
        previous = self.target.parent / ".ld-2026.1202.0-zh.5"
        swap = previous / "swap"
        swap.mkdir(parents=True)
        (previous / "state.json").write_bytes(b'{"release":"ld-2026.1202.0-zh.5"}\n')
        (swap / ".paperclip-zh-revision").write_text(self.legacy)
        old_ui = tree_manifest(self.live)

        self.manage("prepare")
        self.assertEqual(self.marker.read_text(), ld5_revision)
        self.manage("apply", "--services-stopped")
        self.assertEqual(controller.read_text(), CONTROLLER)
        self.assertEqual(policy.read_text(), CODEX_SECURITY_CONFIG)
        self.assertTrue(all(file.is_file() for file in new_components))
        self.assertEqual(self.marker.read_text(), "b" * 40 + "\n")
        self.manage("rollback", "--services-stopped")
        self.assertEqual(controller.read_bytes(), b"LD5 controller")
        self.assertEqual(policy.read_bytes(), b"LD5 policy")
        self.assertFalse(any(file.exists() for file in new_components))
        self.assertEqual(tree_manifest(self.live), old_ui)
        self.assertEqual(self.marker.read_text(), ld5_revision)
        self.assertEqual((previous / "state.json").read_bytes(), b'{"release":"ld-2026.1202.0-zh.5"}\n')
        self.assertEqual((swap / ".paperclip-zh-revision").read_text(), self.legacy)


if __name__ == "__main__":
    unittest.main()
