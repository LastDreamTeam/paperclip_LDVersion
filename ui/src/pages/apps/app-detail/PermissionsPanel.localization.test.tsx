// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { appTabHref, appTabLabel } from "../app-tabs";
import { PermissionsPanel } from "./PermissionsPanel";

it("localizes connector choices and tabs while preserving the selected access mode and routes", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previous = i18n.language;
  const save = vi.fn();
  const render = () => flushSync(() => root.render(
    <MemoryRouter>
      <PermissionsPanel
        connectionId="fixture" appName="OpenAI · Review" agents={[]} access={{ mode: "all", agentIds: new Set() }}
        install={{ onAll: false, agentIds: new Set(["required-agent"]) }}
        readOnly={[]} canChange={[]} quarantined={[]} enabledIds={new Set()} askFirstIds={new Set()}
        pending={false} refreshPending={false} onSaveAccess={save} onSetActionPermission={vi.fn()}
        onReviewQuarantined={vi.fn()} onRefreshActions={vi.fn()} actions={<div>OpenAI · Review</div>}
        capabilities={{
          canConfigure: true, canManageAgentInstalls: true, canCreateOrganizationGrant: true,
          canSetCompanyInstall: true, canConnectAsCurrentUser: true, canViewOtherPersonalIdentities: false,
          editableAgentIds: [],
        }}
      />
    </MemoryRouter>,
  ));
  try {
    await i18n.changeLanguage("zh-CN");
    render();
    const choices = [...container.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(choices[0]?.textContent).toContain("我选择的智能体");
    expect(choices[1]?.textContent).toContain("所有智能体");
    expect(container.textContent).toContain("OpenAI · Review");
    choices[0].click();
    expect(save).toHaveBeenCalledWith({ mode: "specific", agentIds: new Set(["required-agent"]) });
    expect(appTabLabel("review")).toBe("审核");
    expect(appTabHref("fixture", "permissions")).toBe("/apps/fixture/permissions");
    await i18n.changeLanguage("en");
    render();
    expect(container.textContent).toContain("Just agents I pick");
    expect(appTabLabel("review")).toBe("Review");
  } finally {
    flushSync(() => root.unmount());
    await i18n.changeLanguage(previous);
  }
});
