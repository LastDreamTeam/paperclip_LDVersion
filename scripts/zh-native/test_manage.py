"""Linux integration tests for the same-version update and its recovery points."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from manage import BASE, OLD, RELEASE, SERVER_COMMIT, exchange, tree_manifest


@unittest.skipUnless(sys.platform == "linux", "native manager targets Linux")
class NativeReleaseTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.store = self.root / ".paperclip/cli"
        self.target = self.store / "installs/npm" / BASE
        self.server = self.target / "node_modules/@paperclipai/server"
        self.live = self.server / "ui-dist"
        self.bundle = self.root / "bundle"
        self.marker = self.target / ".paperclip-zh-revision"
        self.area = self.target / f".{RELEASE}"
        for directory in (self.target / "node_modules/paperclipai", self.server / "dist", self.live,
                          self.store / "installs/npm" / OLD, self.root / ".local/bin", self.bundle / "ui-dist"):
            directory.mkdir(parents=True, exist_ok=True)
        (self.store / ".managed-install").write_text("paperclipai managed install store v1\n")
        (self.store / "install.json").write_text("{}")
        (self.store / "current").symlink_to(self.target, target_is_directory=True)
        (self.target / "node_modules/paperclipai/package.json").write_text(json.dumps({"name": "paperclipai", "version": BASE}))
        (self.server / "package.json").write_text(json.dumps({"name": "@paperclipai/server", "version": BASE}))
        (self.server / "dist/build-info.json").write_text(json.dumps({"commit": SERVER_COMMIT}))
        for directory, build in ((self.live, "old"), (self.bundle / "ui-dist", "new")):
            (directory / "sw.js").write_text(f'const BUILD_ID = "{build}";\n')
            (directory / f"{build}.js").write_text(build)
        self.legacy = "a" * 40 + "\n"
        self.marker.write_text(self.legacy)
        self.marker.chmod(0o640)
        files = tree_manifest(self.bundle / "ui-dist")
        (self.bundle / "UI_SHA256SUMS").write_bytes(files)
        (self.bundle / "release.json").write_text(json.dumps({"release": RELEASE, "backend": SERVER_COMMIT,
            "revision": "b" * 40, "ui_sha256": hashlib.sha256(files).hexdigest(), "worker": "new"}))
        shutil.copyfile(Path(__file__).with_name("manage.py"), self.bundle / "manage.py")
        cli = self.root / ".local/bin/paperclipai"
        cli.write_text('#!/bin/sh\nset -eu\nstore="$HOME/.paperclip/cli"\n'
                       'test "$1" = install && test "$2" = --version\n'
                       'ln -sfn "$store/installs/npm/$3" "$store/current"\n')
        cli.chmod(0o700)

    def manage(self, *args, success=True):
        env = {**os.environ, "HOME": str(self.root), "PAPERCLIP_HOME": str(self.store.parent),
               "PAPERCLIP_CLI": str(self.root / ".local/bin/paperclipai")}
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
        self.manage("rollback", "--services-stopped")
        self.manage("rollback", "--services-stopped")
        self.assertEqual(self.marker.read_text(), self.legacy)
        self.assertEqual(self.marker.stat().st_mode & 0o777, 0o640)
        self.assertEqual((self.live / "old.js").read_text(), "old")
        self.assertFalse((self.live / "new.js").exists())

    def test_official_same_version_restores_absent_marker_and_keeps_managed_record(self):
        self.marker.unlink()
        record = (self.store / "install.json").read_bytes()
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        self.manage("rollback", "--services-stopped")
        self.assertFalse(self.marker.exists())
        self.assertEqual((self.store / "install.json").read_bytes(), record)

    def test_repeat_after_exchange_repairs_marker_and_cli_activation(self):
        self.marker.unlink()
        (self.store / "current").unlink()
        (self.store / "current").symlink_to(self.store / "installs/npm" / OLD)
        self.manage("prepare")
        state_file = self.area / "state.json"
        state = json.loads(state_file.read_text())
        state["from_version"] = OLD
        state_file.write_text(json.dumps(state))
        exchange(self.live, self.area / "swap")  # interruption between the directory and marker/CLI changes
        self.manage("apply", "--services-stopped")
        self.assertEqual((self.store / "current").resolve().name, BASE)
        self.manage("rollback", "--services-stopped")
        self.assertEqual((self.store / "current").resolve().name, OLD)
        self.assertFalse(self.marker.exists())

    def test_refuses_damaged_saved_snapshot(self):
        self.manage("prepare")
        self.manage("apply", "--services-stopped")
        (self.area / "swap/old.js").write_text("changed independently")
        self.manage("rollback", "--services-stopped", success=False)
        self.assertTrue((self.live / "new.js").is_file())


if __name__ == "__main__":
    unittest.main()
