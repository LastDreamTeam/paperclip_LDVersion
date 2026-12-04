import { chmod, copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveCodexCommand } from "../drivers/codex/codex-command.js";
import { codexExecutableReadOnlyRoots } from "../drivers/codex/codex-security-config.js";
import { applyBookwormCodexSandboxTool, verifyCodexSandboxToolDirectory } from "./codex-sandbox-helper.js";
import { createLocalRunnerdProviderEnvironment, localCodexCommandSource } from "./runnerd-codex-transport.js";
import { createRunnerdCodexAppServerArgs } from "./runner-provider-launch.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ld-codex-sandbox-"));
  roots.push(root);
  const sdk = join(root, "dist/vendor/paperclip-runner");
  const directory = join(sdk, "bin/ld-bookworm-x64/codex-sandbox-tools");
  const file = join(directory, "bwrap");
  const workspace = join(root, "workspace");
  await mkdir(directory, { recursive: true });
  await mkdir(workspace);
  const command = resolveCodexCommand();
  const vendor = codexExecutableReadOnlyRoots({}, command).find(candidate => candidate.endsWith("/vendor"));
  if (!vendor) throw new Error("Missing the Runner's pinned Linux Codex platform package");
  await copyFile(join(vendor, "x86_64-unknown-linux-musl/codex-resources/bwrap"), file);
  await chmod(file, 0o555);
  return { root, sdk, directory, file, command, workspace };
}

describe.runIf(process.platform === "linux" && process.arch === "x64")("qualified Codex sandbox helper", () => {
  it("verifies the release bytes and excludes the writable project and its aliases", async () => {
    const { sdk, directory, workspace } = await fixture();
    await expect(verifyCodexSandboxToolDirectory(directory, [workspace])).resolves.toBeUndefined();
    await expect(verifyCodexSandboxToolDirectory(directory, [sdk])).rejects.toThrow("runner_codex_sandbox_helper_invalid");
    const alias = join(workspace, "install");
    await symlink(sdk, alias);
    await expect(verifyCodexSandboxToolDirectory(directory, [alias])).rejects.toThrow("runner_codex_sandbox_helper_invalid");
  });

  it("rejects altered bytes even after a validated launch", async () => {
    const { directory, file } = await fixture();
    await verifyCodexSandboxToolDirectory(directory, []);
    await chmod(file, 0o755);
    const bytes = await readFile(file);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(file, bytes);
    await expect(verifyCodexSandboxToolDirectory(directory, [])).rejects.toThrow("runner_codex_sandbox_helper_invalid");
  });

  it.each(["sibling", "file symlink", "hardlink", "writable directory", "writable parent", "setuid"])(
    "rejects a %s", async problem => {
      const { root, directory, file } = await fixture();
      if (problem === "sibling") await writeFile(join(directory, "node"), "");
      if (problem === "hardlink") await link(file, join(root, "extra"));
      if (problem === "file symlink") {
        const outside = join(root, "outside");
        await copyFile(file, outside);
        await rm(file);
        await symlink(outside, file);
      }
      if (problem === "writable directory") await chmod(directory, 0o777);
      if (problem === "writable parent") await chmod(dirname(directory), 0o777);
      if (problem === "setuid") await chmod(file, 0o4755);
      await expect(verifyCodexSandboxToolDirectory(directory, [])).rejects.toThrow();
    },
  );

  it("on Bookworm selects the verified file before PATH, and refuses a missing component", async () => {
    const { sdk, directory, file, command, workspace } = await fixture();
    const env = { PATH: workspace + ":/usr/bin:/bin" };
    await writeFile(join(workspace, "bwrap"), "not an executable to run", { mode: 0o755 });
    await applyBookwormCodexSandboxTool(env, sdk, command, [workspace]);
    const distro = await readFile("/etc/os-release", "utf8");
    const legacy = distro.includes("VERSION_CODENAME=bookworm") && existsSync("/usr/bin/bwrap")
      && !execFileSync("/usr/bin/bwrap", ["--help"], { encoding: "utf8" }).includes("--argv0");
    if (legacy) {
      expect(env.PATH).toBe(directory + ":" + workspace + ":/usr/bin:/bin");
      const selected = env.PATH;
      await applyBookwormCodexSandboxTool(env, sdk, command, [workspace]);
      expect(env.PATH).toBe(selected);
      await rm(file);
      await expect(applyBookwormCodexSandboxTool(env, sdk, command, [workspace])).rejects.toThrow("runner_codex_sandbox_helper_invalid");
    } else {
      expect(env.PATH).toBe(workspace + ":/usr/bin:/bin");
    }
  });
});

it("preserves a custom launch and transfers only the helper lookup to Codex command policy", async () => {
  const environment = { PATH: "/service/bin:/usr/bin" };
  const launch = { cwd: process.cwd(), command: process.execPath };
  const provider = await createLocalRunnerdProviderEnvironment({
    provider: "codex", options: { environment },
    identity: { runnerInstanceId: "runner", runId: "run", normalizedSessionId: "session", environmentLeaseId: "lease", turnId: "turn", itemId: "item" },
    codexHome: "/instance/private", runtimeContextPath: "/instance/context", hasRuntimeContext: false,
  }, launch);
  expect(environment.PATH).toBe("/service/bin:/usr/bin");
  expect(provider.PATH).toBe(environment.PATH);
  expect(provider).not.toBe(environment);
  expect(localCodexCommandSource(environment, provider)).toBe(environment);
  const selected = { PATH: "/verified-tools:" + environment.PATH, OPENAI_API_KEY: "provider-only" };
  const commandSource = localCodexCommandSource(environment, selected);
  expect(commandSource).toEqual({ PATH: selected.PATH });
  const args = createRunnerdCodexAppServerArgs({ environment: commandSource, codexCommand: process.execPath, codexHome: "/instance/private" });
  expect(args.find(arg => arg.startsWith("shell_environment_policy.set="))).toContain(JSON.stringify(selected.PATH));
  expect(args.join("\n")).not.toContain("provider-only");
  expect(args.filter(arg => arg.includes(".filesystem=")).join("\n")).not.toContain("/verified-tools");
});
