// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BuiltInAgentState } from "@/api/builtInAgents";
import type {
  GetSummarySlotResponse,
  ListSummarySlotRevisionsResponse,
  SummarySlot,
  SummarySlotDocument,
  SummarySlotIssueRef,
  SummarySlotRevision,
} from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SummarySlotCard } from "./SummarySlotCard";
import { i18n } from "@/i18n";
import { formatDateTime } from "@/lib/utils";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!HTMLElement.prototype.hasPointerCapture) {
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", {
    configurable: true,
    value: () => false,
  });
}

const mockInstanceSettingsApi = vi.hoisted(() => ({ getExperimental: vi.fn() }));
const mockSummarySlotsApi = vi.hoisted(() => ({
  get: vi.fn(),
  revisions: vi.fn(),
  generate: vi.fn(),
}));
const mockBuiltInAgentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const mockAgentsApi = vi.hoisted(() => ({ resume: vi.fn(), get: vi.fn() }));
const mockDraft = vi.hoisted(() => vi.fn(() => ({ statusLine: null, draft: null, draftClosed: false })));
vi.mock("@/components/useSummaryDraftStream", () => ({ useSummaryDraftStream: mockDraft }));

vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: mockInstanceSettingsApi }));
vi.mock("@/api/summarySlots", () => ({ summarySlotsApi: mockSummarySlotsApi }));
vi.mock("@/api/builtInAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/builtInAgents")>()),
  builtInAgentsApi: mockBuiltInAgentsApi,
}));
vi.mock("@/api/agents", () => ({ agentsApi: mockAgentsApi }));
vi.mock("@/lib/router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div data-testid="markdown-body">{children}</div>,
}));
vi.mock("@/components/ConfigureBuiltInAgentModal", () => ({
  ConfigureBuiltInAgentModal: ({
    open,
    onConfigured,
  }: {
    open: boolean;
    onConfigured?: () => void;
  }) => (open ? (
    <div data-testid="configure-modal">
      <button type="button" onClick={onConfigured}>Finish setup</button>
    </div>
  ) : null),
}));

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

async function flushQueries() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
  flushSync(() => {});
}

async function openRevisionSelect(container: HTMLElement) {
  const trigger = container.querySelector<HTMLElement>('button[aria-label="Select summary revision"]');
  expect(trigger).not.toBeNull();

  await act(async () => {
    trigger!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    trigger!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flushQueries();

  return trigger!;
}

async function chooseRevisionOption(labelPart: string) {
  const option = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (element) => element.textContent?.includes(labelPart),
  );
  expect(option).toBeTruthy();

  await act(async () => {
    option!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
    option!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flushQueries();
}

function readySummarizer(): BuiltInAgentState {
  return {
    definition: {
      key: "summarizer",
      displayName: "Summarizer",
      featureKeys: ["summarizer"],
      shortPurpose: "Writes summaries",
      defaultInstructions: "Summarize",
      defaultRole: "Summarizer",
    },
    status: "ready",
    agentId: "agent-summarizer",
    agent: null,
    pauseReason: null,
    resources: [],
  };
}

function needsSetupSummarizer(): BuiltInAgentState {
  return {
    ...readySummarizer(),
    status: "needs_setup",
    agentId: "agent-summarizer",
  };
}

function pausedSummarizer(): BuiltInAgentState {
  return {
    ...readySummarizer(),
    status: "paused",
    agent: { id: "agent-summarizer" } as BuiltInAgentState["agent"],
  };
}

function slot(overrides: Partial<SummarySlot> = {}): SummarySlot {
  return {
    id: "slot-1",
    companyId: "company-1",
    scopeKind: "project",
    scopeId: "project-1",
    slotKey: "header",
    documentId: null,
    status: "idle",
    failureReason: null,
    generatingIssueId: null,
    lastGeneratedAt: null,
    lastGeneratedByAgentId: null,
    lastModel: null,
    createdAt: "2026-07-14T00:00:00.000Z",
    updatedAt: "2026-07-14T00:00:00.000Z",
    ...overrides,
  };
}

function summaryDocument(overrides: Partial<SummarySlotDocument> = {}): SummarySlotDocument {
  return {
    id: "doc-1",
    companyId: "company-1",
    title: "Project summary",
    format: "markdown",
    body: "## Needs you\nLatest body",
    latestRevisionId: "rev-2",
    latestRevisionNumber: 2,
    createdByAgentId: null,
    createdByUserId: null,
    updatedByAgentId: "agent-summarizer",
    updatedByUserId: null,
    createdAt: "2026-07-13T00:00:00.000Z",
    updatedAt: "2026-07-14T00:00:00.000Z",
    ...overrides,
  };
}

function issue(overrides: Partial<SummarySlotIssueRef> = {}): SummarySlotIssueRef {
  return {
    id: "issue-1",
    identifier: "PAP-14000",
    title: "Summarize project",
    status: "todo",
    ...overrides,
  };
}

function revision(overrides: Partial<SummarySlotRevision> = {}): SummarySlotRevision {
  return {
    id: "rev-1",
    companyId: "company-1",
    documentId: "doc-1",
    revisionNumber: 1,
    title: "Project summary",
    format: "markdown",
    body: "## Old\nOld body",
    changeSummary: null,
    createdByAgentId: "agent-summarizer",
    createdByUserId: null,
    createdByRunId: null,
    createdAt: "2026-07-13T00:00:00.000Z",
    ...overrides,
  };
}

function renderCard(container: HTMLDivElement) {
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  flushSync(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <SummarySlotCard
          companyId="company-1"
          scopeKind="project"
          scopeId="project-1"
          title="Project summary"
          description="Project status at a glance."
        />
      </QueryClientProvider>,
    );
  });
  return root;
}

describe("SummarySlotCard", () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  beforeEach(() => {
    mockAgentsApi.get.mockImplementation(async (id: string) => ({ id, name: id === "agent-summarizer" ? "Summarizer" : "Earlier writer" }));
    container = document.createElement("div");
    document.body.appendChild(container);
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableSummaries: true,
      enableBuiltInAgents: true,
    });
    mockBuiltInAgentsApi.list.mockResolvedValue([readySummarizer()]);
    mockSummarySlotsApi.get.mockResolvedValue({ slot: null, document: null, generatingIssue: null } satisfies GetSummarySlotResponse);
    mockSummarySlotsApi.revisions.mockResolvedValue({ slot: null, revisions: [] } satisfies ListSummarySlotRevisionsResponse);
    mockSummarySlotsApi.generate.mockResolvedValue({
      slot: slot({ status: "generating", generatingIssueId: "issue-1" }),
      generatingIssue: issue(),
      alreadyGenerating: false,
    });
  });

  afterEach(async () => {
    await act(() => root?.unmount());
    root = null;
    container.remove();
    vi.clearAllMocks();
  });

  it("renders nothing and does not fetch slots when the summaries flag is off", async () => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableSummaries: false,
      enableBuiltInAgents: true,
    });

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toBe("");
    expect(mockSummarySlotsApi.get).not.toHaveBeenCalled();
    expect(mockBuiltInAgentsApi.list).not.toHaveBeenCalled();
  });

  it("does not query built-in agents when their feature flag is off", async () => {
    mockInstanceSettingsApi.getExperimental.mockResolvedValue({
      enableSummaries: true,
      enableBuiltInAgents: false,
    });

    root = renderCard(container);
    await flushQueries();

    expect(mockBuiltInAgentsApi.list).not.toHaveBeenCalled();
  });

  it("shows setup CTA when the Summarizer built-in agent needs setup", async () => {
    mockBuiltInAgentsApi.list.mockResolvedValue([needsSetupSummarizer()]);

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("Set up the Summarizer");
    const setupButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Set up Summarizer",
    );
    expect(setupButton).not.toBeNull();

    await act(async () => {
      setupButton?.click();
    });
    await flushQueries();

    expect(container.querySelector('[data-testid="configure-modal"]')).not.toBeNull();
  });

  it("clears a stale generation failure after setup succeeds", async () => {
    mockBuiltInAgentsApi.list.mockResolvedValue([needsSetupSummarizer()]);
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      document: summaryDocument(),
      generatingIssue: null,
    } satisfies GetSummarySlotResponse);
    mockSummarySlotsApi.revisions.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      revisions: [revision({ id: "rev-2", revisionNumber: 2 })],
    });
    mockSummarySlotsApi.generate.mockRejectedValue(new Error("Summarizer built-in agent is not configured"));

    root = renderCard(container);
    await flushQueries();

    const refreshButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("Refresh"),
    );
    await act(() => refreshButton?.click());
    await flushQueries();
    expect(container.textContent).toContain("Summary request failed");

    const setupButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Set up Summarizer",
    );
    await act(() => setupButton?.click());
    await flushQueries();
    const finishSetupButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Finish setup",
    );
    await act(() => finishSetupButton?.click());

    expect(container.textContent).not.toContain("Summary request failed");
  });

  it("shows the empty state and starts generation", async () => {
    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("No summary yet");
    const generateButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("Generate summary"),
    );
    expect(generateButton).not.toBeNull();

    await act(async () => {
      generateButton?.click();
    });
    await flushQueries();

    expect(mockSummarySlotsApi.generate).toHaveBeenCalledWith({
      companyId: "company-1",
      scopeKind: "project",
      scopeId: "project-1",
      slotKey: "header",
    });
  });

  it("shows only the resume prerequisite when the Summarizer is paused", async () => {
    mockBuiltInAgentsApi.list.mockResolvedValue([pausedSummarizer()]);

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("Summarizer is paused");
    expect(container.textContent).not.toContain("No summary yet");
    expect(container.textContent).not.toContain("Generate summary");
    expect([...container.querySelectorAll("button")].filter((button) => button.textContent === "Resume agent"))
      .toHaveLength(1);
  });

  it("shows an active generating state with the linked task", async () => {
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({ status: "generating", generatingIssueId: "issue-1" }),
      document: null,
      generatingIssue: issue({ status: "in_progress" }),
    } satisfies GetSummarySlotResponse);

    root = renderCard(container);
    await flushQueries();

    expect(container.firstElementChild?.tagName).toBe("SECTION");
    expect(container.firstElementChild?.className).toContain("space-y-4");
    expect(container.querySelector('[data-slot="card"]')).toBeNull();
    expect(container.textContent).toContain("Generating summary");
    expect(container.textContent).toContain("PAP-14000: Summarize project");
    expect(container.querySelector('a[href="/issues/PAP-14000"]')).not.toBeNull();
    expect(container.querySelector('a[href="/issues/PAP-14000"]')?.closest("div")?.parentElement?.className)
      .not.toContain("border");
  });

  it.each(["failed", "idle"] as const)("settles a Generate click as %s and stops polling", async (status) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let response: GetSummarySlotResponse = { slot: null, document: null, generatingIssue: null };
      mockSummarySlotsApi.get.mockImplementation(async () => response);
      mockSummarySlotsApi.generate.mockImplementationOnce(async () => {
        response = {
          slot: slot({ status: "generating", generatingIssueId: "issue-1" }),
          document: null,
          generatingIssue: issue({ status: "in_progress" }),
        };
        return { slot: response.slot!, generatingIssue: response.generatingIssue!, alreadyGenerating: false };
      });
      root = renderCard(container);
      await flushQueries();
      const generate = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent === "Generate summary",
      );
      expect(generate).toBeDefined();
      await act(async () => { generate!.click(); });
      await flushQueries();
      expect(container.textContent).toContain("Generating summary");
      expect(mockSummarySlotsApi.generate).toHaveBeenCalledWith({
        companyId: "company-1", scopeKind: "project", scopeId: "project-1", slotKey: "header",
      });

      response = status === "failed"
        ? {
            slot: slot({ status, generatingIssueId: "issue-1", failureReason: "Summary generation is blocked. Open the task for details." }),
            document: null,
            generatingIssue: issue({ status: "blocked" }),
          }
        : {
            slot: slot({ status, documentId: "doc-1" }),
            document: summaryDocument({ body: "# Project status\nReview the completed change." }),
            generatingIssue: null,
          };
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
      await flushQueries();
      expect(container.textContent).not.toContain("Generating summary");
      expect(container.textContent).toContain(status === "failed"
        ? "Summary generation is blocked. Open the task for details."
        : "Review the completed change.");
      const settledReadCount = mockSummarySlotsApi.get.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
      await flushQueries();
      expect(mockSummarySlotsApi.get).toHaveBeenCalledTimes(settledReadCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the latest generated markdown", async () => {
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      document: summaryDocument({ body: "## Needs you\nReview the launch notes." }),
      generatingIssue: null,
    } satisfies GetSummarySlotResponse);
    mockSummarySlotsApi.revisions.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      revisions: [revision({ id: "rev-2", revisionNumber: 2, body: "## Needs you\nReview the launch notes." })],
    });

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("Latest revision");
    expect(container.textContent).toContain("Review the launch notes.");
    expect(container.querySelector('[data-testid="markdown-body"]')?.parentElement?.className).not.toContain("border");
  });

  it("reads back a failed dispatch, links its task and localizes the reason without losing its code", async () => {
    const language = i18n.language;
    try {
      await i18n.changeLanguage("zh-CN");
      let response: GetSummarySlotResponse = { slot: null, document: null, generatingIssue: null };
      mockSummarySlotsApi.get.mockImplementation(async () => response);
      mockSummarySlotsApi.generate.mockImplementationOnce(async () => {
        response = {
          slot: slot({ status: "failed", generatingIssueId: "issue-1", failureReason: "Summary generation run failed (provider_connection_failed) before writing a summary. Open the generation task for details." }),
          document: null,
          generatingIssue: issue({ status: "blocked" }),
        };
        throw new Error("Dispatch failed");
      });
      root = renderCard(container);
      await flushQueries();
      const generate = container.querySelector<HTMLButtonElement>("button");
      expect(generate).not.toBeNull();
      await act(async () => { generate!.click(); });
      await flushQueries();
      expect(container.textContent).toContain("摘要运行失败 (provider_connection_failed)");
      expect(container.querySelector('a[href="/issues/PAP-14000"]')).not.toBeNull();
      expect(mockDraft).not.toHaveBeenCalled();
    } finally {
      await i18n.changeLanguage(language);
    }
  });

  it("renders the linked legacy generation title in Chinese in both the notice and link without rewriting the document", async () => {
    const language = i18n.language;
    const title = "Summarize project on 2026-12-12 13:52 UTC";
    try {
      await i18n.changeLanguage("zh-CN");
      mockSummarySlotsApi.get.mockResolvedValue({
        slot: slot({
          status: "failed", documentId: "doc-1", generatingIssueId: "issue-1",
          failureReason: "Summary generation task PAP-14000: " + title + " is blocked before writing a summary. Open the task for details.",
        }),
        document: summaryDocument({ body: title }),
        generatingIssue: issue({ title, status: "blocked" }),
      } satisfies GetSummarySlotResponse);
      root = renderCard(container);
      await flushQueries();
      const expected = "PAP-14000: 生成项目摘要（2026-12-12 13:52 UTC）";
      const link = () => container.querySelector('a[href="/issues/PAP-14000"]')?.textContent;
      expect(link()).toBe(expected);
      expect(container.textContent).toContain("任务 " + expected + " 在写入摘要前受阻");
      expect(container.querySelector('[data-testid="markdown-body"]')?.textContent).toBe(title);
      expect(container.querySelector('a[href="/agents/agent-summarizer/overview"]')?.textContent).toBe("摘要智能体");
      await i18n.changeLanguage("en");
      await flushQueries();
      expect(link()).toBe("PAP-14000: " + title);
      expect(mockSummarySlotsApi.generate).not.toHaveBeenCalled();
    } finally {
      await i18n.changeLanguage(language);
    }
  });

  it("keeps renamed tasks and unrelated author names even if they resemble product text", async () => {
    const language = i18n.language;
    const title = "Summarize project on Monday";
    try {
      await i18n.changeLanguage("zh-CN");
      mockAgentsApi.get.mockResolvedValue({ id: "other", name: "Summarizer" });
      mockSummarySlotsApi.get.mockResolvedValue({
        slot: slot({ status: "failed", documentId: "doc-1", generatingIssueId: "issue-1" }),
        document: summaryDocument({ updatedByAgentId: "other" }),
        generatingIssue: issue({ title, status: "blocked" }),
      } satisfies GetSummarySlotResponse);
      root = renderCard(container);
      await flushQueries();
      expect(container.querySelector('a[href="/issues/PAP-14000"]')?.textContent).toBe("PAP-14000: " + title);
      expect(container.querySelector('a[href="/agents/other/overview"]')?.textContent).toBe("Summarizer");
    } finally {
      await i18n.changeLanguage(language);
    }
  });

  it("shows the Runner upgrade and retry action in Chinese on a blocked generation", async () => {
    const language = i18n.language;
    try {
      await i18n.changeLanguage("zh-CN");
      mockSummarySlotsApi.get.mockResolvedValue({
        slot: slot({ status: "failed", generatingIssueId: "issue-1",
          failureReason: "Codex did not start because its launch arguments exceeded the Runner limits. Update the Paperclip Runner integration, then retry the task." }),
        document: null,
        generatingIssue: issue({ status: "blocked" }),
      });
      root = renderCard(container);
      await flushQueries();
      expect(container.textContent).toContain("请升级包含 Runner 修复的 Paperclip 版本，再重试任务");
      expect(container.querySelector('a[href="/issues/PAP-14000"]')).not.toBeNull();
    } finally {
      await i18n.changeLanguage(language);
    }
  });

  it("updates the revision author and time when polling completes a refresh without a live event", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const older = revision({ id: "rev-1", createdByAgentId: "previous-agent" });
      const newer = revision({ id: "rev-2", revisionNumber: 2, body: "New saved summary", createdAt: "2026-07-15T03:15:00Z" });
      let settled = false;
      mockSummarySlotsApi.get.mockImplementation(async () => ({
        slot: slot({ status: settled ? "idle" : "generating", documentId: "doc-1", generatingIssueId: settled ? null : "issue-1" }),
        document: summaryDocument({ latestRevisionId: settled ? newer.id : older.id, latestRevisionNumber: settled ? 2 : 1, body: settled ? newer.body : older.body }),
        generatingIssue: settled ? null : issue({ status: "in_progress" }),
      }));
      mockSummarySlotsApi.revisions.mockImplementation(async () => ({ slot: null, revisions: settled ? [newer, older] : [older] }));
      root = renderCard(container);
      await flushQueries();
      expect(container.querySelector('a[href="/agents/previous-agent/overview"]')?.textContent).toBe("Earlier writer");
      settled = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
      await flushQueries();
      expect(container.textContent).toContain("New saved summary");
      expect(container.querySelector('a[href="/agents/agent-summarizer/overview"]')?.textContent).toBe("Summarizer");
      expect([...container.querySelectorAll("[title]")].some(el => el.getAttribute("title") === formatDateTime(newer.createdAt))).toBe(true);
      expect(container.querySelector('a[href="/agents/previous-agent/overview"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches to a historical revision from a dated dropdown", async () => {
    // Local, not UTC: the dropdown renders these dates in the machine's
    // timezone, so `2026-07-14T17:10:00.000Z` is the 15th at UTC+9 and the
    // "Jul 14" assertions below fail. Midday local keeps each revision on its
    // intended calendar day everywhere.
    const localAt = (day: number, hour: number) =>
      new Date(2026, 6, day, hour, 0, 0, 0).toISOString();
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      document: summaryDocument({
        body: "## Latest\nCurrent body",
        latestRevisionId: "rev-3",
        latestRevisionNumber: 3,
        updatedAt: localAt(14, 17),
      }),
      generatingIssue: null,
    } satisfies GetSummarySlotResponse);
    mockSummarySlotsApi.revisions.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      revisions: [
        revision({ id: "rev-1", revisionNumber: 1, body: "## Old\nOld body", createdAt: localAt(13, 17) }),
        revision({ id: "rev-2", revisionNumber: 2, body: "## Middle\nMiddle body", createdAt: localAt(14, 9) }),
        revision({ id: "rev-3", revisionNumber: 3, body: "## Latest\nCurrent body", createdAt: localAt(14, 17) }),
      ],
    });

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("Current body");
    expect(container.textContent).toContain("3 revisions");
    expect(container.textContent).not.toContain("Latest (Rev 3)");
    expect([...container.querySelectorAll<HTMLButtonElement>("button")].some(
      (button) => button.textContent === "Revision 1" || button.textContent === "Rev 1",
    )).toBe(false);

    await openRevisionSelect(container);

    expect(document.body.textContent).toContain("Latest (Rev 3) - Jul 14");
    expect(document.body.textContent).toContain("Rev 1 - Jul 13");
    expect(document.body.textContent).toContain("Rev 2 - Jul 14");

    await chooseRevisionOption("Rev 1 - Jul 13");

    expect(container.textContent).toContain("Historical revision");
    expect(container.textContent).toContain("Old body");

    const latestButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Latest",
    );
    expect(latestButton).not.toBeNull();

    await act(async () => {
      latestButton?.click();
    });
    await flushQueries();

    expect(container.textContent).toContain("Current body");
    expect(container.textContent).not.toContain("Historical revision");
  });

  it("limits the revision picker to the 30 newest revisions", async () => {
    const revisions = Array.from({ length: 32 }, (_, index) => {
      const revisionNumber = index + 1;
      return revision({
        id: `rev-${revisionNumber}`,
        revisionNumber,
        body: `Revision ${revisionNumber}`,
        createdAt: new Date(Date.UTC(2026, 6, revisionNumber, 12)).toISOString(),
      });
    });
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      document: summaryDocument({
        body: "Revision 32",
        latestRevisionId: "rev-32",
        latestRevisionNumber: 32,
      }),
      generatingIssue: null,
    } satisfies GetSummarySlotResponse);
    mockSummarySlotsApi.revisions.mockResolvedValue({
      slot: slot({ documentId: "doc-1" }),
      revisions,
    });

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("32 revisions");

    await openRevisionSelect(container);

    const options = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options).toHaveLength(30);
    expect(options.some((option) => option.textContent?.includes("Latest (Rev 32)"))).toBe(true);
    expect(options.some((option) => option.textContent?.includes("Rev 3 -"))).toBe(true);
    expect(options.some((option) => option.textContent?.includes("Rev 2 -"))).toBe(false);
    expect(options.some((option) => option.textContent?.includes("Rev 1 -"))).toBe(false);
  });

  it("shows stopped generation as a failed retryable state", async () => {
    mockSummarySlotsApi.get.mockResolvedValue({
      slot: slot({
        status: "failed",
        failureReason: "Summary generation task PAP-14000 finished without writing a summary.",
        generatingIssueId: "issue-1",
      }),
      document: null,
      generatingIssue: issue({ status: "done" }),
    } satisfies GetSummarySlotResponse);

    root = renderCard(container);
    await flushQueries();

    expect(container.textContent).toContain("Summary generation failed");
    expect(container.textContent).toContain("PAP-14000 finished without writing a summary");
    expect(container.querySelector('a[href="/issues/PAP-14000"]')).not.toBeNull();
    expect(mockDraft).not.toHaveBeenCalled();
    expect(container.querySelector('[role="note"]')?.className).toContain("text-red-700");
    const retryButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Retry",
    );
    expect(retryButton).not.toBeNull();

    await act(async () => {
      retryButton?.click();
    });
    await flushQueries();

    expect(mockSummarySlotsApi.generate).toHaveBeenCalled();
  });
});
