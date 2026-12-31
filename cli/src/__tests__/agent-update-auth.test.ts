import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAgentCommands } from "../commands/client/agent.js";
import { getStoredBoardCredential } from "../client/board-auth.js";

const base = "http://127.0.0.1:3198";
const agentId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const payload = { title: "Builder", adapterConfig: { model: "private-model" } };
const challenge = {
  token: "challenge-secret", boardApiToken: "pending-key",
  approvalPath: "/cli-auth/approve", pollPath: "/cli-auth/challenges/1",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
};

function update(...args: string[]) {
  const program = new Command().exitOverride();
  program.configureOutput({ writeErr: () => {} });
  registerAgentCommands(program);
  return program.parseAsync([
    "agent", "update", agentId, "--api-base", base, "--payload-json", JSON.stringify(payload), "--json", ...args,
  ], { from: "user" });
}

describe("agent update from a service account", () => {
  let home: string;
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-agent-login-"));
    for (const key of ["API_KEY", "PUBLIC_URL", "COMPANY_ID", "AGENT_ID", "RUN_ID"]) {
      vi.stubEnv(`PAPERCLIP_${key}`, undefined);
    }
    vi.stubEnv("PAPERCLIP_CONTEXT", path.join(home, "context.json"));
    vi.stubEnv("PAPERCLIP_AUTH_STORE", path.join(home, "auth.json"));
    vi.stubGlobal("fetch", fetchMock.mockReset());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("explains anonymous 404 without retrying the mutation or assuming the agent exists", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Agent not found" }, { status: 404 }));
    await expect(update()).rejects.toThrow("exit");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("--board-login"));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("404"));
  });

  it("obtains approval before PATCH, keeps the payload out of the approval label and reuses the key", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(challenge))
      .mockResolvedValueOnce(Response.json({ status: "approved" }))
      .mockResolvedValueOnce(Response.json({ userId: "user" }))
      .mockResolvedValueOnce(Response.json({ id: agentId, ...payload }))
      .mockResolvedValueOnce(Response.json({ id: agentId, ...payload }));
    await update("--board-login", "--company-id", companyId);
    await update();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      base + "/api/cli-auth/challenges", base + "/api/cli-auth/challenges/1?token=challenge-secret",
      base + "/api/cli-auth/me", base + "/api/agents/" + agentId, base + "/api/agents/" + agentId,
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      requestedAccess: "board", requestedCompanyId: companyId, command: "paperclipai agent update",
    });
    for (const [, init] of fetchMock.mock.calls.slice(2)) {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer pending-key");
    }
    expect(fetchMock.mock.calls[3][1]?.method).toBe("PATCH");
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toEqual(payload);
    expect(getStoredBoardCredential(base)?.userId).toBe("user");
    expect(getStoredBoardCredential(base + "/other")).toBeNull();
    expect(console.log).toHaveBeenCalledTimes(2);
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining("pending-key"));
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining("approve"));
  });

  it.each(["cancelled", "expired", "invalid identity", "missing identity"])("does not save or patch after %s", async (outcome) => {
    fetchMock.mockResolvedValueOnce(Response.json(challenge))
      .mockResolvedValueOnce(Response.json({ status: outcome.endsWith("identity") ? "approved" : outcome }))
      .mockResolvedValueOnce(outcome === "missing identity"
        ? Response.json({})
        : Response.json({ error: "Unauthorized" }, { status: 401 }));
    await expect(update("--board-login")).rejects.toThrow("exit");
    expect(getStoredBoardCredential(base)).toBeNull();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

  it("does not attempt another login or retry a forbidden update after approval", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(challenge))
      .mockResolvedValueOnce(Response.json({ status: "approved" }))
      .mockResolvedValueOnce(Response.json({ userId: "user" }))
      .mockResolvedValueOnce(Response.json({ error: "User access required" }, { status: 403 }));
    await expect(update("--board-login")).rejects.toThrow("exit");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("403"));
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining("--board-login"));
  });

  it("does not silently change the API base on a challenge 404", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 404 }));
    await expect(update("--api-base", base + "/api", "--board-login")).rejects.toThrow("exit");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("--api-base"));
    expect(getStoredBoardCredential(base)).toBeNull();
  });

  it.each(["API_KEY", "AGENT_ID", "RUN_ID", "agent profile", "explicit key"])("refuses to switch from %s", async (mode) => {
    if (mode === "agent profile") {
      fs.writeFileSync(path.join(home, "context.json"), JSON.stringify({ profiles: { default: { persona: "agent" } } }));
    } else if (mode !== "explicit key") {
      vi.stubEnv(`PAPERCLIP_${mode}`, "already-set");
    }
    await expect(update("--board-login", ...(mode === "explicit key" ? ["--api-key", "key"] : []))).rejects.toThrow("exit");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
