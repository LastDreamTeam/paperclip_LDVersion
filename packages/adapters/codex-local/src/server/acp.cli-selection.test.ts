import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";
import { createCodexAcpExecutor } from "./acp.js";

const execute = vi.hoisted(() => vi.fn(async (_ctx: AdapterExecutionContext) => ({ exitCode: 0 })));
vi.mock("@paperclipai/adapter-utils/acpx-engine/execute", () => ({
  createAcpxEngineExecutor: () => execute,
}));

describe("Codex CLI selection for ACP", () => {
  let root: string;
  const binary = process.platform === "win32" ? "codex.EXE" : "codex";

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-acp-cli-"));
    vi.stubEnv("CODEX_PATH", undefined);
    vi.stubEnv("PATH", root);
    vi.stubEnv("HOME", root);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  async function selected(env: Record<string, string> = {}, remote = false) {
    const ctx: AdapterExecutionContext = {
      runId: "run-1",
      agent: { id: "agent-1", companyId: "company-1", name: "Codex", adapterType: "codex_local", adapterConfig: {} },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
      context: {},
      onLog: async () => {},
      config: { model: "gpt-6.1-sol", env },
      executionTarget: remote ? {
        kind: "remote", transport: "sandbox", providerKey: "test", remoteCwd: "/work",
        runner: { execute: async () => { throw new Error("unexpected remote call"); } },
      } : null,
    };
    await createCodexAcpExecutor()(ctx);
    const [{ config }] = execute.mock.lastCall!;
    expect(config.model).toBe("gpt-6.1-sol");
    return (config.env as Record<string, string>).CODEX_PATH;
  }

  it("uses the service user's executable from PATH without per-agent configuration", async () => {
    const file = path.join(root, binary);
    await fs.writeFile(file, "", { mode: 0o755 });
    expect(await selected()).toBe(file);
  });

  it("honors the agent override before the service override and the service override before PATH", async () => {
    await fs.writeFile(path.join(root, binary), "", { mode: 0o755 });
    vi.stubEnv("CODEX_PATH", "service-codex");
    expect(await selected()).toBe("service-codex");
    expect(await selected({ CODEX_PATH: "agent-codex" })).toBe("agent-codex");
    expect(await selected({ CODEX_PATH: "" })).toBe("");
  });

  it("skips relative entries and directories and falls back to the bundled CLI on an empty agent PATH", async () => {
    await fs.mkdir(path.join(root, binary));
    expect(await selected({ PATH: [".", root].join(path.delimiter) })).toBeUndefined();
    await fs.rm(path.join(root, binary), { recursive: true });
    await fs.writeFile(path.join(root, binary), "", { mode: 0o755 });
    expect(await selected({ PATH: "" })).toBeUndefined();
  });

  it("uses the agent PATH before the service PATH", async () => {
    const agentBin = path.join(root, "agent");
    await fs.mkdir(agentBin);
    await fs.writeFile(path.join(root, binary), "", { mode: 0o755 });
    await fs.writeFile(path.join(agentBin, binary), "", { mode: 0o755 });
    expect(await selected({ PATH: agentBin })).toBe(path.join(agentBin, binary));
  });

  it("discovers the service user's local npm prefix when systemd omits it from PATH", async () => {
    const userBin = path.join(root, ".local", "bin");
    await fs.mkdir(userBin, { recursive: true });
    await fs.writeFile(path.join(userBin, binary), "", { mode: 0o755 });
    expect(await selected()).toBe(path.join(userBin, binary));
  });

  it.skipIf(process.platform === "win32")("skips non-executable files", async () => {
    await fs.writeFile(path.join(root, binary), "", { mode: 0o644 });
    expect(await selected({ PATH: root })).toBeUndefined();
  });

  it("keeps service overrides and host PATH out of remote execution", async () => {
    await fs.writeFile(path.join(root, binary), "", { mode: 0o755 });
    expect(await selected({}, true)).toBeUndefined();
    vi.stubEnv("CODEX_PATH", "host-codex");
    expect(await selected({}, true)).toBeUndefined();
    expect(await selected({ CODEX_PATH: "/opt/remote/codex" }, true)).toBe("/opt/remote/codex");
  });
});
