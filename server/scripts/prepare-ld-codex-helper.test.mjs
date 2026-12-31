import assert from "node:assert/strict";
import { test } from "node:test";
import { link, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPrivateHelper, prepareLdCodexHelper, resolvePinnedHelper } from "./prepare-ld-codex-helper.mjs";

test("unmarked builds do not need an LD platform package", async () => {
  await prepareLdCodexHelper("/not-a-release", { PAPERCLIP_UPDATE_CHANNEL: "upstream" });
});

test("staging checks the Runner's pinned platform package and rejects corrupted resources", async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "ld-pin-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  await assert.rejects(resolvePinnedHelper(base), /缺少/);
  const runner = JSON.parse(await readFile(new URL("../../packages/paperclip-runner/package.json", import.meta.url), "utf8"));
  const version = `${runner.dependencies["@openai/codex"]}-linux-x64`;
  for (const [layout, location] of [
    ["npm", "node_modules/@openai/codex-linux-x64"],
    ["pnpm", `node_modules/.pnpm/@openai+codex@${version}/node_modules/@openai/codex`],
  ]) {
    const release = join(base, layout);
    const dir = join(release, location);
    const vendor = join(dir, "vendor/x86_64-unknown-linux-musl/codex-resources");
    await mkdir(vendor, { recursive: true });
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "@openai/codex", version }));
    await writeFile(join(vendor, "bwrap"), "not a helper");
    await assert.rejects(resolvePinnedHelper(release), /校验失败/);
  }
});

test("private copy never shares the package inode or overwrites another release", { skip: process.platform !== "linux" }, async (t) => {
  const sdk = await mkdtemp(join(tmpdir(), "ld-stage-"));
  t.after(() => rm(sdk, { recursive: true, force: true }));
  const file = join(sdk, "source");
  await writeFile(file, "fixture", { mode: 0o700 });
  await link(file, join(sdk, "prior-release"));
  await installPrivateHelper(sdk, file);
  const dest = join(sdk, "bin/ld-bookworm-x64/codex-sandbox-tools/bwrap");
  assert.equal((await lstat(dest)).nlink, 1);
  assert.equal((await lstat(dest)).mode & 0o777, 0o555);
  assert.equal((await lstat(file)).mode & 0o777, 0o700);
  await assert.rejects(installPrivateHelper(sdk, file), { code: "EEXIST" });
  assert.equal(await readFile(dest, "utf8"), "fixture");
  const other = join(sdk, "other");
  await mkdir(other);
  await symlink(join(sdk, "bin"), join(other, "bin"));
  await assert.rejects(installPrivateHelper(other, file), /重定向/);
});
