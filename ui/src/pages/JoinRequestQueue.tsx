import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus2 } from "lucide-react";
import { accessApi } from "@/api/access";
import { describeError } from "@/api/errors";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useToast } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";
import { useTranslation } from "@/i18n";

/** OpenAI: Keep the decision and its feedback together on the request being reviewed. */
function JoinRequestActions({ companyId, requestId }: { companyId: string; requestId: string }) {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const decision = useMutation({
    mutationFn: (action: "approve" | "reject") => action === "approve"
      ? accessApi.approveJoinRequest(companyId, requestId)
      : accessApi.rejectJoinRequest(companyId, requestId),
    onSuccess: async (_, action) => {
      // OpenAI: A decision moves the request between filters and changes the inbox count.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.access.joinRequestLists(companyId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sidebarBadges(companyId) }),
        ...(action === "approve" ? [
          queryClient.invalidateQueries({ queryKey: queryKeys.access.companyMembers(companyId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.access.companyUserDirectory(companyId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.agents.list(companyId) }),
        ] : []),
      ]);
      pushToast({
        title: action === "approve"
          ? t("pages.joinRequestQueue.approvedToast", { defaultValue: "Join request approved" })
          : t("pages.joinRequestQueue.rejectedToast", { defaultValue: "Join request rejected" }),
        tone: "success",
      });
    },
  });
  const errorMessage = decision.error
    ? describeError(decision.error, { translate: translateUiLiteral }).body
    : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => decision.mutate("reject")} disabled={decision.isPending}>
          {t("pages.joinRequestQueue.reject", { defaultValue: "Reject" })}
        </Button>
        <Button onClick={() => decision.mutate("approve")} disabled={decision.isPending}>
          {t("pages.joinRequestQueue.approve", { defaultValue: "Approve" })}
        </Button>
      </div>
      {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
    </div>
  );
}

/** OpenAI: List the selected organization's join requests and available decisions. */
export function JoinRequestQueue() {
  const { t } = useTranslation();
  const { selectedCompany, selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [status, setStatus] = useState<"pending_approval" | "approved" | "rejected">("pending_approval");
  const [requestType, setRequestType] = useState<"all" | "human" | "agent">("all");

  useEffect(() => {
    setBreadcrumbs([
      { label: selectedCompany?.name ?? "Organization", href: "/dashboard" },
      { label: "Inbox", href: "/inbox" },
      { label: "Join Requests" },
    ]);
  }, [selectedCompany?.name, setBreadcrumbs, t]);

  const requestsQuery = useQuery({
    queryKey: queryKeys.access.joinRequests(selectedCompanyId ?? "", `${status}:${requestType}`),
    queryFn: () =>
      accessApi.listJoinRequests(
        selectedCompanyId!,
        status,
        requestType === "all" ? undefined : requestType,
      ),
    enabled: !!selectedCompanyId,
  });
  const requestsView = useQueryView(requestsQuery);

  if (!selectedCompanyId) {
    return <div className="text-sm text-muted-foreground">{t("pages.joinRequestQueue.selectCompany", { defaultValue: "Select an organization to review join requests." })}</div>;
  }

  if (requestsQuery.isLoading || requestsView.kind === "reconnecting") {
    return <div className="text-sm text-muted-foreground">Loading join requests…</div>;
  }

  if (requestsView.kind === "error") {
    if (requestsView.errorKind === "forbidden") {
      return (
        <div className="text-sm text-destructive">
          You do not have permission to review join requests for this organization.
        </div>
      );
    }
    return (
      <QueryErrorState
        size="page"
        error={requestsQuery.error}
        action="load join requests"
        onRetry={requestsView.retry}
        retrying={requestsView.isFetching}
      />
    );
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <UserPlus2 className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">{t("pages.joinRequestQueue.title", { defaultValue: "Join Request Queue" })}</h1>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("pages.joinRequestQueue.description", { defaultValue: "Review human and agent join requests outside the mixed inbox feed. This queue uses the same approval mutations as the inline inbox cards." })}
        </p>
      </div>

      <Card className="flex-row flex-wrap gap-3 p-4">
        <label className="space-y-2 text-sm">
          <span className="font-medium">{t("pages.joinRequestQueue.statusFilterLabel", { defaultValue: "Status" })}</span>
          <select
            className="rounded-md border border-border bg-background px-3 py-2"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as "pending_approval" | "approved" | "rejected")
            }
          >
            <option value="pending_approval">{t("pages.joinRequestQueue.pendingApproval", { defaultValue: "Pending approval" })}</option>
            <option value="approved">{t("pages.joinRequestQueue.approved", { defaultValue: "Approved" })}</option>
            <option value="rejected">{t("pages.joinRequestQueue.rejected", { defaultValue: "Rejected" })}</option>
          </select>
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">{t("pages.joinRequestQueue.requestTypeLabel", { defaultValue: "Request type" })}</span>
          <select
            className="rounded-md border border-border bg-background px-3 py-2"
            value={requestType}
            onChange={(event) =>
              setRequestType(event.target.value as "all" | "human" | "agent")
            }
          >
            <option value="all">{t("pages.joinRequestQueue.all", { defaultValue: "All" })}</option>
            <option value="human">{t("pages.joinRequestQueue.human", { defaultValue: "Human" })}</option>
            <option value="agent">{t("pages.joinRequestQueue.agent", { defaultValue: "Agent" })}</option>
          </select>
        </label>
      </Card>

      <div className="space-y-4">
        {(requestsQuery.data ?? []).length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-8 text-sm text-muted-foreground">
            {t("pages.joinRequestQueue.emptyState", { defaultValue: "No join requests match the current filters." })}
          </div>
        ) : (
          requestsQuery.data!.map((request) => (
            <Card key={request.id} className="block p-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={request.status === "pending_approval" ? "secondary" : request.status === "approved" ? "outline" : "destructive"}>
                      {translateUiLiteral(request.status.replace("_", " "))}
                    </Badge>
                    <Badge variant="outline">{translateUiLiteral(request.requestType)}</Badge>
                    {request.adapterType ? <Badge variant="outline">{request.adapterType}</Badge> : null}
                  </div>
                  <div>
                    <div className="text-base font-medium">
                      {request.requestType === "human"
                        ? request.requesterUser?.name || request.requestEmailSnapshot || request.requestingUserId || t("pages.joinRequestQueue.unknownHumanRequester", { defaultValue: "Unknown human requester" })
                        : request.agentName || t("pages.joinRequestQueue.unknownAgentRequester", { defaultValue: "Unknown agent requester" })}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {request.requestType === "human"
                        ? request.requesterUser?.email || request.requestEmailSnapshot || request.requestingUserId
                        : request.capabilities || request.requestIp}
                    </div>
                  </div>
                </div>

                {request.status === "pending_approval" ? (
                  <JoinRequestActions companyId={selectedCompanyId} requestId={request.id} />
                ) : null}
              </div>

              <div className="mt-4 grid gap-3 text-sm text-muted-foreground md:grid-cols-2">
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <div className="text-xs font-medium uppercase tracking-wide">{t("pages.joinRequestQueue.inviteContext", { defaultValue: "Invite context" })}</div>
                  <div className="mt-2">
                    {request.invite
                      ? request.invite.humanRole
                        ? t("pages.joinRequestQueue.inviteSummaryWithRole", {
                            defaultValue: "{{allowedJoinTypes}} join invite • default role {{humanRole}}",
                            allowedJoinTypes: request.invite.allowedJoinTypes,
                            humanRole: request.invite.humanRole,
                          })
                        : t("pages.joinRequestQueue.inviteSummary", {
                            defaultValue: "{{allowedJoinTypes}} join invite",
                            allowedJoinTypes: request.invite.allowedJoinTypes,
                          })
                      : t("pages.joinRequestQueue.inviteMetadataUnavailable", { defaultValue: "Invite metadata unavailable" })}
                  </div>
                  {request.invite?.inviteMessage ? (
                    <div className="mt-2 text-foreground">{request.invite.inviteMessage}</div>
                  ) : null}
                </div>
                <div className="rounded-lg border border-border bg-background px-3 py-2">
                  <div className="text-xs font-medium uppercase tracking-wide">{t("pages.joinRequestQueue.requestDetails", { defaultValue: "Request details" })}</div>
                  <div className="mt-2">{t("pages.joinRequestQueue.submitted", { defaultValue: "Submitted" })} {new Date(request.createdAt).toLocaleString()}</div>
                  <div>{t("pages.joinRequestQueue.sourceIp", { defaultValue: "Source IP" })} {request.requestIp}</div>
                  {request.requestType === "agent" && request.capabilities ? <div>{request.capabilities}</div> : null}
                </div>
              </div>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
