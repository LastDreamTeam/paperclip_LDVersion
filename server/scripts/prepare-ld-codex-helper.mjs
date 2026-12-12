import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";

// Keep this in sync with scripts/zh-native/manage.py. The managed npm installer
// already handles that layout. Source bundles also need a private, single-link
// copy in the *final* release, even when the rest was staged with --link-dest.
const version = "0.170.0-linux-x64";
const digest = "15fd5f2673d2e1c2f80e34e5108462fd014f5e8bbc7b0731f1ab23d1ff1ac140";

async function optional(path, operation) {
  try { return await operation(path); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

export async function prepareLdCodexHelper(root, env = process.env) {
  if (process.platform !== "linux" || process.arch !== "x64") return;
  const channel = env.PAPERCLIP_UPDATE_CHANNEL ??
    (await optional(join(root, ".paperclip-update-channel"), file => readFile(file, "utf8")))?.trim();
  if (channel !== "main_ld") return;
  const release = await optional("/etc/os-release", file => readFile(file, "utf8"));
  if (!/^ID=(?:debian|"debian")$/m.test(release ?? "") ||
      !/^VERSION_ID=(?:12|"12")$/m.test(release ?? "")) return;
  const base = await realpath(root);
  const sdk = join(base, "server/dist/vendor/paperclip-runner");
  if (await realpath(sdk) !== sdk) throw new Error("Runner 目录不能通过符号链接重定向");
  const { verifyCodexSandboxToolDirectory } = await import(pathToFileURL(join(sdk, "live/codex-sandbox-helper.js")).href);
  const directory = join(sdk, "bin/ld-bookworm-x64/codex-sandbox-tools");
  const target = join(directory, "bwrap");
  if (!(await optional(target, lstat))) {
    const source = await resolvePinnedHelper(base);
    await installPrivateHelper(sdk, source);
  }
  // Reuse the runtime verifier. Do not silently fall back to an older system tool.
  await verifyCodexSandboxToolDirectory(directory, []);
  console.log("[bundle-runtime] 已核验 Codex 沙箱组件");
}

export async function resolvePinnedHelper(base) {
  for (const location of ["server/node_modules/@openai/codex-linux-x64", "node_modules/@openai/codex-linux-x64",
    "node_modules/.pnpm/node_modules/@openai/codex-linux-x64",
    `node_modules/.pnpm/@openai+codex@${version}/node_modules/@openai/codex`]) {
    const dir = await optional(join(base, location), realpath);
    if (!dir) continue;
    if (!dir.startsWith(base + sep)) throw new Error("Codex 依赖不在本次发布目录内");
    const info = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    if (info.name !== "@openai/codex" || info.version !== version) continue;
    const path = join(dir, "vendor/x86_64-unknown-linux-musl/codex-resources/bwrap");
    if (await realpath(path) !== path || !(await lstat(path)).isFile() ||
        createHash("sha256").update(await readFile(path)).digest("hex") !== digest) {
      throw new Error("Codex 沙箱组件校验失败，请重新安装锁定的官方平台依赖");
    }
    return path;
  }
  throw new Error(`缺少 @openai/codex@${version} 平台依赖，停止打包`);
}

export async function installPrivateHelper(sdk, source) {
  let dir = sdk;
  for (const part of ["bin", "ld-bookworm-x64", "codex-sandbox-tools"]) {
    dir = join(dir, part);
    if (!(await optional(dir, lstat))) await mkdir(dir, { mode: 0o755 });
    if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) {
      throw new Error("沙箱组件目录不可重定向");
    }
  }
  const target = join(dir, "bwrap");
  await copyFile(source, target, constants.COPYFILE_EXCL);
  await chmod(target, 0o555);
}
