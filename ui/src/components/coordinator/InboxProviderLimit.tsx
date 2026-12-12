import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import type { ReactNode } from "react";
import type { AttentionItem, AttentionProviderLimit } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";

function RetryStatus({ limit }: { limit: AttentionProviderLimit }) {
  if (limit.state === "needs_retry") return translateUiLiteral("Needs retry");
  if (limit.state === "retry_requested") return translateUiLiteral("Retry requested");
  return <>{translateUiLiteral(limit.retryAt ? "Retry scheduled for" : "Retry scheduled")}
    {limit.retryAt && <> <time dateTime={limit.retryAt}>{formatDateTime(limit.retryAt)}</time></>}
  </>;
}

/** This disclosure has no dismissal or retry action. Both belong to the child cards. */
export function InboxLimitCards({ items, renderCard }: {
  items: readonly AttentionItem[];
  renderCard: (item: AttentionItem) => ReactNode;
}) {
  const chains = items.filter(item => item.providerLimit?.grouping === "retry_chain" && item.relatedIssue);
  const taskCount = new Set(chains.map(item => item.relatedIssue!.id)).size;
  if (taskCount < 2) return items.map(renderCard);
  const grouped = new Set(chains);
  return items.map(item => {
    if (!grouped.has(item)) return renderCard(item);
    if (item !== chains[0]) return null;
    return <details key="usage-limits" className="coordinator-decision-card">
      <summary className="cursor-pointer font-medium">{translateUiLiteral("{{value1}} tasks hit usage limits", [String(taskCount)])}</summary>
      <div className="mt-3 space-y-3">{chains.map(renderCard)}</div>
    </details>;
  });
}

export function InboxProviderLimit({ item, evidence }: { item: AttentionItem; evidence: readonly AttentionItem[] }) {
  const state = item.providerLimit!;
  if (state.grouping === "retry_chain" && item.relatedIssue) {
    const task = item.relatedIssue;
    return <div className="space-y-2">
      <h2><Link to={task.href!}>{task.identifier} {task.title}</Link></h2>
      <p className="text-sm"><RetryStatus limit={state} /></p>
      <p className="text-sm text-muted-foreground">{translateUiLiteral(state.attempts === 1 ? "{{value1}} attempt" : "{{value1}} attempts", [String(state.attempts)])} · {state.resetAt
        ? <>Provider reset at <time dateTime={state.resetAt}>{formatDateTime(state.resetAt)}</time></>
        : "Reset time unknown"}</p>
      <div className="flex flex-wrap items-center gap-3">
        {state.state === "needs_retry" && <Button size="sm" asChild><Link to={task.href!}>Open task to retry</Link></Button>}
        <Link to={`/agents/${state.agentId}/runs/${state.runId}`} className="text-sm underline">{translateUiLiteral("{{value1}} run log", [state.agentName])}</Link>
      </div>
    </div>;
  }
  const members = [item, ...evidence].filter(member => member.providerLimit && member.relatedIssue);
  const tasks = [...new Map(members.map(member => [member.relatedIssue!.id, member])).values()];
  const manual = tasks.filter(task => task.providerLimit!.state === "needs_retry");
  const title = manual.length
    ? translateUiLiteral(manual.length === 1 ? "{{value1}} task needs a retry after the usage limit" : "{{value1}} tasks need a retry after the usage limit", [String(manual.length)])
    : translateUiLiteral(tasks.length === 1 ? "{{value1}} task paused by the provider usage limit" : "{{value1}} tasks paused by the provider usage limit", [String(tasks.length)]);
  const scheduled = tasks.filter(task => task.providerLimit!.state === "scheduled");
  const firstRetry = scheduled[0]?.providerLimit?.retryAt;
  const sharedRetryAt = firstRetry && scheduled.every(task => task.providerLimit!.retryAt === firstRetry) ? firstRetry : null;
  return <div className="space-y-3">
    <h2>{title}</h2>
    {state.resetAt && <p className="text-sm text-muted-foreground">Provider reset at <time dateTime={state.resetAt}>{formatDateTime(state.resetAt)}</time>.</p>}
    {scheduled.length > 0 && <p className="text-sm text-muted-foreground">{translateUiLiteral(scheduled.length === 1 ? "Retry scheduled for {{value1}} task" : "Retry scheduled for {{value1}} tasks", [String(scheduled.length)])}
      {sharedRetryAt && <> at <time dateTime={sharedRetryAt}>{formatDateTime(sharedRetryAt)}</time></>}.
    </p>}
    {!scheduled.length && !manual.length && <p className="text-sm text-muted-foreground">Retry requested. Waiting for work to resume.</p>}
    {manual.length > 0 && <p className="text-sm text-muted-foreground">Open the affected task to retry it when capacity is available.</p>}
    <details><summary className="cursor-pointer text-sm">{translateUiLiteral(tasks.length === 1 ? "View {{value1}} task" : "View {{value1}} tasks", [String(tasks.length)])}</summary>
      <ul className="mt-2 space-y-2">{tasks.map(member => {
        const task = member.relatedIssue!;
        const limit = member.providerLimit!;
        return <li key={task.id} className="flex flex-wrap items-center gap-2 text-sm">
          <Link to={task.href!} className="underline">{task.identifier} {task.title}</Link>
          <span>{limit.agentName} · <RetryStatus limit={limit} /></span>
          <Link to={`/agents/${limit.agentId}/runs/${limit.runId}`} className="underline">Run log</Link>
        </li>;
      })}</ul>
    </details>
    {manual.length === 1 && <Button size="sm" asChild><Link to={manual[0]!.relatedIssue!.href!}>Open task to retry</Link></Button>}
  </div>;
}
