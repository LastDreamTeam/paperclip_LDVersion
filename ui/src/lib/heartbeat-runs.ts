import { t } from "@/i18n";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import type { HeartbeatInvocationSource, HeartbeatRun } from "@paperclipai/shared";
import { formatDurationMs } from "@/lib/utils";

export function formatRunDuration(run: Pick<HeartbeatRun, "startedAt" | "finishedAt">): string | null {
  if (!run.startedAt || !run.finishedAt) return null;
  const duration = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
  return Number.isFinite(duration) ? formatDurationMs(duration) : null;
}

export function readableSource(source: string) {
  if (source === "timer" || source === "on_demand") return t(`boardCopy.trigger_${source}`);
  return translateUiLiteral(source.replaceAll("_", " "));
}

const invocationSourceLabels: Record<HeartbeatInvocationSource, () => string> = {
  timer: () => t("pages.agentDetail.sourceTimer", { defaultValue: "Timer" }),
  assignment: () => t("pages.agentDetail.sourceAssignment", { defaultValue: "Assignment" }),
  on_demand: () => t("pages.agentDetail.sourceOnDemand", { defaultValue: "On-demand" }),
  automation: () => t("pages.agentDetail.sourceAutomation", { defaultValue: "Automation" }),
};

export function runInvocationSource(run: Pick<HeartbeatRun, "invocationSource" | "triggeredByRoutine">): HeartbeatInvocationSource {
  return run.triggeredByRoutine ? "automation" : run.invocationSource;
}

export function invocationSourceLabel(source: HeartbeatInvocationSource): string {
  return invocationSourceLabels[source]?.() ?? readableSource(source);
}

/** Snapshot tasks use issueId, with taskId retained for older runs. */
export function getRunSnapshotIssueReference({ contextSnapshot }: Pick<HeartbeatRun, "contextSnapshot">): unknown {
  return contextSnapshot?.issueId ?? contextSnapshot?.taskId;
}

export function getRunSnapshotIssueId(run: Pick<HeartbeatRun, "contextSnapshot">): string | undefined {
  const issueId = getRunSnapshotIssueReference(run);
  return issueId ? String(issueId) : undefined;
}
