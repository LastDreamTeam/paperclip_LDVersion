import { translateUiLiteral, useUiLiteralLocale } from "@/i18n/LegacyLiteralLocalizer";
import { useMemo, useState } from "react";
import { Clock, X } from "lucide-react";
import type { Issue, IssueWorkProduct } from "@paperclipai/shared";

import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { InlineBanner } from "@/components/InlineBanner";
import { IssuePullRequestLinks } from "@/components/IssuePullRequestLinks";
import { getIssuePullRequests, pullRequestNeedsReview } from "@/lib/issue-pull-requests";
import { cn } from "@/lib/utils";
import {
  areAutomaticMonitorChecksPaused,
  canCheckIssueMonitorNow,
  deriveMonitorState,
  formatMonitorAbsolute,
  formatMonitorEta,
  useMonitorCountdown,
  type DerivedMonitorState,
  type MonitorDisplayState,
} from "@/lib/issue-monitor";

/** Matches the `Date | string` inputs accepted by the issue-monitor helpers. */
type MonitorDate = Date | string;

/**
 * States in which the waiting-monitor surfaces (top banner + composer strip)
 * are shown. `cleared` and `none` hide both surfaces entirely — see
 * wireframe 04 (PAP-14557).
 */
const WAITING_STATES: readonly MonitorDisplayState[] = [
  "scheduled",
  "retrying",
  "due-now",
  "overdue",
];

export function isWaitingMonitorState(state: MonitorDisplayState): boolean {
  return WAITING_STATES.includes(state);
}

export function hasVisibleMonitorSurface(issue: Issue, hasActiveRun = false): boolean {
  const derived = deriveMonitorState(issue);
  return isWaitingMonitorState(derived.state) && derived.nextCheckAt !== null
    && !(derived.source === "monitor" && hasActiveRun);
}

export interface MonitorSurfaceCopy {
  /** Prominent lead for the top banner, e.g. "Waiting on monitor — resumes in 2h 12m". */
  bannerTitle: string;
  /** Prominent lead for the composer strip, e.g. "Resumes in 2h 12m". */
  stripTitle: string;
  /** Muted detail line for the banner (absolute time carries a "(your time)" hint). */
  bannerMeta: string[];
  /** Muted detail line for the composer strip. */
  stripMeta: string[];
  /** Optional state-specific hint rendered beneath the strip metadata inside the left column. */
  stripHint?: string;
  /** `warning` (amber) once overdue, `info` (blue) while still on schedule. */
  tone: "info" | "warning";
  workspaceWait?: boolean;
  pullRequestReview?: boolean;
  checkUnavailable?: boolean;
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

/**
 * Pure copy builder shared by the banner and the composer strip so both
 * surfaces render one consistent copy system (see wireframe 04). Kept free of
 * hooks/`Date.now()` so it is deterministic under test.
 */
export function buildMonitorSurfaceCopy(
  derived: DerivedMonitorState,
  now: MonitorDate,
  scheduledRetryReason?: string | null,
  pendingPullRequestReviews = 0,
  issueStatus?: string,
  hasActiveRun = false,
): MonitorSurfaceCopy | null {
  if (!isWaitingMonitorState(derived.state) || !derived.nextCheckAt) return null;
  if (derived.source === "monitor" && hasActiveRun) return null;

  if (derived.source === "monitor" && areAutomaticMonitorChecksPaused({ status: issueStatus })) {
    const canCheckNow = canCheckIssueMonitorNow({ status: issueStatus }, derived.serviceName);
    const hint = canCheckNow
      ? translateUiLiteral("This task is blocked. You can ask the agent to check now.")
      : translateUiLiteral("Resume this task to continue checking.");
    return {
      bannerTitle: translateUiLiteral("Automatic checks paused"),
      stripTitle: translateUiLiteral("Automatic checks paused"),
      bannerMeta: [hint],
      stripMeta: [hint],
      tone: "info",
      checkUnavailable: !canCheckNow,
    };
  }

  if (derived.source === "scheduled-retry" && scheduledRetryReason === "environment_provider_wait") {
    return {
      bannerTitle: translateUiLiteral("Waiting for the sandbox provider"),
      stripTitle: translateUiLiteral("Waiting for the sandbox provider"),
      bannerMeta: [translateUiLiteral("The sandbox provider is unavailable. Work continues automatically when it is back.")],
      stripMeta: [translateUiLiteral("Work continues automatically when the sandbox provider is back.")],
      stripHint: translateUiLiteral("You can keep sending instructions while the agent waits."),
      tone: "info",
      workspaceWait: true,
    };
  }

  if (derived.source === "scheduled-retry" && scheduledRetryReason === "runtime_update_wait") {
    return {
      bannerTitle: translateUiLiteral("Waiting for computer update"),
      stripTitle: translateUiLiteral("Waiting for computer update"),
      bannerMeta: [translateUiLiteral("The agent computer is applying an update. Work starts automatically when it finishes.")],
      stripMeta: [translateUiLiteral("Work starts automatically when the computer update finishes.")],
      stripHint: translateUiLiteral("You can keep sending instructions while the agent waits."),
      tone: "info",
      workspaceWait: true,
    };
  }

  if (derived.source === "scheduled-retry" && scheduledRetryReason === "runner_revision_wait") {
    return {
      bannerTitle: translateUiLiteral("Waiting for Runner update"),
      stripTitle: translateUiLiteral("Waiting for Runner update"),
      bannerMeta: [translateUiLiteral("The remote Runner is updating to match this Paperclip version. Work starts automatically when it finishes.")],
      stripMeta: [translateUiLiteral("Work starts automatically when the Runner update finishes.")],
      stripHint: translateUiLiteral("You can keep sending instructions while the agent waits."),
      tone: "info",
      workspaceWait: true,
    };
  }

  if (derived.source === "scheduled-retry" && scheduledRetryReason === "workspace_busy") {
    return {
      bannerTitle: translateUiLiteral("Waiting for workspace"),
      stripTitle: translateUiLiteral("Waiting for workspace"),
      bannerMeta: [translateUiLiteral("Another task is using this workspace. Work starts automatically when it is available.")],
      stripMeta: [translateUiLiteral("Work starts automatically when the workspace is available.")],
      stripHint: translateUiLiteral("You can keep sending instructions while the agent waits."),
      tone: "info",
      workspaceWait: true,
    };
  }

  const eta = formatMonitorEta(derived.nextCheckAt, now); // "in 2h 12m" | "due now" | "overdue by 18m"
  const absolute = formatMonitorAbsolute(derived.nextCheckAt, {}, now); // local time, e.g. "Today, 4:08 PM"
  const awaitingPullRequestReview = derived.source === "monitor" && derived.serviceName?.toLowerCase() === "github" && pendingPullRequestReviews > 0;
  if (awaitingPullRequestReview) {
    return {
      bannerTitle: translateUiLiteral("Pull request review requested"),
      stripTitle: translateUiLiteral("Pull request review requested"),
      bannerMeta: [translateUiLiteral("Next check {{value1}} · {{value2}} (your time)", [eta, absolute])],
      stripMeta: [translateUiLiteral("Next check {{value1}} · {{value2}}", [eta, absolute])],
      stripHint: translateUiLiteral("Review on GitHub, then check status to have the agent verify the result."),
      tone: derived.state === "overdue" ? "warning" : "info",
      pullRequestReview: true,
    };
  }
  if (derived.source === "scheduled-retry" && scheduledRetryReason === "provider_limit_wait") {
    return {
      bannerTitle: translateUiLiteral("Provider usage limit"),
      stripTitle: translateUiLiteral("Provider usage limit"),
      bannerMeta: [translateUiLiteral("Usage recheck {{value1}} · {{value2}} (your time)", [eta, absolute]), translateUiLiteral("Work resumes when provider usage resets or the agent uses a different account.")],
      stripMeta: [translateUiLiteral("Usage recheck {{value1}} · {{value2}}", [eta, absolute])],
      stripHint: translateUiLiteral("Sending a reply checks usage again now. The agent starts as soon as usage is available."),
      tone: "info",
    };
  }
  if (derived.source === "scheduled-retry" && scheduledRetryReason === "ai_connection_pool_wait") {
    return {
      bannerTitle: translateUiLiteral("Pool exhausted"),
      stripTitle: translateUiLiteral("Pool exhausted"),
      bannerMeta: [translateUiLiteral("Usage recheck {{value1}} · {{value2}} (your time)", [eta, absolute]), translateUiLiteral("Tasks with a selected account keep it while waiting. Work resumes when usage permits or the agent uses a different account.")],
      stripMeta: [translateUiLiteral("Usage recheck {{value1}} · {{value2}}", [eta, absolute]), translateUiLiteral("Tasks with a selected account keep it while waiting.")],
      stripHint: translateUiLiteral("Sending a reply checks usage again now. The agent starts as soon as usage is available."),
      tone: "info",
    };
  }

  const isScheduledRetryOnly = derived.source === "scheduled-retry";

  let bannerTitle: string;
  let stripTitle: string;
  let statusHint: string | null = null;
  switch (derived.state) {
    case "scheduled":
    case "retrying":
      bannerTitle = isScheduledRetryOnly ? translateUiLiteral("Agent resumes {{value1}}", [eta]) : translateUiLiteral("Waiting on monitor — resumes {{value1}}", [eta]);
      stripTitle = translateUiLiteral("Resumes {{value1}}", [eta]);
      break;
    case "due-now":
      bannerTitle = isScheduledRetryOnly ? translateUiLiteral("Agent retry due now") : translateUiLiteral("Waiting on monitor — due now");
      stripTitle = translateUiLiteral("Due now");
      statusHint = translateUiLiteral("Checking momentarily…");
      break;
    case "overdue":
    default:
      bannerTitle = isScheduledRetryOnly ? translateUiLiteral("Agent retry {{value1}}", [eta]) : translateUiLiteral("Waiting on monitor — {{value1}}", [eta]);
      stripTitle = capitalize(eta);
      statusHint = translateUiLiteral("Fires on next tick");
      break;
  }

  const attemptLabel = derived.attemptCount >= 1 ? translateUiLiteral("Attempt {{value1}}", [String(derived.attemptCount)]) : null;
  const serviceLabel = derived.serviceName ? translateUiLiteral("Watching: {{value1}}", [derived.serviceName]) : null;

  const bannerMeta = [statusHint, translateUiLiteral("{{value1}} (your time)", [absolute]), attemptLabel, serviceLabel].filter(
    (piece): piece is string => Boolean(piece),
  );
  const stripMeta = [statusHint, absolute, attemptLabel, serviceLabel].filter(
    (piece): piece is string => Boolean(piece),
  );

  return {
    bannerTitle,
    stripTitle,
    bannerMeta,
    stripMeta,
    tone: derived.state === "overdue" ? "warning" : "info",
  };
}

function useMonitorSurfaceCopy(issue: Issue, pendingPullRequestReviews: number, hasActiveRun: boolean): MonitorSurfaceCopy | null {
  useUiLiteralLocale();
  // `nextCheckAt` is stable for a given issue; derive once to seed the ticking
  // countdown cadence, then re-derive against the live clock so the surfaces
  // roll scheduled → due → overdue on their own.
  const nextCheckAt = useMemo(() => {
    const derived = deriveMonitorState(issue);
    return derived.source === "monitor" && areAutomaticMonitorChecksPaused(issue) ? null : derived.nextCheckAt;
  }, [issue]);
  const now = useMonitorCountdown(nextCheckAt);
  return buildMonitorSurfaceCopy(deriveMonitorState(issue, now), now, issue.scheduledRetry?.scheduledRetryReason, pendingPullRequestReviews, issue.status, hasActiveRun);
}

function CheckNowButton({
  onCheckNow,
  checkingNow,
  reviewRequested = false,
}: {
  onCheckNow: () => void;
  checkingNow: boolean;
  reviewRequested?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 shadow-none"
      onClick={onCheckNow}
      disabled={checkingNow}
    >
      {checkingNow ? "Checking…" : reviewRequested ? "Check status" : "Check now"}
    </Button>
  );
}

function CancelMonitorButton({ onCancel }: { onCancel: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = async () => {
    setPending(true);
    setError(null);
    try {
      await onCancel();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel the monitor. Try again.");
    } finally {
      setPending(false);
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!pending) { setOpen(next); setError(null); } }}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2" aria-label="Cancel monitor" title="Cancel monitor">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel monitor?</AlertDialogTitle>
          <AlertDialogDescription>This removes the scheduled monitor check. The agent will no longer resume from this monitor. You can send a message to continue the task.</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Keep monitor</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void cancel()}>{pending ? "Cancelling…" : "Cancel monitor"}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export interface IssueMonitorSurfaceProps {
  issue: Issue;
  hasActiveRun?: boolean;
  onCheckNow?: ((source: "monitor" | "scheduled-retry") => void) | null;
  checkingNow?: boolean;
  workProducts?: IssueWorkProduct[] | null;
  checkError?: string | null;
  onCancelMonitor?: (() => Promise<unknown>) | null;
}

/**
 * Pinned banner rendered between the issue title and description while a
 * monitor is waiting. Replaces the description-area "Monitor scheduled" card
 * for the waiting state (PAP-14557 decision 1) — the two never render at once.
 */
export function IssueMonitorBanner({
  issue,
  hasActiveRun = false,
  onCheckNow = null,
  checkingNow = false,
  workProducts,
  checkError,
  onCancelMonitor,
}: IssueMonitorSurfaceProps) {
  const reviews = getIssuePullRequests(workProducts).filter(pullRequestNeedsReview);
  const copy = useMonitorSurfaceCopy(issue, reviews.length, hasActiveRun);
  if (!copy) return null;

  // A busy workspace is a transient system wait the user cannot act on. It stays
  // a quiet status (composer strip, properties row), never a pinned notice.
  if (copy.workspaceWait) return null;

  const source = deriveMonitorState(issue).source === "scheduled-retry" ? "scheduled-retry" : "monitor";
  const canCancel = onCancelMonitor && source === "monitor";

  return (
    <InlineBanner
      tone={copy.tone}
      icon={Clock}
      title={copy.bannerTitle}
      className={cn("relative my-3 sm:items-center", canCancel && "pr-12")}
      actions={onCheckNow && !copy.workspaceWait && !copy.checkUnavailable ? <CheckNowButton onCheckNow={() => onCheckNow(source)} checkingNow={checkingNow} reviewRequested={copy.pullRequestReview} /> : null}
    >
      {canCancel ? <CancelMonitorButton key={issue.id} onCancel={onCancelMonitor} /> : null}
      <div className="flex flex-col gap-2">
        {copy.pullRequestReview ? <IssuePullRequestLinks products={reviews} /> : null}
        <span>{copy.bannerMeta.join("  ·  ")}</span>
        {checkError ? <p role="alert">{checkError}</p> : null}
      </div>
    </InlineBanner>
  );
}

/**
 * Slim, inline (not sticky) strip anchored directly above the reply composer.
 * Mirrors the banner's monitor state.
 */
export function IssueMonitorComposerStrip({
  issue,
  hasActiveRun = false,
  onCheckNow = null,
  checkingNow = false,
  workProducts,
  checkError,
  className,
}: IssueMonitorSurfaceProps & { className?: string }) {
  const reviews = getIssuePullRequests(workProducts).filter(pullRequestNeedsReview);
  const copy = useMonitorSurfaceCopy(issue, reviews.length, hasActiveRun);
  if (!copy) return null;
  const source = deriveMonitorState(issue).source === "scheduled-retry" ? "scheduled-retry" : "monitor";

  return (
    <div
      role="note"
      data-testid="issue-monitor-composer-strip"
      className={cn("flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2", className)}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-start gap-2">
            <Clock className={cn("mt-0.5 h-4 w-4 shrink-0", issue.displayStatus === "monitoring" ? "text-(--status-task-icon-monitoring)" : "text-muted-foreground")} aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-2">
              <div className="text-sm font-medium text-foreground">{copy.stripTitle}</div>
              {copy.pullRequestReview ? <IssuePullRequestLinks products={reviews} /> : null}
              <div className="text-xs text-muted-foreground">{copy.stripMeta.join(" · ")}</div>
            </div>
          </div>
          {copy.stripHint ? <p className="text-xs text-muted-foreground">{copy.stripHint}</p> : null}
        </div>
        {onCheckNow && !copy.workspaceWait && !copy.checkUnavailable ? <CheckNowButton onCheckNow={() => onCheckNow(source)} checkingNow={checkingNow} reviewRequested={copy.pullRequestReview} /> : null}
      </div>
      {checkError ? <p role="alert" className="text-sm text-destructive">{checkError}</p> : null}
    </div>
  );
}
