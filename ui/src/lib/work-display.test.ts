import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@/i18n";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import { WAITING_TO_START_LABEL } from "@/components/task-chat/useWaitingToStart";
import { genericPendingRequestConfirmationInteraction } from "../fixtures/issueThreadInteractionFixtures";
import { buildIssueThreadInteractionSummary } from "./issue-thread-interactions";
import { formatIssueActivityAction } from "./activity-format";
import { formatDurationWords } from "./issue-chat-messages";
import { resolveTaskStatusPresentation } from "./task-status-presentation";
import { workCountSummary, workState, workText } from "./work-display";

describe("task and chat display copy", () => {
  afterEach(async () => { await setLocale("en"); });

  it("switches live waiting and run durations without altering IDs or enum values", async () => {
    const state = { status: "in_progress", displayStatus: "in_review" };
    await setLocale("zh-CN");
    expect(translateUiLiteral(WAITING_TO_START_LABEL)).toBe("等待启动");
    expect(workText`${147}m ${22}s`).toBe("147 分 22 秒");
    expect(formatDurationWords(3_660_000)).toBe("1 小时 1 分钟");
    expect(workCountSummary(1, 2)).toContain("调用了 2 个工具");
    expect(workState("scheduled_retry")).toBe("等待自动重试");
    expect(resolveTaskStatusPresentation(state)).toMatchObject({ label: "审核中", glyphStatus: "in_review" });
    await setLocale("en");
    expect(formatDurationWords(3_660_000)).toBe("1 hour 1 minute");
    expect(workCountSummary(1, 2)).toBe("ran 1 command, called 2 tools");
    expect(resolveTaskStatusPresentation(state).label).toBe("In Review");
  });

  it("translates only action text around a literal user name or task identifier", async () => {
    await setLocale("zh-CN");
    const name = "Open {{value2}}";
    const text = formatIssueActivityAction("issue.updated", { assigneeUserId: "u" }, {
      userProfileMap: new Map([["u", { label: name, image: null }]]),
    });
    expect(text).toBe("指定 Open {{value2}} 负责任务");
    expect(workText`Queued for ${"Delete"}`).toBe("排队中，等待 Delete 执行");
  });

  it("leaves the server-provided choice and confirmation payload unchanged", async () => {
    const original = genericPendingRequestConfirmationInteraction;
    const request = {
      ...original, status: "rejected" as const,
      payload: { ...original.payload, rejectLabel: "Delete" },
    };
    const snapshot = JSON.stringify(request);
    await setLocale("zh-CN");
    expect(buildIssueThreadInteractionSummary(request)).toBe("已选择“Delete”");
    expect(JSON.stringify(request)).toBe(snapshot);
    await setLocale("en");
    expect(buildIssueThreadInteractionSummary(request)).toBe("Selected “Delete”");
  });
});
