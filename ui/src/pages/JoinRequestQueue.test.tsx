// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/client";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queryKeys";
import { JoinRequestQueue } from "./JoinRequestQueue";

const listJoinRequestsMock = vi.hoisted(() => vi.fn());
const approveJoinRequestMock = vi.hoisted(() => vi.fn());
const rejectJoinRequestMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/access", () => ({
  accessApi: {
    listJoinRequests: (companyId: string, status: string, requestType?: string) =>
      listJoinRequestsMock(companyId, status, requestType),
    approveJoinRequest: (companyId: string, requestId: string) => approveJoinRequestMock(companyId, requestId),
    rejectJoinRequest: (companyId: string, requestId: string) => rejectJoinRequestMock(companyId, requestId),
  },
}));

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", name: "Paperclip" },
  }),
}));

vi.mock("@/context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));

vi.mock("@/context/ToastContext", () => ({
  useToast: () => ({ pushToast: vi.fn() }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

const pendingRequest = {
  id: "join-1",
  status: "pending_approval",
  requestType: "human",
  createdAt: "2026-04-10T00:00:00.000Z",
  requestIp: "127.0.0.1",
  requesterUser: { id: "user-2", email: "board@paperclip.local", name: "Board User", image: null },
  requestEmailSnapshot: "board@paperclip.local",
  requestingUserId: "user-2",
  invite: { allowedJoinTypes: "human", humanRole: "operator", inviteMessage: null },
};

const pendingQueueKey = queryKeys.access.joinRequests("company-1", "pending_approval:all");
const originalCeoError = "Join request cannot be approved because this company has no active CEO";
const pendingAgentRequest = { ...pendingRequest, requestType: "agent", agentName: "Applying Agent", adapterType: "hermes_gateway" };

describe("JoinRequestQueue", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    listJoinRequestsMock.mockResolvedValue([pendingRequest]);
    approveJoinRequestMock.mockResolvedValue({});
    rejectJoinRequestMock.mockResolvedValue({});
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  async function renderPage(client: QueryClient) {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <JoinRequestQueue />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
    return root;
  }

  it("keeps loaded join requests on screen when a refetch fails transiently", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    expect(container.textContent).toContain("Board User");

    listJoinRequestsMock.mockRejectedValue(
      new ApiError("Paperclip is restarting.", 503, { error: "tenant_app_unavailable" }),
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: pendingQueueKey });
    });
    await flushReact();

    expect(listJoinRequestsMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Board User");
    expect(container.textContent).toContain("Join Request Queue");
    expect(container.querySelector('[data-query-view="error"]')).toBeNull();
    expect(container.textContent).not.toContain("Paperclip is restarting.");
    expect(container.textContent).not.toContain("tenant_app_unavailable");

    await act(async () => root.unmount());
  });

  it("shows readable copy and a Retry button when join requests fail to load", async () => {
    listJoinRequestsMock.mockRejectedValueOnce(new ApiError("Boom", 500, { error: "Boom" }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    expect(container.textContent).toContain("Couldn't load join requests");
    expect(container.querySelector('[data-query-view="error"]')).not.toBeNull();
    const retryButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Retry",
    );
    expect(retryButton).toBeTruthy();

    await act(async () => {
      retryButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushReact();
    await flushReact();

    expect(container.textContent).toContain("Board User");
    expect(container.querySelector('[data-query-view="error"]')).toBeNull();

    await act(async () => root.unmount());
  });

  it("keeps the permission copy for a forbidden queue", async () => {
    listJoinRequestsMock.mockRejectedValue(new ApiError("Forbidden", 403, { error: "Forbidden" }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);

    expect(container.textContent).toContain(
      "You do not have permission to review join requests for this organization.",
    );
    expect(container.querySelector('[data-query-view="error"]')).toBeNull();

    await act(async () => root.unmount());
  });

  it.each([
    {
      locale: "zh-CN",
      buttonLabel: "批准",
      request: pendingAgentRequest,
      requester: "Applying Agent",
      mutation: approveJoinRequestMock,
      error: new ApiError(originalCeoError, 409, {
        error: originalCeoError,
        details: { code: "join_request_active_ceo_required" },
      }),
      reason: "请先为公司设置一名 CEO 智能体，再批准此申请。",
    },
    {
      locale: "en",
      buttonLabel: "Approve",
      request: pendingAgentRequest,
      requester: "Applying Agent",
      mutation: approveJoinRequestMock,
      error: new ApiError(originalCeoError, 409, { error: originalCeoError }),
      reason: originalCeoError,
    },
    {
      locale: "en",
      buttonLabel: "Reject",
      request: pendingRequest,
      requester: "Board User",
      mutation: rejectJoinRequestMock,
      error: new ApiError("This request has already been decided.", 409, { error: "This request has already been decided." }),
      reason: "This request has already been decided.",
    },
  ])("shows the reason when $buttonLabel fails and refreshes the queue after a successful retry", async ({
    locale, buttonLabel, request, requester, mutation, error, reason,
  }) => {
    const previousLanguage = i18n.language;
    await i18n.changeLanguage(locale);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    listJoinRequestsMock.mockResolvedValue([request]);
    mutation.mockRejectedValueOnce(error);
    const root = await renderPage(client);
    try {
      const decision = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === buttonLabel)!;
      await act(async () => decision.click());
      await flushReact();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(reason);
      expect(container.textContent).toContain(requester);
      expect(decision.disabled).toBe(false);

      listJoinRequestsMock.mockResolvedValue([]);
      await act(async () => decision.click());
      await flushReact();
      expect(mutation).toHaveBeenCalledTimes(2);
      expect(mutation).toHaveBeenLastCalledWith("company-1", "join-1");
      expect(listJoinRequestsMock).toHaveBeenCalledTimes(2);
      expect(container.textContent).not.toContain(requester);
      expect(container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      await i18n.changeLanguage(previousLanguage);
    }
  });

  it("prevents a second decision while the first is pending", async () => {
    let finishApproval!: (value: object) => void;
    approveJoinRequestMock.mockReturnValueOnce(new Promise<object>((resolve) => { finishApproval = resolve; }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = await renderPage(client);
    try {
      const approve = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Approve")!;
      const reject = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Reject")!;
      await act(async () => approve.click());
      await flushReact();
      expect(approve.disabled).toBe(true);
      expect(reject.disabled).toBe(true);
      await act(async () => {
        approve.click();
        reject.click();
      });
      expect(approveJoinRequestMock).toHaveBeenCalledTimes(1);
      expect(rejectJoinRequestMock).not.toHaveBeenCalled();
    } finally {
      await act(async () => finishApproval({}));
      await act(async () => root.unmount());
    }
  });
});
