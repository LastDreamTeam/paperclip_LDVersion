// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { i18n } from "@/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentDetail, HeartbeatRun } from "@paperclipai/shared";
import { describe, expect, it, vi } from "vitest";
import { AgentOverview } from "./AgentDetail";
import { DialogProvider, useDialogState } from "../context/DialogContext";

vi.mock("@/lib/router", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
      <a href={to} {...props}>{children}</a>
    ),
  };
});

vi.mock("../components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div>{children}</div>,
}));

describe("AgentOverview", () => {
  function overviewContent(createdByUserId: string | null, client: QueryClient, children?: ReactNode) {
    const agent = {
      id: "agent-2",
      companyId: "company-1",
      name: "Shared Agent",
      urlKey: "sharedagent",
      role: "engineer",
      title: null,
      status: "idle",
      reportsTo: null,
      capabilities: null,
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      createdByUserId,
      chainOfCommand: [],
      access: { canAssignTasks: true, taskAssignSource: "explicit_grant", membership: null, grants: [] },
    } as unknown as AgentDetail;
    return (
      <QueryClientProvider client={client}><DialogProvider>
        {children}
        <AgentOverview
          agent={agent}
          runs={[] as HeartbeatRun[]}
          assignedIssues={[]}
          directReportCount={0}
          skillNames={[]}
          agentRouteId="sharedagent"
        />
      </DialogProvider></QueryClientProvider>
    );
  }

  it("translates the suggestion button and preserves its original editable task draft and assignee", async () => {
    const client = new QueryClient();
    const container = document.createElement("div");
    const root = createRoot(container);
    const originalLanguage = i18n.language;
    function Draft() {
      const { newIssueDefaults } = useDialogState();
      return <output data-assignee={newIssueDefaults.assigneeAgentId}>{newIssueDefaults.title}</output>;
    }
    try {
      await act(async () => {
        await i18n.changeLanguage("zh-CN");
        root.render(overviewContent(null, client, <Draft />));
      });
      const suggestion = Array.from(container.querySelectorAll("button")).find(button =>
        button.textContent === "调研一个主题，并总结主要发现");
      expect(suggestion).toBeDefined();
      await act(async () => suggestion!.click());
      expect(container.querySelector("output")?.textContent).toBe("Research a topic and summarize the key findings");
      expect(container.querySelector("output")?.dataset.assignee).toBe("agent-2");
    } finally {
      await act(async () => root.unmount());
      await i18n.changeLanguage(originalLanguage);
      client.clear();
    }
  });

});
