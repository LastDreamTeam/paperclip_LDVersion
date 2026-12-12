import { useEffect, useMemo, useState } from "react";
import { Link } from "@/lib/router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  SummarySlotDocument,
  SummarySlotIssueRef,
  SummarySlotKey,
  SummarySlotRevision,
  SummarySlotScopeKind,
} from "@paperclipai/shared";
import { Bot, Clock3, History, Loader2, RefreshCw, Sparkles } from "lucide-react";

import { agentsApi } from "@/api/agents";
import { builtInAgentsApi, type BuiltInAgentState } from "@/api/builtInAgents";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { summarySlotsApi, type SummarySlotSelector } from "@/api/summarySlots";
import { MarkdownBody } from "@/components/MarkdownBody";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { ConfigureBuiltInAgentModal } from "@/components/ConfigureBuiltInAgentModal";
import { InlineBanner } from "@/components/InlineBanner";
import { i18n } from "@/i18n";
import { useSummaryDraftStream } from "@/components/useSummaryDraftStream";
import { useCompanyLiveEvent } from "@/context/LiveUpdatesProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { queryKeys } from "@/lib/queryKeys";
import { cn, formatDateTime, relativeTime } from "@/lib/utils";
import { translateUiLiteral, useUiLiteralLocale } from "@/i18n/LegacyLiteralLocalizer";
import type displayCopy from "@/i18n/display-copy.zh-CN.json";

const SUMMARIZER_KEY = "summarizer";
const TERMINAL_ISSUE_STATUSES = new Set(["done", "cancelled", "blocked"]);
const LATEST_REVISION_SELECT_VALUE = "__latest__";
const MAX_REVISION_OPTIONS = 30;

export interface SummarySlotCardProps {
  companyId: string | null | undefined;
  scopeKind: SummarySlotScopeKind;
  scopeId?: string | null;
  slotKey?: SummarySlotKey;
  title: string;
  description?: string;
  className?: string;
}

function issueLabel(issue: SummarySlotIssueRef, title = issue.title) {
  return issue.identifier ? `${issue.identifier}: ${title}` : title;
}

// Legacy generation tasks carry a server-authored UTC title. Only interpret it
// inside a generation reference, never in arbitrary issue titles or Markdown.
function generationIssueLabel(issue: SummarySlotIssueRef) {
  const match = /^Summarize (project|project workspace|execution workspace|workspaces overview) on (\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC)$/.exec(issue.title);
  if (!match) return issueLabel(issue);
  const timestamp = [match[2]!];
  switch (match[1]) {
    case "project": return issueLabel(issue, translateUiLiteral("Summarize project on {{value1}}", timestamp));
    case "project workspace": return issueLabel(issue, translateUiLiteral("Summarize project workspace on {{value1}}", timestamp));
    case "execution workspace": return issueLabel(issue, translateUiLiteral("Summarize execution workspace on {{value1}}", timestamp));
    case "workspaces overview": return issueLabel(issue, translateUiLiteral("Summarize workspaces overview on {{value1}}", timestamp));
    default: return issueLabel(issue);
  }
}

const diagnosticTemplates = [
  "Summary generation task {{value1}} is blocked before writing a summary. Open the task for details.",
  "Summary generation task {{value1}} was cancelled before writing a summary.",
  "Summary generation task {{value1}} finished without writing a summary.",
  "Summary generation run failed{{value1}} before writing a summary. Open the generation task for details.",
  "Summary generation run timed out{{value1}} before writing a summary. Open the generation task for details.",
  "Summary generation run cancelled{{value1}} before writing a summary. Open the generation task for details.",
  "Summary generation run interrupted{{value1}} before writing a summary. Open the generation task for details.",
] as const satisfies readonly (keyof typeof displayCopy)[];

/** Translate server-owned diagnostics while preserving opaque task labels and provider error codes. */
function generationFailureMessage(reason: string | null | undefined, issue: SummarySlotIssueRef | null): string {
  if (!reason) return translateUiLiteral("The generation task ended before writing a summary.");
  for (const template of diagnosticTemplates) {
    const [prefix, suffix] = template.split("{{value1}}");
    if (prefix && suffix && reason.startsWith(prefix) && reason.endsWith(suffix)) {
      const detail = reason.slice(prefix.length, -suffix.length);
      const isTask = issue && prefix === "Summary generation task " && detail === issueLabel(issue);
      return translateUiLiteral(template, [isTask ? generationIssueLabel(issue) : detail]);
    }
  }
  // Fixed wake diagnostics use exact catalog entries; unknown backend messages pass through.
  return translateUiLiteral(reason);
}

function revisionLabel(revision: SummarySlotRevision) {
  return translateUiLiteral("Rev {{value1}}", [String(revision.revisionNumber)]);
}

function formatRevisionTimestamp(date: Date | string) {
  return new Intl.DateTimeFormat(i18n.resolvedLanguage || "en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(date)).replace(",", "");
}

function revisionOptionLabel(revision: SummarySlotRevision) {
  return `${revisionLabel(revision)} - ${formatRevisionTimestamp(revision.createdAt)}`;
}

function latestRevisionOptionLabel(
  document: SummarySlotDocument,
  revision: SummarySlotRevision | null,
) {
  return translateUiLiteral("Latest (Rev {{value1}}) - {{value2}}", [
    String(document.latestRevisionNumber),
    formatRevisionTimestamp(revision?.createdAt ?? document.updatedAt),
  ]);
}

interface LiveGenerationStatus {
  message: string | null;
  currentToolName: string | null;
  lastAssistantSnippet: string | null;
}

function readPayloadString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Pick the single most useful line to show while a summary is generating.
 * Prefers the server-derived status `message`, then the last streamed
 * assistant snippet, then the active tool name. Returns null when nothing
 * has streamed yet so the card falls back to its static generating text.
 */
export function resolveGenerationStatusLine(status: LiveGenerationStatus | null): string | null {
  if (!status) return null;
  if (status.message) return status.message;
  if (status.lastAssistantSnippet) return status.lastAssistantSnippet;
  if (status.currentToolName) return translateUiLiteral("Working with {{value1}}", [status.currentToolName]);
  return null;
}

/**
 * Subscribe to the shared LiveUpdates socket and track the generation run's
 * live status derived from `heartbeat.run.progress` events matching the slot's
 * generating issue. Resets whenever the tracked generation changes, and stays
 * null (static fallback) when no events arrive.
 */
function useGenerationStatus(generatingIssueId: string | null): LiveGenerationStatus | null {
  const [status, setStatus] = useState<LiveGenerationStatus | null>(null);

  useEffect(() => {
    setStatus(null);
  }, [generatingIssueId]);

  useCompanyLiveEvent((event) => {
    if (!generatingIssueId) return;
    if (event.type !== "heartbeat.run.progress") return;
    const payload = event.payload ?? {};
    if (payload.issueId !== generatingIssueId) return;
    setStatus({
      message: readPayloadString(payload.message),
      currentToolName: readPayloadString(payload.currentToolName),
      lastAssistantSnippet: readPayloadString(payload.lastAssistantSnippet),
    });
  });

  return generatingIssueId ? status : null;
}

/** Keep progress and draft subscriptions mounted only for an active generation. */
function GeneratingSummary({ companyId, generatingIssue }: { companyId: SummarySlotCardProps["companyId"]; generatingIssue: SummarySlotIssueRef }) {
  const liveStatusLine = resolveGenerationStatusLine(useGenerationStatus(generatingIssue.id));
  const draftStream = useSummaryDraftStream(companyId, generatingIssue);
  const generationStatusLine = draftStream.statusLine ?? liveStatusLine;
  return (
    <div className="flex items-start gap-3 text-sm">
      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-foreground">Generating summary</p>
        {generationStatusLine ? (
          <p
            className="animate-pulse truncate text-muted-foreground"
            aria-live="polite"
            data-testid="summary-generation-status-line"
            title={generationStatusLine}
          >
            {generationStatusLine}
          </p>
        ) : null}
        {draftStream.draft ? (
          <div
            className="mt-2 rounded-md border border-border bg-muted/20 p-3"
            data-testid="summary-generation-draft"
            aria-live="polite"
          >
            <MarkdownBody className="text-sm leading-7 text-foreground">
              {draftStream.draft}
            </MarkdownBody>
            {!draftStream.draftClosed ? (
              <span
                className="mt-1 inline-block h-4 w-px animate-pulse bg-foreground align-text-bottom"
                aria-hidden="true"
                data-testid="summary-generation-caret"
              />
            ) : null}
          </div>
        ) : null}
        <p className="text-muted-foreground">
          {translateUiLiteral("Summarizer is working in")}{" "}
          <Link className="underline" to={`/issues/${generatingIssue.identifier ?? generatingIssue.id}`}>
            {generationIssueLabel(generatingIssue)}
          </Link>
          .
        </p>
      </div>
    </div>
  );
}

function setupState(state: BuiltInAgentState | undefined) {
  if (!state) return null;
  return state.status === "not_provisioned"
    || state.status === "needs_setup"
    || state.status === "pending_approval"
    ? state
    : null;
}

export function SummarySlotCard({
  companyId,
  scopeKind,
  scopeId = null,
  slotKey = "header",
  title,
  description,
  className,
}: SummarySlotCardProps) {
  useUiLiteralLocale();
  const queryClient = useQueryClient();
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const selector: SummarySlotSelector | null = companyId
    ? { companyId, scopeKind, scopeId, slotKey }
    : null;

  const experimentalQuery = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const summariesEnabled = experimentalQuery.data?.enableSummaries === true;
  const builtInAgentsEnabled = experimentalQuery.data?.enableBuiltInAgents === true;

  const builtInAgentsQuery = useQuery({
    queryKey: queryKeys.builtInAgents.list(companyId ?? "__none__"),
    queryFn: () => builtInAgentsApi.list(companyId!),
    enabled: Boolean(companyId && summariesEnabled && builtInAgentsEnabled),
  });

  const summarizerState = builtInAgentsQuery.data?.find(
    (entry) => entry.definition.key === SUMMARIZER_KEY,
  );
  const needsSetup = setupState(summarizerState);

  const slotQueryKey = selector
    ? queryKeys.summarySlots.detail(selector.companyId, selector.scopeKind, selector.slotKey, selector.scopeId)
    : queryKeys.summarySlots.detail("__none__", scopeKind, slotKey, scopeId);
  const revisionsQueryKey = selector
    ? queryKeys.summarySlots.revisions(selector.companyId, selector.scopeKind, selector.slotKey, selector.scopeId)
    : queryKeys.summarySlots.revisions("__none__", scopeKind, slotKey, scopeId);

  const slotQuery = useQuery({
    queryKey: slotQueryKey,
    queryFn: () => summarySlotsApi.get(selector!),
    enabled: Boolean(selector && summariesEnabled),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.slot?.status === "generating" && data.generatingIssue && !TERMINAL_ISSUE_STATUSES.has(data.generatingIssue.status)
        ? 3_000 : false;
    },
  });
  const slotView = useQueryView(slotQuery);
  const slotReady = slotView.kind === "ready" || slotView.kind === "stale";

  const revisionsQuery = useQuery({
    // A polled document may advance before the live invalidation is delivered.
    queryKey: [...revisionsQueryKey, slotQuery.data?.document?.latestRevisionId],
    queryFn: () => summarySlotsApi.revisions(selector!),
    enabled: Boolean(selector && summariesEnabled && slotQuery.data?.document),
  });

  const generateMutation = useMutation({
    mutationFn: () => summarySlotsApi.generate(selector!),
    onMutate: () => setActionError(null),
    onSuccess: () => setSelectedRevisionId(null),
    onError: (error) => {
      setActionError(error instanceof Error ? error.message : "Summary generation could not be started.");
    },
    // Dispatch may fail after the generation task and its failure were already saved.
    onSettled: () => queryClient.invalidateQueries({ queryKey: slotQueryKey }),
  });

  const resumeSummarizer = useMutation({
    mutationFn: (agentId: string) => agentsApi.resume(agentId, companyId ?? undefined),
    onMutate: () => setActionError(null),
    onError: (error) => setActionError(error instanceof Error ? error.message : "Could not resume the Summarizer."),
    onSuccess: async () => {
      if (companyId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.builtInAgents.list(companyId) });
      }
    },
  });

  const revisions = revisionsQuery.data?.revisions ?? [];
  const latestDocument = slotQuery.data?.document ?? null;
  const selectedRevision = useMemo(
    () => revisions.find((revision) => revision.id === selectedRevisionId) ?? null,
    [revisions, selectedRevisionId],
  );
  const latestRevision = latestDocument
    ? revisions.find((revision) => revision.id === latestDocument.latestRevisionId) ?? null
    : null;
  const historicalRevision = selectedRevision && selectedRevision.id !== latestDocument?.latestRevisionId
    ? selectedRevision
    : null;
  const displayedBody = historicalRevision?.body ?? latestDocument?.body ?? "";
  const displayingHistoricalRevision = Boolean(historicalRevision);
  const historicalRevisionOptions = (latestDocument
    ? revisions.filter((revision) => revision.id !== latestDocument.latestRevisionId)
    : revisions)
    .toSorted((left, right) => right.revisionNumber - left.revisionNumber)
    .slice(0, MAX_REVISION_OPTIONS - (latestDocument ? 1 : 0));
  const revisionSelectValue = historicalRevision?.id ?? LATEST_REVISION_SELECT_VALUE;
  const latestSelectLabel = latestDocument ? latestRevisionOptionLabel(latestDocument, latestRevision) : translateUiLiteral("Latest");
  const displayedRevision = historicalRevision ?? latestRevision;
  const writtenAt = displayedRevision?.createdAt ?? slotQuery.data?.slot?.lastGeneratedAt ?? latestDocument?.updatedAt;
  const authorId = displayedRevision ? displayedRevision.createdByAgentId : latestDocument?.updatedByAgentId ?? slotQuery.data?.slot?.lastGeneratedByAgentId;
  const builtInAuthor = authorId && summarizerState?.agent?.id === authorId ? summarizerState.agent.name : null;
  const author = useQuery({
    queryKey: queryKeys.agents.detail(authorId ?? "__none__"),
    queryFn: () => agentsApi.get(authorId!, companyId!),
    enabled: Boolean(authorId && companyId && !builtInAuthor),
  });
  const authorName = builtInAuthor || author.data?.name;
  const authorLabel = authorId && authorId === summarizerState?.agentId && authorName === "Summarizer"
    ? translateUiLiteral("Summarizer")
    : authorName || authorId;
  const generatingIssue = slotQuery.data?.generatingIssue ?? null;
  const isGenerating = slotQuery.data?.slot?.status === "generating"
    && generatingIssue
    && !TERMINAL_ISSUE_STATUSES.has(generatingIssue.status);
  const generationFailed = slotQuery.data?.slot?.status === "failed" || (slotQuery.data?.slot?.status === "generating" && !isGenerating);
  const canGenerateFirstSummary = summarizerState?.status === "ready";

  if (experimentalQuery.isLoading || !summariesEnabled) return null;

  const startGeneration = () => {
    if (!selector || generateMutation.isPending) return;
    generateMutation.mutate();
  };

  return (
    <section className={cn("space-y-4", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-sm font-semibold">{title}</h2>
            {isGenerating ? <Badge variant="secondary">Generating</Badge> : null}
            {displayingHistoricalRevision ? <Badge variant="outline">Historical revision</Badge> : null}
            {latestDocument && !displayingHistoricalRevision ? <Badge variant="outline">Latest revision</Badge> : null}
          </div>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {displayingHistoricalRevision ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedRevisionId(null)}
            >
              Latest
            </Button>
          ) : null}
          {latestDocument && !generationFailed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={startGeneration}
              disabled={!selector || generateMutation.isPending || Boolean(isGenerating)}
            >
              {generateMutation.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
          ) : null}
        </div>
      </div>

      {needsSetup ? (
        <>
          <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              {needsSetup.status === "pending_approval" ? (
                <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <Bot className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <div className="space-y-1 text-sm">
                <p className="font-medium text-foreground">
                  {needsSetup.status === "pending_approval"
                    ? "Summarizer setup is pending approval"
                    : "Set up the Summarizer"}
                </p>
                <p className="text-muted-foreground">
                  Summaries are generated by Paperclip's built-in Summarizer agent. Configure its adapter and model
                  before requesting this summary.
                </p>
              </div>
            </div>
            {needsSetup.status === "pending_approval" ? null : (
              <Button type="button" size="sm" onClick={() => setConfigureOpen(true)}>
                Set up Summarizer
              </Button>
            )}
          </div>
          {companyId ? (
            <ConfigureBuiltInAgentModal
              companyId={companyId}
              state={needsSetup}
              open={configureOpen}
              onOpenChange={setConfigureOpen}
              onConfigured={() => setActionError(null)}
            />
          ) : null}
        </>
      ) : null}

      {!needsSetup && summarizerState?.status === "paused" && summarizerState.agent ? (
        <InlineBanner
          tone="warning"
          title="Summarizer is paused"
          actions={
            <Button
              type="button"
              size="sm"
              onClick={() => summarizerState.agent && resumeSummarizer.mutate(summarizerState.agent.id)}
              disabled={resumeSummarizer.isPending}
            >
              {resumeSummarizer.isPending ? "Resuming..." : "Resume agent"}
            </Button>
          }
        >
          Existing summaries remain readable, but new summaries will not be generated until the agent resumes.
        </InlineBanner>
      ) : null}

      {actionError ? (
        <InlineBanner tone="warning" title="Summary request failed">
          {translateUiLiteral(actionError)}
        </InlineBanner>
      ) : null}

      {slotView.kind === "error" ? (
        <QueryErrorState
          size="panel"
          error={slotView.error}
          action="load the summary"
          onRetry={slotView.retry}
          retrying={slotView.isFetching}
        />
      ) : null}

      {slotReady && generationFailed ? (
        <InlineBanner
          tone="danger"
          title="Summary generation failed"
          actions={
            <Button
              type="button"
              size="sm"
              onClick={startGeneration}
              disabled={!selector || generateMutation.isPending}
            >
              {generateMutation.isPending ? "Retrying..." : "Retry"}
            </Button>
          }
        >
          <p>{generationFailureMessage(slotQuery.data?.slot?.failureReason, generatingIssue)}</p>
          {generatingIssue ? (
            <Link className="underline" to={`/issues/${generatingIssue.identifier ?? generatingIssue.id}`}>
              {generationIssueLabel(generatingIssue)}
            </Link>
          ) : null}
        </InlineBanner>
      ) : null}

      {slotReady && isGenerating && generatingIssue ? (
        <GeneratingSummary companyId={companyId} generatingIssue={generatingIssue} />
      ) : null}

      {slotReady && !latestDocument && !isGenerating && !generationFailed && canGenerateFirstSummary ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 text-sm">
            <p className="font-medium text-foreground">No summary yet</p>
            <p className="text-muted-foreground">Generate a concise status snapshot for this surface.</p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={startGeneration}
            disabled={!selector || generateMutation.isPending}
          >
            {generateMutation.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {generateMutation.isPending ? "Generating..." : "Generate summary"}
          </Button>
        </div>
      ) : null}

      {latestDocument ? (
        <div className="space-y-4">
          <MarkdownBody className="text-sm leading-7 text-foreground">
            {displayedBody}
          </MarkdownBody>

          <div className="flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span className="flex flex-wrap items-center gap-x-2">
              {writtenAt ? <span title={formatDateTime(writtenAt)}>Updated {relativeTime(writtenAt)}</span> : null}
              {authorId ? <span>{translateUiLiteral("Written by")}{" "}
                <Link className="underline" to={`/agents/${authorId}/overview`}>
                  {authorLabel}
                </Link>
              </span> : null}
            </span>

            {revisions.length > 1 ? (
              <Select
                value={revisionSelectValue}
                onValueChange={(value) => {
                  setSelectedRevisionId(value === LATEST_REVISION_SELECT_VALUE ? null : value);
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="h-auto border-0 bg-transparent p-0 text-xs shadow-none hover:text-foreground focus-visible:ring-0"
                  aria-label="Select summary revision"
                  title={historicalRevision ? revisionOptionLabel(historicalRevision) : latestSelectLabel}
                >
                  <SelectValue>
                    <History className="size-3.5" aria-hidden="true" />
                    <span>{translateUiLiteral("{{value1}} revisions", [String(revisions.length)])}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="end" position="popper">
                  <SelectItem value={LATEST_REVISION_SELECT_VALUE} className="text-xs">
                    {latestSelectLabel}
                  </SelectItem>
                  {historicalRevisionOptions.length > 0 ? <SelectSeparator /> : null}
                  {historicalRevisionOptions.map((revision) => (
                    <SelectItem
                      key={revision.id}
                      value={revision.id}
                      className="text-xs"
                      title={formatDateTime(revision.createdAt)}
                    >
                      {revisionOptionLabel(revision)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
