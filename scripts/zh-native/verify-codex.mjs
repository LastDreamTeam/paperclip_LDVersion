#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { codex: { type: "string" }, "server-dist": { type: "string" }, help: { type: "boolean" } } });
if (values.help) {
  console.log("node verify-codex.mjs [--codex /absolute/path/to/codex] [--server-dist /absolute/server/dist]");
  process.exit(0);
}

function executable(name, searchPath) {
  const candidates = isAbsolute(name) ? [name] : searchPath.split(delimiter).filter(isAbsolute).map(dir => join(dir, name));
  for (const file of candidates) {
    try { accessSync(file, constants.X_OK); return file; } catch { /* Try the next PATH entry. */ }
  }
  throw new Error(`找不到可执行文件 ${name}`);
}

function managedServerDist() {
  const home = process.env.PAPERCLIP_HOME || join(homedir(), ".paperclip");
  const payload = realpathSync(join(home, "cli/current"));
  const cli = join(payload, "node_modules/paperclipai/package.json");
  const version = JSON.parse(readFileSync(cli, "utf8")).version;
  for (const dir of createRequire(cli).resolve.paths("@paperclipai/server")) {
    const manifest = join(dir, "@paperclipai/server/package.json");
    if (!existsSync(manifest)) continue;
    const canonical = realpathSync(manifest);
    assert.ok(canonical.startsWith(payload + "/"), "Server 不在当前 managed npm 安装目录内");
    const pkg = JSON.parse(readFileSync(canonical, "utf8"));
    assert.ok(pkg.name === "@paperclipai/server" && pkg.version === version, "当前 CLI 与 Server 版本不一致");
    return join(dirname(canonical), "dist");
  }
  throw new Error("当前 managed CLI 缺少 @paperclipai/server");
}

async function verify() {
  assert.equal(process.platform, "linux", "请在 Linux managed npm 设备上运行");
  const serverDist = values["server-dist"] ?? managedServerDist();
  assert.ok(isAbsolute(serverDist), "--server-dist 需要绝对路径");
  const sdk = join(serverDist, "vendor/paperclip-runner");
  const load = file => import(pathToFileURL(join(sdk, file)).href);
  const { createLocalRunnerdProviderEnvironment, localCodexCommandSource } = await load("live/runnerd-codex-transport.js");
  const { createRunnerdCodexAppServerArgs } = await load("live/runner-provider-launch.js");
  const { createSecuredCodexThreadParams } = await load("drivers/codex/codex-security-config.js");
  const { ProcessCodexAppServerTransport } = await load("drivers/codex/app-server-transport.js");
  const codex = executable(values.codex ?? "codex", process.env.PATH ?? "");
  const root = mkdtempSync(join(homedir(), ".paperclip-verify-codex-"));
  let transport;
  let timer;
  try {
    const workspace = join(root, "workspace");
    const codexHome = join(root, "codex-home");
    const assets = join(root, "companies", randomUUID(), "agents", randomUUID(), "immutable-runtime-assets");
    const skills = Array.from({ length: 25 }, (_, i) => join(assets, "skills", randomUUID() + "-summary-skill-" + i));
    const instructions = join(assets, "instructions");
    const unassigned = join(assets, "skills", "unassigned");
    for (const dir of [workspace, join(codexHome, "skills"), instructions, ...skills, unassigned]) mkdirSync(dir, { recursive: true });
    for (const dir of [workspace, instructions]) writeFileSync(join(dir, "AGENTS.md"), "Read the local verification fixture.\n");
    for (const dir of [...skills, unassigned]) writeFileSync(join(dir, "SKILL.md"), "# Verification fixture\n");
    const privateMarker = join(codexHome, "private-marker");
    writeFileSync(privateMarker, "private fixture\n", { mode: 0o600 });
    const source = { PATH: [dirname(process.execPath), dirname(codex), "/usr/bin", "/bin"].join(delimiter), LANG: "C.UTF-8" };
    const environment = await createLocalRunnerdProviderEnvironment({
      provider: "codex", options: { environment: source }, codexHome, hasRuntimeContext: false,
      identity: { runnerInstanceId: "release-check", runId: randomUUID(), normalizedSessionId: randomUUID() },
    }, { command: codex, cwd: workspace });
    const packagedHelper = join(sdk, "bin/ld-bookworm-x64/codex-sandbox-tools/bwrap");
    const distroHelper = "/usr/bin/bwrap";
    let helper = null;
    if (existsSync(distroHelper)) {
      helper = realpathSync(executable("bwrap", environment.PATH ?? ""));
      const modern = execFileSync(distroHelper, ["--help"], { encoding: "utf8" }).includes("--argv0");
      assert.equal(helper, realpathSync(modern ? distroHelper : packagedHelper), "Provider 未选择当前系统所需的受信 bwrap");
    }
    const helperHash = helper && createHash("sha256").update(readFileSync(helper)).digest("hex");
    const commandSource = localCodexCommandSource(source, environment);
    const expectedPath = helper === packagedHelper ? dirname(packagedHelper) + delimiter + source.PATH : source.PATH;
    assert.equal(environment.PATH, expectedPath, "Provider PATH 未保留原有顺序");
    assert.equal(commandSource.PATH, expectedPath, "沙箱命令使用的 PATH 与 Provider 不一致");
    const args = createRunnerdCodexAppServerArgs({
      environment: commandSource, codexHome, codexCommand: codex, workingDirectory: workspace, instructionWorkingCopyRoot: workspace,
      readOnlyRoots: [join(codexHome, "skills"), instructions, ...skills], disableWebSearch: true,
    });
    assert.ok(args.length <= 64 && args.every(arg => Buffer.byteLength(arg) <= 4096), "25 个技能的启动参数超过 Runner 上限");
    assert.equal(args.at(-1), "app-server");
    transport = new ProcessCodexAppServerTransport({ command: codex, args, environment, workingDirectory: workspace, processGroup: true });
    const probe = [
      'cat "$1/AGENTS.md" "$2/SKILL.md" > /dev/null',
      '! cat "$3" > /dev/null 2>&1 || exit 10',
      '! cat "$4/SKILL.md" > /dev/null 2>&1 || exit 11',
      '! touch "$2/forbidden" 2>/dev/null || exit 12',
      ': > "$1/allowed"',
    ].join("\n");
    const session = async () => {
      const init = await transport.request("initialize", { clientInfo: { name: "paperclip_release_check", version: "1" }, capabilities: { experimentalApi: true } });
      transport.notify("initialized");
      const thread = createSecuredCodexThreadParams(workspace, "default", true, true, environment);
      const result = await transport.request("thread/start", { ...thread, ephemeral: true });
      assert.ok(result.thread?.id, "Codex 未返回线程 ID");
      const command = await transport.request("command/exec", {
        command: ["/bin/sh", "-ec", probe, "check", workspace, skills[0], privateMarker, unassigned],
        cwd: workspace, permissionProfile: thread.permissions, timeoutMs: 15_000,
      });
      assert.equal(command.exitCode, 0, "Codex 沙箱命令失败：" + String(command.stderr).slice(-512));
      assert.ok(existsSync(join(workspace, "allowed")) && !existsSync(join(skills[0], "forbidden")));
      return { cli: init.userAgent, threadId: result.thread.id };
    };
    const started = await Promise.race([session(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Codex 会话或沙箱命令超时")), 45_000);
    })]);
    console.log(JSON.stringify({ ...started, helper: helper ?? "Codex bundled default", helperSha256: helperHash, skills: skills.length, sandboxChecks: "passed" }));
  } finally {
    clearTimeout(timer);
    try { await transport?.close(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });
