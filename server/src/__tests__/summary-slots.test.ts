import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  activityLog,
  agents,
  agentWakeupRequests,
  companies,
  createDb,
  documentRevisions,
  documents,
  executionWorkspaces,
  heartbeatRuns,
  issues,
  projectWorkspaces,
  projects,
  summarySlots,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { summarySlotService } from "../services/summary-slots.ts";
import { withBuiltInAgentMarker } from "../lib/built-in-agent-metadata.ts";
import { issueService } from "../services/issues.ts";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

function issuePrefix(id: string) {
  return `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres summary-slot tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("summary slot service", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-summary-slots-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(summarySlots);
    await db.delete(documentRevisions);
    await db.delete(documents);
    await db.delete(issues);
    await db.delete(agentWakeupRequests);
    await db.delete(heartbeatRuns);
    await db.delete(executionWorkspaces);
    await db.delete(projectWorkspaces);
    await db.delete(projects);
    await db.delete(activityLog);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Paperclip",
      issuePrefix: issuePrefix(companyId),
      defaultResponsibleUserId: "responsible-user",
    });
    return companyId;
  }

  async function seedProject(companyId: string) {
    const projectId = randomUUID();
    await db.insert(projects).values({ id: projectId, companyId, name: "Paperclip App" });
    return projectId;
  }

  async function seedProjectWorkspace(companyId: string, projectId: string) {
    const projectWorkspaceId = randomUUID();
    await db.insert(projectWorkspaces).values({
      id: projectWorkspaceId,
      companyId,
      projectId,
      name: "Primary workspace",
    });
    return projectWorkspaceId;
  }

  async function seedExecutionWorkspace(
    companyId: string,
    projectId: string,
    projectWorkspaceId: string | null = null,
  ) {
    const executionWorkspaceId = randomUUID();
    await db.insert(executionWorkspaces).values({
      id: executionWorkspaceId,
      companyId,
      projectId,
      projectWorkspaceId,
      mode: "isolated_workspace",
      strategyType: "git_worktree",
      name: `Execution workspace ${executionWorkspaceId}`,
    });
    return executionWorkspaceId;
  }

  async function seedSummarizer(companyId: string, ready = true) {
    const agentId = randomUUID();
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Summarizer",
      role: "general",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: ready ? { model: "gpt-5.4" } : {},
      metadata: withBuiltInAgentMarker(null, { key: "summarizer", featureKeys: ["summarizer"] }),
    });
    return agentId;
  }

  async function seedPlainAgent(companyId: string) {
    const agentId = randomUUID();
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Coder",
      role: "engineer",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: { model: "gpt-5.4" },
    });
    return agentId;
  }

  async function seedRun(companyId: string, agentId: string) {
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running" });
    return runId;
  }

  function projectSelector(companyId: string, projectId: string) {
    return { companyId, scopeKind: "project", slotKey: "header", scopeId: projectId };
  }

  function executionWorkspaceSelector(companyId: string, executionWorkspaceId: string) {
    return {
      companyId,
      scopeKind: "execution_workspace",
      slotKey: "header",
      scopeId: executionWorkspaceId,
    };
  }

  describe("reads and target visibility", () => {
    it("returns an empty slot state before any generation", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const svc = summarySlotService(db);
      const result = await svc.getSlot(projectSelector(companyId, projectId));
      expect(result).toEqual({ slot: null, document: null, generatingIssue: null });
    });

    it("rejects targets that do not exist in the company", async () => {
      const companyId = await seedCompany();
      const svc = summarySlotService(db);
      await expect(svc.getSlot(projectSelector(companyId, randomUUID()))).rejects.toMatchObject({
        status: 404,
      });
    });

    it("rejects a project owned by another company (company scoping)", async () => {
      const companyId = await seedCompany();
      const otherCompanyId = await seedCompany();
      const foreignProjectId = await seedProject(otherCompanyId);
      const svc = summarySlotService(db);
      await expect(svc.getSlot(projectSelector(companyId, foreignProjectId))).rejects.toMatchObject({
        status: 404,
      });
    });

    it("rejects an execution workspace owned by another company", async () => {
      const companyId = await seedCompany();
      const otherCompanyId = await seedCompany();
      const otherProjectId = await seedProject(otherCompanyId);
      const foreignExecutionWorkspaceId = await seedExecutionWorkspace(otherCompanyId, otherProjectId);
      const svc = summarySlotService(db);

      await expect(
        svc.getSlot(executionWorkspaceSelector(companyId, foreignExecutionWorkspaceId)),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("rejects a workspaces_overview selector that carries a scopeId", async () => {
      const companyId = await seedCompany();
      const svc = summarySlotService(db);
      await expect(
        svc.getSlot({ companyId, scopeKind: "workspaces_overview", slotKey: "header", scopeId: randomUUID() }),
      ).rejects.toMatchObject({ status: 422 });
    });
  });

  describe("generate", () => {
    it("fails when the Summarizer built-in is not configured", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const svc = summarySlotService(db);
      await expect(
        svc.generate(projectSelector(companyId, projectId), { userId: "board-user" }),
      ).rejects.toMatchObject({ status: 422, details: { code: "summarizer_not_configured" } });
    });

    it("requests Chinese output on main_ld while retaining scope, protocol and source text", async () => {
      vi.stubEnv("PAPERCLIP_UPDATE_CHANNEL", "main_ld");
      try {
        const companyId = await seedCompany();
        const projectId = await seedProject(companyId);
        await seedSummarizer(companyId);
        const svc = summarySlotService(db);
        const created = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });
        const [task] = await db.select().from(issues).where(eq(issues.id, created.generatingIssue.id));
        expect(task!.title).toMatch(/^生成项目摘要（.* UTC）$/);
        expect(task!.description).toContain("简体中文");
        expect(task!.description).toContain("STATUS:");
        expect(task!.description).toContain("<<<SUMMARY-DRAFT>>>");
        expect(task!.description).toContain("<<<END-SUMMARY-DRAFT>>>");
        expect(task!.description).toContain(`GET /api/companies/${companyId}/summary-slots/project/header?scopeId=${projectId}`);
        expect(task!.description).toContain(`"generationIssueId": "${created.generatingIssue.id}"`);
        expect(task!.description).toContain("PUT /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}");
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("creates a summarizer task, links it, and marks the slot generating", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const otherProjectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      await db.insert(issues).values([
        {
          companyId,
          projectId,
          identifier: `${issuePrefix(companyId)}-101`,
          issueNumber: 101,
          title: "Waiting on board approval",
          status: "blocked",
          priority: "high",
        },
        {
          companyId,
          projectId,
          identifier: `${issuePrefix(companyId)}-102`,
          issueNumber: 102,
          title: "Implement summary cards",
          status: "in_progress",
          priority: "medium",
        },
        {
          companyId,
          projectId,
          identifier: `${issuePrefix(companyId)}-103`,
          issueNumber: 103,
          title: "Ship the previous summary",
          status: "done",
          priority: "low",
        },
        {
          companyId,
          projectId: otherProjectId,
          identifier: `${issuePrefix(companyId)}-104`,
          issueNumber: 104,
          title: "Other project issue",
          status: "blocked",
          priority: "critical",
        },
      ]);

      const result = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });

      expect(result.alreadyGenerating).toBe(false);
      expect(result.slot.status).toBe("generating");
      expect(result.slot.generatingIssueId).toBe(result.generatingIssue.id);

      const issueRow = await db
        .select()
        .from(issues)
        .where(eq(issues.id, result.generatingIssue.id))
        .then((rows) => rows[0]!);
      expect(issueRow.assigneeAgentId).toBe(summarizerAgentId);
      expect(issueRow.companyId).toBe(companyId);
      expect(issueRow.title).toMatch(/^Summarize project on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
      expect(issueRow.hiddenAt).toBeInstanceOf(Date);
      expect(issueRow.description).toContain(
        '"generationIssueId": "' + result.generatingIssue.id + '"',
      );
      expect(issueRow.description).toContain("Call `/summarize-status`");
      expect(issueRow.description).not.toContain("Follow the Summarizer skill");
      expect(issueRow.description).toContain(
        `GET /api/companies/${companyId}/summary-slots/project/header?scopeId=${projectId}`,
      );
      expect(issueRow.description).not.toContain(
        "do not call the revisions or issues-list endpoints",
      );
      expect(issueRow.description).toContain(
        `PUT /api/companies/${companyId}/summary-slots/project/header`,
      );
      expect(issueRow.description).toContain(
        "opens with the 1–3 specific, concrete, actionable items",
      );
      expect(issueRow.description).toContain("unblock this work");
      expect(issueRow.description).toContain(
        "read whatever issues you need to understand the state",
      );
      expect(issueRow.description).toContain(
        "a reader who has not memorized issue ids or threads",
      );
      expect(issueRow.description).toContain(
        "a trailing list of issue links or any link dump",
      );
      expect(issueRow.description).toContain("Not a task list");
      expect(issueRow.description).toContain(
        "first plain-text `STATUS:` line immediately",
      );
      expect(issueRow.description).toContain("sentinel-wrapped summary draft");
      expect(issueRow.description).toContain("## Prebuilt scope snapshot");
      expect(issueRow.description).toContain("### Blocked");
      expect(issueRow.description).toContain("Waiting on board approval");
      expect(issueRow.description).toContain("### In progress");
      expect(issueRow.description).toContain("Implement summary cards");
      expect(issueRow.description).toContain("### Recently done");
      expect(issueRow.description).toContain("Ship the previous summary");
      expect(issueRow.description).toContain(`/${issuePrefix(companyId)}/issues/`);
      expect(issueRow.description).not.toContain("/PAP/issues/");
      expect(issueRow.description).not.toContain("Other project issue");
      const payloads = [...issueRow.description!.matchAll(/```json\n([\s\S]*?)\n```/g)]
        .map((match) => JSON.parse(match[1]!));
      expect(payloads[0]).toMatchObject({ generationIssueId: result.generatingIssue.id, scopeId: projectId });
      expect(payloads).toContainEqual({
        operationId: "GET /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
        pathParams: { companyId, scopeKind: "project", slotKey: "header" },
        query: { scopeId: projectId },
      });
      expect(payloads).toContainEqual({
        operationId: "PUT /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
        pathParams: { companyId, scopeKind: "project", slotKey: "header" },
        body: { scopeId: projectId, generationIssueId: result.generatingIssue.id, markdown: "<summary-markdown>", baseRevisionId: null, model: "<model-used>" },
      });
      expect(issueRow.description).toContain("even if an older custom skill shows HTTP examples");
    });

    it("omits the managed read scopeId for workspaces overview and keeps its write scoped", async () => {
      const companyId = await seedCompany();
      await seedSummarizer(companyId);
      const generated = await summarySlotService(db).generate(
        { companyId, scopeKind: "workspaces_overview", slotKey: "header" },
        { userId: "board-user" },
      );
      const [issue] = await db.select().from(issues).where(eq(issues.id, generated.generatingIssue.id));
      const payloads = [...issue!.description!.matchAll(/```json\n([\s\S]*?)\n```/g)]
        .map((match) => JSON.parse(match[1]!));
      expect(payloads.find((payload) => payload.operationId?.startsWith("GET "))).toEqual({
        operationId: "GET /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
        pathParams: { companyId, scopeKind: "workspaces_overview", slotKey: "header" },
        query: {},
      });
      expect(payloads.find((payload) => payload.operationId?.startsWith("PUT "))).toMatchObject({
        operationId: "PUT /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
        pathParams: { companyId, scopeKind: "workspaces_overview", slotKey: "header" },
        body: { scopeId: null, generationIssueId: generated.generatingIssue.id },
      });
    });

    it("keeps summaries and snapshots isolated between execution workspaces", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const projectWorkspaceId = await seedProjectWorkspace(companyId, projectId);
      const firstExecutionWorkspaceId = await seedExecutionWorkspace(companyId, projectId, projectWorkspaceId);
      const secondExecutionWorkspaceId = await seedExecutionWorkspace(companyId, projectId, projectWorkspaceId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      await db.insert(issues).values([
        {
          companyId,
          projectId,
          projectWorkspaceId,
          executionWorkspaceId: firstExecutionWorkspaceId,
          identifier: `${issuePrefix(companyId)}-201`,
          issueNumber: 201,
          title: "First workspace task",
          status: "in_progress",
          priority: "medium",
        },
        {
          companyId,
          projectId,
          projectWorkspaceId,
          executionWorkspaceId: secondExecutionWorkspaceId,
          identifier: `${issuePrefix(companyId)}-202`,
          issueNumber: 202,
          title: "Second workspace task",
          status: "blocked",
          priority: "high",
        },
      ]);

      const firstSelector = executionWorkspaceSelector(companyId, firstExecutionWorkspaceId);
      const secondSelector = executionWorkspaceSelector(companyId, secondExecutionWorkspaceId);
      const generated = await svc.generate(firstSelector, { userId: "board-user" });

      expect(generated.slot).toMatchObject({
        scopeKind: "execution_workspace",
        scopeId: firstExecutionWorkspaceId,
        status: "generating",
      });
      const generationIssue = await db
        .select()
        .from(issues)
        .where(eq(issues.id, generated.generatingIssue.id))
        .then((rows) => rows[0]!);
      expect(generationIssue.description).toContain("First workspace task");
      expect(generationIssue.description).not.toContain("Second workspace task");
      expect(generationIssue.description).toContain('"scopeKind": "execution_workspace"');
      expect(generationIssue.description).toContain(`"scopeId": "${firstExecutionWorkspaceId}"`);
      await expect(svc.getSlot(secondSelector)).resolves.toEqual({
        slot: null,
        document: null,
        generatingIssue: null,
      });
    });

    it("dedupes concurrent generate clicks without creating an orphan task", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      const [first, second] = await Promise.all([
        svc.generate(projectSelector(companyId, projectId), { userId: "board-user" }),
        svc.generate(projectSelector(companyId, projectId), { userId: "board-user" }),
      ]);

      expect(second.generatingIssue.id).toBe(first.generatingIssue.id);
      expect([first.alreadyGenerating, second.alreadyGenerating].sort()).toEqual([false, true]);

      const issueRows = await db.select().from(issues).where(eq(issues.companyId, companyId));
      expect(issueRows).toHaveLength(1);
    });

    it("creates a fresh task once the previous generation task is terminal", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      const first = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });
      await issueService(db).update(first.generatingIssue.id, { status: "done" });

      const failed = await svc.getSlot(projectSelector(companyId, projectId));
      expect(failed.slot).toMatchObject({
        status: "failed",
        generatingIssueId: first.generatingIssue.id,
        failureReason: expect.stringContaining("finished without writing a summary"),
      });

      const second = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });
      expect(second.alreadyGenerating).toBe(false);
      expect(second.generatingIssue.id).not.toBe(first.generatingIssue.id);
      expect(second.slot).toMatchObject({
        status: "generating",
        failureReason: null,
        generatingIssueId: second.generatingIssue.id,
      });

      const issueRows = await db.select().from(issues).where(eq(issues.companyId, companyId));
      expect(issueRows).toHaveLength(2);
    });

    it("marks the slot failed when its generation task is cancelled without a write", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      const generated = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });
      await issueService(db).update(generated.generatingIssue.id, { status: "cancelled" });

      const result = await svc.getSlot(projectSelector(companyId, projectId));
      expect(result.slot).toMatchObject({
        status: "failed",
        generatingIssueId: generated.generatingIssue.id,
        failureReason: expect.stringContaining("was cancelled before writing a summary"),
      });
    });

    it("stops a blocked generation and permits an explicit retry", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });

      await issueService(db).update(generated.generatingIssue.id, { status: "blocked" });

      const stored = await db.select().from(summarySlots).where(eq(summarySlots.id, generated.slot.id));
      expect(stored[0]).toMatchObject({ status: "failed", failureReason: expect.stringContaining("is blocked") });
      const retry = await svc.generate(selector, { userId: "board-user" });
      expect(retry.alreadyGenerating).toBe(false);
      expect(retry.generatingIssue.id).not.toBe(generated.generatingIssue.id);
    });

    it.each(["blocked", "done", "cancelled"])("projects an old %s generation as failed without mutating it on read", async (status) => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });
      await db.update(issues).set({ status }).where(eq(issues.id, generated.generatingIssue.id));

      expect((await svc.getSlot(selector)).slot).toMatchObject({ status: "failed", failureReason: expect.any(String) });
      expect((await svc.listRevisions(selector)).slot?.status).toBe("failed");
      const stored = await db.select().from(summarySlots).where(eq(summarySlots.id, generated.slot.id));
      expect(stored[0]?.status).toBe("generating");
    });

    it.each(["failed", "timed_out", "cancelled", "interrupted"])("stops the spinner after a %s run and retries with a new generation", async (status) => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });
      await db.insert(heartbeatRuns).values({
        companyId, agentId, status,
        contextSnapshot: { issueId: generated.generatingIssue.id },
        errorCode: "provider_connection_failed",
      });

      const failed = await svc.getSlot(selector);
      expect(failed.slot).toMatchObject({ status: "failed", failureReason: expect.stringContaining("provider_connection_failed") });
      expect(failed.document).toBeNull();
      const retry = await svc.generate(selector, { userId: "board-user" });
      expect(retry.alreadyGenerating).toBe(false);
      expect(retry.generatingIssue.id).not.toBe(generated.generatingIssue.id);
    });

    it.each(["current", "legacy"])("explains a %s Runner launch refusal after the generation task is blocked", async (format) => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, {});
      const action = "Codex did not start because its launch arguments exceeded the Runner limits. Update the Paperclip Runner integration, then retry the task.";
      const envelope = { commandId: "private-command-id", commandType: "run.prepare", status: "failed",
        result: { code: "command_execution_failed", message: "Codex arguments exceed the bounded launch contract" } };
      await db.insert(heartbeatRuns).values({
        companyId, agentId, issueId: generated.generatingIssue.id, status: "failed",
        errorCode: format === "legacy" ? "native_session_interrupted" : "configuration_incomplete",
        error: format === "legacy" ? `PRP command run.prepare failed: ${JSON.stringify(envelope)}` : action,
      });
      await issueService(db).update(generated.generatingIssue.id, { status: "blocked" });
      expect((await svc.getSlot(selector)).slot).toMatchObject({ status: "failed", failureReason: action });
    });

    it("explains a Codex sandbox startup failure and keeps retry available", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const { generatingIssue } = await svc.generate(selector, {});
      const action = "Codex could not start its sandbox helper. Verify the managed Codex installation and the Paperclip Runner's Debian 12 helper, then retry the task.";
      await db.insert(heartbeatRuns).values({ companyId, agentId, issueId: generatingIssue.id, status: "failed",
        errorCode: "configuration_incomplete", error: action });
      await issueService(db).update(generatingIssue.id, { status: "blocked" });
      expect((await svc.getSlot(selector)).slot).toMatchObject({ status: "failed", failureReason: action });
      expect((await svc.generate(selector, {})).alreadyGenerating).toBe(false);
    });

    it("fails a completed checkout with no persisted revision and allows exactly one retry", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });
      const runId = await seedRun(companyId, agentId);
      await db.update(issues).set({ executionRunId: runId, status: "in_progress" }).where(eq(issues.id, generated.generatingIssue.id));
      await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, runId));

      expect(await svc.getSlot(selector)).toMatchObject({ slot: { status: "failed", failureReason: expect.stringContaining("without saving") }, document: null });
      const retries = await Promise.all([svc.generate(selector, {}), svc.generate(selector, {})]);
      expect(retries[0]!.generatingIssue.id).not.toBe(generated.generatingIssue.id);
      expect(new Set(retries.map(r => r.generatingIssue.id)).size).toBe(1);
      expect(retries.filter(r => !r.alreadyGenerating)).toHaveLength(1);
      const [retry] = await db.select().from(issues).where(eq(issues.id, retries[0]!.generatingIssue.id));
      expect(retry!.description).toContain(`[${generated.generatingIssue.identifier}](/issues/${generated.generatingIssue.id})`);
    });

    it("reports a refused wake before a run exists and keeps a pending replacement active", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, {});
      const payload = { issueId: generated.generatingIssue.id };
      await db.insert(agentWakeupRequests).values({
        companyId, agentId, source: "assignment", status: "skipped", reason: "heartbeat.wakeOnDemand.disabled", payload,
      });
      expect((await svc.getSlot(selector)).slot).toMatchObject({ status: "failed", failureReason: expect.stringContaining("on-demand wakeups disabled") });
      await db.insert(agentWakeupRequests).values({ companyId, agentId, source: "assignment", status: "queued", payload });
      expect((await svc.getSlot(selector)).slot?.status).toBe("generating");
    });

    it.each(["queued", "running", "scheduled_retry"])("keeps a %s retry active after an earlier failed run", async (status) => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });
      await db.insert(heartbeatRuns).values([
        { companyId, agentId, issueId: generated.generatingIssue.id, status: "failed", createdAt: new Date(1_000) },
        { companyId, agentId, issueId: generated.generatingIssue.id, status, createdAt: new Date(2_000) },
      ]);

      expect((await svc.getSlot(selector)).slot?.status).toBe("generating");
      expect((await svc.generate(selector, { userId: "board-user" })).alreadyGenerating).toBe(true);
    });

    it("keeps a queued wake active after failure and isolates unrelated project runs", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const otherProjectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);
      const selector = projectSelector(companyId, projectId);
      const generated = await svc.generate(selector, { userId: "board-user" });
      const other = await svc.generate(projectSelector(companyId, otherProjectId), { userId: "board-user" });
      await db.insert(heartbeatRuns).values([
        { companyId, agentId, issueId: generated.generatingIssue.id, status: "failed" },
        { companyId, agentId, issueId: other.generatingIssue.id, status: "running" },
      ]);
      const foreignCompanyId = await seedCompany();
      const foreignAgentId = await seedSummarizer(foreignCompanyId);
      await db.insert(heartbeatRuns).values({
        companyId: foreignCompanyId, agentId: foreignAgentId, status: "running",
        contextSnapshot: { issueId: generated.generatingIssue.id },
      });

      expect((await svc.getSlot(selector)).slot?.status).toBe("failed");
      await db.insert(agentWakeupRequests).values({
        companyId, agentId, source: "assignment", status: "queued",
        payload: { issueId: generated.generatingIssue.id },
      });
      expect((await svc.getSlot(selector)).slot?.status).toBe("generating");
      expect((await svc.generate(selector, { userId: "board-user" })).alreadyGenerating).toBe(true);
    });
  });

  describe("summarizer writes", () => {
    async function startGeneration(companyId: string, projectId: string, summarizerAgentId: string) {
      const svc = summarySlotService(db);
      const generated = await svc.generate(projectSelector(companyId, projectId), { userId: "board-user" });
      const runId = await seedRun(companyId, summarizerAgentId);
      // Simulate the summarizer run checking out its linked generation task.
      await db.update(issues).set({ checkoutRunId: runId }).where(eq(issues.id, generated.generatingIssue.id));
      return { svc, generationIssueId: generated.generatingIssue.id, runId };
    }

    it("writes a board-readable revision, preserves the previous revision, and clears the generating state", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, summarizerAgentId);

      const initial = await svc.write(
        {
          ...projectSelector(companyId, projectId),
          markdown:
            "Quiet scope — nothing is in flight and nothing is waiting on you. First summary for this scope.\n\n**Next:** nothing needs a decision from you right now; the next thing worth watching is the first issue landing here.",
          model: "cheap-model",
          generationIssueId,
        },
        { agentId: summarizerAgentId, runId },
      );

      const nextGeneration = await svc.generate(projectSelector(companyId, projectId), {
        userId: "board-user",
      });
      const nextRunId = await seedRun(companyId, summarizerAgentId);
      await db
        .update(issues)
        .set({ checkoutRunId: nextRunId })
        .where(eq(issues.id, nextGeneration.generatingIssue.id));
      const written = await svc.write(
        {
          ...projectSelector(companyId, projectId),
          markdown:
            "**Decide:**\n- The change is done and the review is sitting with you — [T-123](/T/issues/T-123). **I suggest:** approve it, the tests are green.\n\nNothing else moved since last time.",
          baseRevisionId: initial.revision.id,
          generationIssueId: nextGeneration.generatingIssue.id,
          model: "cheap-model",
        },
        { agentId: summarizerAgentId, runId: nextRunId },
      );

      expect(written.revision.revisionNumber).toBe(2);
      expect(written.document.body).toMatch(/^\*\*Decide:\*\*[\s\S]*\*\*I suggest:\*\*/m);
      expect(written.document.body).not.toMatch(/^Issues: /m);
      expect(written.slot.status).toBe("idle");
      expect(written.slot.generatingIssueId).toBeNull();
      expect(written.slot.documentId).toBe(written.document.id);
      expect(written.slot.lastGeneratedByAgentId).toBe(summarizerAgentId);
      expect(written.slot.lastModel).toBe("cheap-model");

      const revisions = await svc.listRevisions(projectSelector(companyId, projectId));
      expect(revisions.revisions).toHaveLength(2);
      expect(revisions.revisions[0]!.id).toBe(written.revision.id);
      expect(revisions.revisions[1]!.id).toBe(initial.revision.id);
      expect(revisions.revisions[1]!.body).toContain("First summary for this scope.");
    });

    it("returns only the 20 most recent summary revisions", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, summarizerAgentId);
      const written = await svc.write(
        { ...projectSelector(companyId, projectId), markdown: "# Summary v1", generationIssueId },
        { agentId: summarizerAgentId, runId },
      );

      await db.insert(documentRevisions).values(
        Array.from({ length: 24 }, (_, index) => ({
          companyId,
          documentId: written.document.id,
          revisionNumber: index + 2,
          body: `# Summary v${index + 2}`,
        })),
      );

      const revisions = await svc.listRevisions(projectSelector(companyId, projectId));
      expect(revisions.revisions).toHaveLength(20);
      expect(revisions.revisions[0]!.revisionNumber).toBe(25);
      expect(revisions.revisions.at(-1)!.revisionNumber).toBe(6);
    });

    it("preserves the last successful document when the next generation fails", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, summarizerAgentId);
      const selector = projectSelector(companyId, projectId);
      const written = await svc.write(
        { ...selector, markdown: "# Existing summary", generationIssueId },
        { agentId: summarizerAgentId, runId },
      );
      const next = await svc.generate(selector, { userId: "board-user" });
      await db.insert(heartbeatRuns).values({
        companyId, agentId: summarizerAgentId, issueId: next.generatingIssue.id, status: "failed",
      });

      const result = await svc.getSlot(selector);
      expect(result.slot?.status).toBe("failed");
      expect(result.document).toMatchObject({ id: written.document.id, body: "# Existing summary" });
      const history = await svc.listRevisions(selector);
      expect(history.revisions.map((revision) => revision.id)).toEqual([written.revision.id]);
    });

    it("appends further revisions and enforces optimistic baseRevisionId", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, summarizerAgentId);

      const first = await svc.write(
        { ...projectSelector(companyId, projectId), markdown: "# Summary v1", generationIssueId },
        { agentId: summarizerAgentId, runId },
      );

      // A stale baseRevisionId must be rejected.
      const second = await summarySlotService(db).generate(projectSelector(companyId, projectId), {
        userId: "board-user",
      });
      const runId2 = await seedRun(companyId, summarizerAgentId);
      await db.update(issues).set({ checkoutRunId: runId2 }).where(eq(issues.id, second.generatingIssue.id));

      for (const baseRevisionId of [null, undefined, randomUUID()]) {
        await expect(svc.write(
          {
            ...projectSelector(companyId, projectId),
            markdown: "# Summary v2",
            baseRevisionId,
            generationIssueId: second.generatingIssue.id,
          },
          { agentId: summarizerAgentId, runId: runId2 },
        )).rejects.toMatchObject({ status: 409 });
      }
      expect((await svc.getSlot(projectSelector(companyId, projectId))).document?.latestRevisionId).toBe(first.revision.id);

      const ok = await svc.write(
        {
          ...projectSelector(companyId, projectId),
          markdown: "# Summary v2",
          baseRevisionId: first.revision.id,
          generationIssueId: second.generatingIssue.id,
        },
        { agentId: summarizerAgentId, runId: runId2 },
      );
      expect(ok.revision.revisionNumber).toBe(2);
    });

    it("reuses a failed slot's reopened task only after a new wake or run and lets that run write", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const selector = projectSelector(companyId, projectId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, agentId);
      await db.update(heartbeatRuns).set({ createdAt: new Date(0), issueId: generationIssueId }).where(eq(heartbeatRuns.id, runId));
      await issueService(db).update(generationIssueId, { status: "blocked" });
      await issueService(db).update(generationIssueId, { status: "todo" });
      expect((await svc.getSlot(selector)).slot?.status).toBe("failed");

      const [wake] = await db.insert(agentWakeupRequests).values({
        companyId, agentId, source: "assignment", status: "queued", payload: { issueId: generationIssueId },
      }).returning();
      const resumed = await svc.generate(selector, {});
      expect(resumed).toMatchObject({ slot: { status: "generating", failureReason: null }, alreadyGenerating: true, generatingIssue: { id: generationIssueId } });
      const newRunId = await seedRun(companyId, agentId);
      await db.update(heartbeatRuns).set({ issueId: generationIssueId }).where(eq(heartbeatRuns.id, newRunId));
      await db.update(agentWakeupRequests).set({ status: "claimed", runId: newRunId }).where(eq(agentWakeupRequests.id, wake!.id));
      await db.update(issues).set({ checkoutRunId: newRunId, status: "in_progress" }).where(eq(issues.id, generationIssueId));
      const [clickA, clickB] = await Promise.all([svc.generate(selector, {}), svc.generate(selector, {})]);
      expect([clickA, clickB].every(r => r.alreadyGenerating && r.generatingIssue.id === generationIssueId)).toBe(true);
      const result = await svc.write({ ...selector, markdown: "Recovered on the original task.", generationIssueId }, { agentId, runId: newRunId });
      expect(result).toMatchObject({ slot: { status: "idle" }, revision: { createdByRunId: newRunId, revisionNumber: 1 } });
    });

    it("waits for an overlapping task update and rejects the stopped callback before touching the old revision", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const selector = projectSelector(companyId, projectId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, agentId);
      const valid = await svc.write({ ...selector, markdown: "Last valid summary", generationIssueId }, { agentId, runId });
      const next = await startGeneration(companyId, projectId, agentId);
      let attempted: Promise<unknown> | undefined;
      await db.transaction(async tx => {
        await tx.update(issues).set({ status: "blocked" }).where(eq(issues.id, next.generationIssueId));
        const [blocker] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        attempted = svc.write({ ...selector, markdown: "Late callback", generationIssueId: next.generationIssueId, baseRevisionId: valid.revision.id },
          { agentId, runId: next.runId }).then(written => written, error => error);
        // Wait for the writer's issue lock to be observed rather than relying on a timer race.
        await vi.waitFor(async () => {
          const waiting = await db.execute(sql`select 1 from pg_stat_activity where datname = current_database()
            and ${blocker!.pid}::integer = any(pg_blocking_pids(pid))`);
          expect(waiting.length).toBeGreaterThan(0);
        }, { timeout: 5_000 });
      });
      await expect(attempted).resolves.toMatchObject({ status: 409 });
      expect((await svc.getSlot(selector)).document?.latestRevisionId).toBe(valid.revision.id);
      expect((await svc.listRevisions(selector)).revisions).toHaveLength(1);
    });

    it("acknowledges concurrent identical writes and a lost receipt after checkout release with one revision", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const agentId = await seedSummarizer(companyId);
      const { svc, runId, generationIssueId } = await startGeneration(companyId, projectId, agentId);
      const selector = projectSelector(companyId, projectId);
      const input = { ...selector, markdown: "The release is ready for review.", generationIssueId, model: "fixture" };
      const actor = { agentId, runId };
      const [first, second] = await Promise.all([svc.write(input, actor), svc.write(input, actor)]);
      expect(second.revision.id).toBe(first.revision.id);
      await db.update(issues).set({ status: "done", checkoutRunId: null, executionRunId: null }).where(eq(issues.id, generationIssueId));
      await db.update(heartbeatRuns).set({ issueId: generationIssueId, status: "succeeded" }).where(eq(heartbeatRuns.id, runId));
      expect((await svc.write(input, actor)).revision.id).toBe(first.revision.id);
      await expect(svc.write({ ...input, markdown: "Changed after completion" }, actor)).rejects.toMatchObject({ status: 409 });
      expect((await svc.listRevisions(selector)).revisions).toHaveLength(1);
    });

    it("rejects writes from a non-Summarizer agent", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const plainAgentId = await seedPlainAgent(companyId);
      const { svc, runId } = await startGeneration(companyId, projectId, summarizerAgentId);

      await expect(
        svc.write(
          { ...projectSelector(companyId, projectId), markdown: "# Sneaky" },
          { agentId: plainAgentId, runId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects Summarizer writes that do not run from the linked generation task", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { generationIssueId } = await startGeneration(companyId, projectId, summarizerAgentId);
      const svc = summarySlotService(db);

      await expect(
        svc.write(
          { ...projectSelector(companyId, projectId), markdown: "# Wrong run", generationIssueId },
          { agentId: summarizerAgentId, runId: randomUUID() },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects using one generation task to write a different slot", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const otherProjectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const { svc, generationIssueId, runId } = await startGeneration(companyId, projectId, summarizerAgentId);

      await expect(
        svc.write(
          { ...projectSelector(companyId, otherProjectId), markdown: "# Wrong slot", generationIssueId },
          { agentId: summarizerAgentId, runId },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects writes when there is no active generation", async () => {
      const companyId = await seedCompany();
      const projectId = await seedProject(companyId);
      const summarizerAgentId = await seedSummarizer(companyId);
      const svc = summarySlotService(db);

      await expect(
        svc.write(
          { ...projectSelector(companyId, projectId), markdown: "# No generation" },
          { agentId: summarizerAgentId, runId: randomUUID() },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});
