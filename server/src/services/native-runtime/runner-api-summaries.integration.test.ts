import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, companies, heartbeatRuns, issues, projects, summarySlots } from "@paperclipai/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startRunnerApiTestServer } from "../../__tests__/helpers/runner-api-server.js";
import { withBuiltInAgentMarker } from "../../lib/built-in-agent-metadata.js";
import { registerRunnerPrpAuthority } from "../../realtime/runner-prp-ws.js";
import { canonicalNativeRuntimeContextDigest, createRunnerdCodexTransport, defaultCapabilityRunnerdBinary } from "../../vendor/paperclip-runner/index.js";
import { getBuiltInAgentDefinition } from "../built-in-agents.js";
import { instanceSettingsService } from "../instance-settings.js";
import { initializeRunIdentity } from "../run-identity.js";
import { PaperclipRunnerToolAuthority } from "./paperclip-runner-tool-authority.js";
import { runnerApiOperation } from "./runner-api-catalog.js";
import { nativeRuntimeContextFixture } from "./runtime-context.test-fixture.js";

const slotOperation = "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}";
const markdown = "**Review the release checklist.** The project is ready for its final review.";
const runnerBinary = process.env.PAPERCLIP_ATTACH_TRANSITION_RUNNER ?? defaultCapabilityRunnerdBinary();

describe("Summarizer managed API callback", () => {
  let server: Awaited<ReturnType<typeof startRunnerApiTestServer>>;

  beforeAll(async () => {
    vi.stubEnv("PAPERCLIP_AGENT_JWT_SECRET", randomUUID());
    vi.stubEnv("PAPERCLIP_RUNNER_API_TOOLS_ENABLED", undefined);
    vi.stubEnv("PAPERCLIP_RUNNER_API_TOOLS_COMPANY_IDS", undefined);
    server = await startRunnerApiTestServer({ deploymentMode: "local_trusted" });
    await instanceSettingsService(server.db).updateExperimental({ enableSummaries: true });
  }, 60_000);

  afterAll(async () => {
    try { await server?.close(); }
    finally { vi.unstubAllEnvs(); }
  });

  function skillCall(method: "GET" | "PUT", replacements: Record<string, string | null>) {
    const skill = getBuiltInAgentDefinition("summarizer")!.bundle!.skill.files["summarize-status/SKILL.md"]!;
    const calls = [...skill.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]!));
    const call = calls.find(value => value.operationId === `${method} ${slotOperation}`);
    expect(call, `stock skill must document the native ${method} callback`).toBeDefined();
    const replace = (value: unknown): unknown => {
      if (typeof value === "string") return replacements[value] !== undefined ? replacements[value] : value;
      if (Array.isArray(value)) return value.map(replace);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, replace(entry)]));
      return value;
    };
    return replace(call) as Record<string, any>;
  }

  async function generation() {
    const fixture = await server.fixture({ conversation: true, disableWakeOnDemand: true });
    await server.db.update(agents).set({
      metadata: withBuiltInAgentMarker(null, { key: "summarizer", featureKeys: ["summarizer"] }),
      adapterConfig: { provider: "codex", model: "gpt-6-luna" },
    }).where(eq(agents.id, fixture.agentId));
    await server.db.update(companies).set({ defaultResponsibleUserId: fixture.responsibleUserId }).where(eq(companies.id, fixture.companyId));
    const response = await fetch(`${server.apiUrl}/api/companies/${fixture.companyId}/summary-slots/project/header/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scopeId: fixture.projectId }),
    });
    expect(response.status).toBe(202);
    const generated = await response.json();
    const issueId = generated.generatingIssue.id as string;
    const runId = randomUUID();
    await server.db.insert(heartbeatRuns).values({ id: runId, companyId: fixture.companyId, agentId: fixture.agentId,
      status: "running", responsibleUserId: fixture.responsibleUserId, runtimeMode: "native", nativeIssueId: issueId,
      invocationSource: "assignment", triggerDetail: "system", contextSnapshot: { issueId } });
    await initializeRunIdentity(server.db, { companyId: fixture.companyId, runId, issueId, responsibleUserId: fixture.responsibleUserId!, cause: "instruction" });
    await server.db.update(issues).set({ status: "in_progress", executionRunId: runId }).where(eq(issues.id, issueId));
    const authority = new PaperclipRunnerToolAuthority(server.db, { ...fixture.authority.binding, issueId, runId });
    const replacements = {
      "<company-id>": fixture.companyId, "<project-id>": fixture.projectId,
      "<generation-issue-id>": issueId, "<previous-revision-id-or-null>": null,
      "<complete-final-Markdown>": markdown, "<model-used>": "gpt-6-luna",
    };
    return { ...fixture, issueId, runId, authority, replacements };
  }

  it("executes the stock skill callbacks from Generate and persists the header revision", async () => {
    const fixture = await generation();
    const definitions = fixture.authority.definitions();
    expect(definitions.map(tool => tool.name)).toEqual(expect.arrayContaining(["search_api", "call_api"]));
    const search: any = await fixture.authority.execute({ tool: "search_api", callId: "discover-summary-write", arguments: { query: `PUT ${slotOperation}` } });
    expect(search.results).toEqual(expect.arrayContaining([expect.objectContaining({ operationId: `PUT ${slotOperation}`, transport: "rest" })]));
    const read = skillCall("GET", fixture.replacements);
    expect(runnerApiOperation(read.operationId).allowedModes).toContain("standard");
    for (const suffix of ["", "/revisions"]) {
      expect(runnerApiOperation(`GET ${slotOperation}${suffix}`).parameters).toEqual(expect.arrayContaining([expect.objectContaining({ in: "query", name: "scopeId" })]));
    }
    expect(await fixture.authority.execute({ tool: "call_api", callId: "read-summary", arguments: read })).toMatchObject({ ok: true, status: 200, data: { slot: { status: "generating" } } });
    const write = { tool: "call_api", callId: "write-summary", arguments: skillCall("PUT", fixture.replacements) };
    const result = await fixture.authority.execute(write);
    expect(result).toMatchObject({ ok: true, status: 200, data: { slot: { status: "idle", lastModel: "gpt-6-luna" }, revision: { body: markdown, revisionNumber: 1, createdByAgentId: fixture.agentId, createdByRunId: fixture.runId } } });
    expect(await fixture.authority.execute(write)).toEqual(result);
    const header = await fetch(`${server.apiUrl}/api/companies/${fixture.companyId}/summary-slots/project/header?scopeId=${fixture.projectId}`);
    expect(await header.json()).toMatchObject({ slot: { status: "idle" }, document: { body: markdown, latestRevisionNumber: 1 } });
    const snapshot = await fixture.snapshot();
    expect(snapshot.documentRevisions.filter(row => row.body === markdown)).toHaveLength(1);
    expect(snapshot.documents).toEqual(expect.arrayContaining([expect.objectContaining({ latestBody: "Document verification code: silver-wren." })]));
    expect(snapshot.activity).toEqual(expect.arrayContaining([expect.objectContaining({ action: "summary_slot.write", agentId: fixture.agentId, runId: fixture.runId })]));
  });

  it("rejects another project, another company, and a non-Summarizer writer", async () => {
    const fixture = await generation();
    const otherProjectId = randomUUID();
    await server.db.insert(projects).values({ id: otherProjectId, companyId: fixture.companyId, name: "Other project" });
    const input = skillCall("PUT", fixture.replacements);
    const otherProject = await fixture.authority.execute({ tool: "call_api", callId: "other-project", arguments: { ...input, body: { ...input.body, scopeId: otherProjectId } } });
    expect(otherProject).toMatchObject({ ok: false, status: 403 });
    await expect(fixture.authority.execute({ tool: "call_api", callId: "other-company", arguments: { ...input, pathParams: { ...input.pathParams, companyId: fixture.foreignCompanyId } } })).rejects.toThrow("another company");
    await server.db.update(agents).set({ metadata: {} }).where(eq(agents.id, fixture.agentId));
    expect(await fixture.authority.execute({ tool: "call_api", callId: "ordinary-agent", arguments: input })).toMatchObject({ ok: false, status: 403 });
    expect((await fixture.snapshot()).documentRevisions.filter(row => row.body === markdown)).toHaveLength(0);
    expect(await server.db.select().from(summarySlots).where(eq(summarySlots.scopeId, otherProjectId))).toHaveLength(0);
  });

  it.skipIf(!process.env.PAPERCLIP_REQUIRE_RUNNER_API_INTEGRATION && !existsSync(runnerBinary))("writes through runnerd and PRP with a scripted provider (no model login)", async () => {
    const fixture = await generation();
    const provider = join(server.root, `summary-provider-${randomUUID()}.mjs`);
    const calls = [skillCall("GET", fixture.replacements), skillCall("PUT", fixture.replacements)];
    await writeFile(provider, `#!${process.execPath}
import { createInterface } from 'node:readline';
const calls = ${JSON.stringify(calls)};
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
let step = 0;
const next = () => { const args = calls[step++]; if (args) send({id:'call-'+step,method:'item/tool/call',params:{threadId:'summary-thread',turnId:'summary-turn',itemId:'summary-item-'+step,callId:'summary-call-'+step,tool:'call_api',arguments:args}}); else send({method:'turn/completed',params:{turn:{id:'summary-turn',status:'completed'}}}); };
for await (const line of createInterface({input:process.stdin})) {
  const message = JSON.parse(line);
  if (!message.method) { if (String(message.id).startsWith('call-')) { const receipt = JSON.parse(message.result.contentItems[0].text); if (receipt.result?.status !== 200) throw new Error('Summary callback failed'); next(); } continue; }
  if (message.method === 'initialize') send({id:message.id,result:{userAgent:'scripted-summary-provider'}});
  else if (message.method === 'thread/start') send({id:message.id,result:{thread:{id:'summary-thread',sessionId:'summary-session'}}});
  else if (message.method === 'turn/start') { send({id:message.id,result:{turn:{id:'summary-turn',status:'inProgress'}}}); send({method:'turn/started',params:{turn:{id:'summary-turn'}}}); next(); }
  else if (message.id !== undefined) send({id:message.id,result:{}});
}
`);
    await chmod(provider, 0o700);
    const runtimeContext = nativeRuntimeContextFixture();
    const assetRoot = join(server.root, "companies", fixture.companyId, "agents", fixture.agentId, "immutable-runtime-assets");
    runtimeContext.instructions.bundle.rootPath = join(assetRoot, "instructions");
    await mkdir(runtimeContext.instructions.bundle.rootPath, { recursive: true });
    await writeFile(join(runtimeContext.instructions.bundle.rootPath, "AGENTS.md"), "Write the assigned summary.");
    runtimeContext.skills = await Promise.all(Array.from({ length: 25 }, async (_, index) => {
      const name = `summary-skill-${index}`;
      const rootPath = join(assetRoot, "skills", `${randomUUID()}-${name}`);
      await mkdir(rootPath, { recursive: true });
      await writeFile(join(rootPath, "SKILL.md"), `# ${name}\n`);
      return { key: `company/${name}`, runtimeName: name, versionId: null, bundle: { ...runtimeContext.instructions.bundle, rootPath } };
    }));
    runtimeContext.aggregateDigest = canonicalNativeRuntimeContextDigest(runtimeContext);
    const stateDirectory = join(server.root, `summary-runner-${randomUUID()}`);
    const bundle = createRunnerdCodexTransport({
      runnerBinary, codexCommand: provider, runtimeContext,
      sourceCodexHome: join(server.root, "empty-source-codex"), environment: {},
      stateDirectory, lifecyclePolicy: { mode: "per_turn", idleTimeoutMs: null },
      prpIdentity: { runnerInstanceId: "summary-test", environmentLeaseId: "summary-test-lease", runId: fixture.runId, normalizedSessionId: "summary-test-session", turnId: "summary-test-turn", itemId: "summary-test-item" },
      controlPlaneRegistration: prp => registerRunnerPrpAuthority({ companyId: fixture.companyId, runId: fixture.runId, authority: prp }),
    });
    bundle.transport.setServerRequestHandler(async request => {
      const params = request.params as any;
      const result = await fixture.authority.execute({ tool: params.tool, arguments: params.arguments, callId: params.callId });
      return { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(result) }] };
    });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let phase = "initialize";
    try {
      await Promise.race([
        (async () => {
          await bundle.transport.request("initialize", {});
          phase = "thread/start";
          await bundle.transport.request("thread/start", { cwd: fixture.workspace, dynamicTools: fixture.authority.definitions() });
          phase = "turn/start";
          await bundle.transport.request("turn/start", { input: [{ type: "text", text: "Write the assigned summary" }] });
          phase = "callbacks";
          for await (const notification of bundle.transport.notifications()) if (notification.method === "turn/completed") return;
        })(),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error(`Summary provider did not finish ${phase}: ${bundle.evidence().diagnostics.join("; ")}`)), 10_000); }),
      ]);
      expect((await fixture.snapshot()).documentRevisions).toEqual(expect.arrayContaining([expect.objectContaining({ body: markdown, createdByRunId: fixture.runId })]));
      expect(bundle.evidence().diagnostics).toContain("runnerd authenticated to the durable PRP control plane");
    } finally {
      clearTimeout(timeout);
      await bundle.transport.close();
      // Runner seals the skill copies. The temporary server removes them after the transport exits.
      for (const skill of runtimeContext.skills) {
        const copy = join(stateDirectory, "codex-home", "skills", skill.runtimeName);
        if (existsSync(copy)) await chmod(copy, 0o700);
      }
    }
  }, 30_000);
});
