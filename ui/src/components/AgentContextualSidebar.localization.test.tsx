// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AgentContextualSidebar } from "./AgentContextualSidebar";
import { i18n } from "@/i18n";

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1" }),
}));

vi.mock("./ContextualSidebarFrame", () => ({
  ContextualSidebarFrame: ({
    title,
    showHeader,
    className,
    children,
  }: {
    title: string;
    showHeader?: boolean;
    className?: string;
    children: React.ReactNode;
  }) => (
    <aside data-title={title} data-show-header={String(showHeader)} className={className}>
      {children}
    </aside>
  ),
}));

vi.mock("./SidebarNavItem", () => ({
  SidebarNavItem: ({ to, label }: { to: string; label: string }) => <a href={to}>{label}</a>,
}));

vi.mock("@/plugins/slots", () => ({ usePluginSlots: () => ({ slots: [{ pluginKey: "test.plugin", id: "insights", displayName: "Insights" }, { pluginKey: "example.computer", id: "desktop", displayName: "Desktop", agentEnvironmentDriver: "tasks" }] }) }));

it("translates built-in sections and links while preserving routes and supplied labels", async () => {
  const client = new QueryClient();
  const previous = i18n.language;
  try {
    await i18n.changeLanguage("zh-CN");
    const markup = renderToStaticMarkup(<QueryClientProvider client={client}><MemoryRouter>
      <AgentContextualSidebar agentRef="codexcoder" agentId="agent-1" agentName="Overview"
        labels={{ advanced: "Custom" }} />
    </MemoryRouter></QueryClientProvider>);
    expect(markup).toContain('data-title="Overview"');
    for (const [route, label] of Object.entries({
      overview: "概览", identity: "身份", runtime: "Harness / Runtime", secrets: "密钥与变量",
      permissions: "权限 / 信任", advanced: "Custom", activity: "动态", runs: "运行记录", costs: "成本", budgets: "预算",
    })) {
      expect(markup).toContain(`href="/agents/codexcoder/${route}">${label}</a>`);
    }
    expect(markup).toContain(">智能体</p>");
    expect(markup).toContain(">审计</p>");
    expect(markup).toContain(">Insights</a>");
  } finally {
    await i18n.changeLanguage(previous);
    client.clear();
  }
});
