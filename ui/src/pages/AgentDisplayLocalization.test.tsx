// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { AgentLifecycleStatus } from "@/components/AgentLifecycleStatus";
import { TrustPresetSection } from "@/components/TrustPresetSection";
import { TooltipProvider } from "@/components/ui/tooltip";
import { i18n } from "@/i18n";
import { AgentCostsPanel } from "./AgentCostsPanel";
import { AgentViewHeading } from "./AgentDetail";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@/api/costs", () => ({
  costsApi: { byAgent: async () => [], byAgentModel: async () => [] },
}));

const reason = "The execution test did not pass. Open Configuration and run the agent test to inspect the failed checks.";
const failure = `Execution configuration check failed. ${reason}`;

it("switches the visible agent sections, permissions, failures and cost filters without altering their values", async () => {
  const previous = i18n.language;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  const root = createRoot(container);
  const onChange = vi.fn();
  const onRetry = vi.fn();
  const dateButtons = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="group"] button'));
  const trustCards = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  const status = () => container.querySelector('[role="status"]')?.textContent ?? "";
  const draw = (lifecycleError: string) => root.render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AgentViewHeading name="Overview" view="permissions" />
        <TrustPresetSection permissions={{ trustPreset: "standard" }} onChange={onChange} layout="cards" />
        <AgentLifecycleStatus agent={{ lifecycleState: "verifying", lifecycleError }} onRetry={onRetry} retryPending={false} />
        <AgentViewHeading name="Overview" view="costs" />
        <AgentCostsPanel agentId="agent" agentName="Overview" companyId="company" />
      </TooltipProvider>
    </QueryClientProvider>,
  );

  try {
    await act(async () => { await i18n.changeLanguage("en"); draw(failure); });
    expect(status()).toContain(`Agent verification failed${failure}`);
    expect(container.textContent).toContain("What Overview may do without asking, and where.");
    expect(container.textContent).toContain("What Overview spent, by model.");
    expect(dateButtons().map(button => button.textContent)).toEqual(["Month to Date", "7 Days", "30 Days", "Year to Date", "All Time", "Custom"]);

    await act(async () => { await i18n.changeLanguage("zh-CN"); });
    expect(container.querySelectorAll("h2")[0]?.textContent).toBe("权限 / 信任");
    expect(container.textContent).toContain("Overview 无需审批即可执行的操作及其适用范围。");
    expect(container.textContent).toContain("按模型查看 Overview 的费用。");
    expect(trustCards()[0].textContent).toContain("低信任审查在隔离环境中处理恶意或不受信任的输入");
    expect(trustCards()[1].textContent).toContain("标准协作内容对组织可见");
    expect(trustCards()[1].getAttribute("aria-checked")).toBe("true");
    await act(async () => trustCards()[0].click());
    expect(onChange.mock.calls[0][0].trustPreset).toBe("low_trust_review");
    expect(status()).toContain("智能体验证失败执行配置检查失败。执行测试未通过。请打开配置并运行智能体测试，查看未通过的检查项。");
    expect(status()).not.toContain("Execution");
    expect(dateButtons().map(button => button.textContent)).toEqual(["本月至今", "近 7 天", "近 30 天", "今年至今", "全部时间", "自定义"]);
    await act(async () => dateButtons().at(-1)!.click());
    expect(container.querySelectorAll('input[type="date"]')).toHaveLength(2);
    expect(dateButtons().at(-1)?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => draw(`Execution configuration check: saving progress failed. ${reason} Automatic verification is paused. Update Configuration or choose Retry now.`));
    expect(status()).toContain("执行配置检查（保存进度）失败。");
    expect(status()).toContain("自动验证已暂停。");
    const custom = "Execution configuration check failed. Custom log: General / Runtime";
    await act(async () => draw(custom));
    expect(status()).toContain(custom);
    await act(async () => { await i18n.changeLanguage("en"); });
    expect(status()).toContain(custom);
    expect(trustCards()[0].textContent).toContain("Low-trust review");
    expect(dateButtons().at(-1)?.textContent).toBe("Custom");
    expect(dateButtons().at(-1)?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    await i18n.changeLanguage(previous);
    client.clear();
  }
});
