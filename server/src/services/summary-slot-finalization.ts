import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { summarySlots } from "@paperclipai/db";

const STOPPED_GENERATION_STATUSES = new Set(["done", "cancelled", "blocked"]);

interface TerminalGenerationIssue {
  id: string;
  companyId: string;
  identifier: string | null;
  title: string;
  status: string;
}

export function summaryGenerationIssueFailureReason(issue: TerminalGenerationIssue) {
  if (!STOPPED_GENERATION_STATUSES.has(issue.status)) return null;
  const label = issue.identifier ? `${issue.identifier}: ${issue.title}` : issue.title;
  if (issue.status === "blocked") {
    return `Summary generation task ${label} is blocked before writing a summary. Open the task for details.`;
  }
  return issue.status === "cancelled"
    ? `Summary generation task ${label} was cancelled before writing a summary.`
    : `Summary generation task ${label} finished without writing a summary.`;
}

export async function finalizeSummarySlotsForTerminalIssue(
  dbOrTx: Pick<Db, "update">,
  issue: TerminalGenerationIssue,
) {
  const failureReason = summaryGenerationIssueFailureReason(issue);
  if (!failureReason) return [];

  return dbOrTx
    .update(summarySlots)
    .set({
      status: "failed",
      failureReason,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(summarySlots.companyId, issue.companyId),
        eq(summarySlots.generatingIssueId, issue.id),
        eq(summarySlots.status, "generating"),
      ),
    )
    .returning({ id: summarySlots.id });
}
