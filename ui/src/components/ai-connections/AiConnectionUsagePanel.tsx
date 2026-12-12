import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import { useMutation } from "@tanstack/react-query";
import type { AiConnectionUsage, AiConnectionUsageLimit, AiManagedConnectionSummary } from "@paperclipai/shared";
import { supportsAiConnectionUsage } from "@paperclipai/shared";
import { aiConnectionsApi } from "@/api/ai-connections";
import { describeError } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { QuotaBar } from "@/components/QuotaBar";
import { formatDateTime, formatNumber } from "@/lib/utils";

const usageNumber = (value: number) => formatNumber(value, { maximumFractionDigits: 20 });
const amount = (value: number, unit: string | null) => unit === "USD"
  ? formatNumber(value, { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 20 })
  : `${usageNumber(value)}${unit ? ` ${unit}` : ""}`;

function limitLabel(window: AiConnectionUsageLimit) {
  const label = window.label.replace(/\b(\d+(?:\.\d+)?) hour limit\b/i, "$1h").replace(/\bweekly limit\b/i, "Weekly");
  if (window.windowDurationSeconds == null) return label;
  const hours = window.windowDurationSeconds / 3600;
  const period = hours === 168 ? "Weekly" : `${usageNumber(hours)}h`;
  if (/\b(?:Primary|Secondary)$/.test(label)) return `${label} · ${period}`;
  if ((hours === 168 && /weekly/i.test(label)) || label.split(/[\s·()]+/).includes(period)) return label;
  return `${label} · ${period}`;
}

function limitValue(window: AiConnectionUsageLimit) {
  if (window.used === 0 && window.limit === 0) return translateUiLiteral("{{value1}} cap", [String(amount(window.limit, window.unit))]);
  if (window.used != null && window.limit != null) return translateUiLiteral("{{value1}} / {{value2}} used", [String(amount(window.used, window.unit)), String(amount(window.limit, window.unit))]);
  if (window.usedPercent != null) return translateUiLiteral("{{value1}}% used", [String(usageNumber(window.usedPercent))]);
  if (window.used != null) return translateUiLiteral("{{value1}} used", [String(amount(window.used, window.unit))]);
  if (window.remainingPercent != null) return translateUiLiteral("{{value1}}% left", [String(usageNumber(window.remainingPercent))]);
  return translateUiLiteral("Not reported");
}

function limitDetails(window: AiConnectionUsageLimit) {
  const details: string[] = [];
  if (window.allowed === false) details.push(translateUiLiteral("Blocked"));
  else if (window.limitReached === true) details.push(translateUiLiteral("Limit reached"));
  if (window.allowed === true && (window.limitReached === true || window.usedPercent == null)) details.push(translateUiLiteral("Usage allowed"));
  if (window.used == null || window.limit == null) {
    if (window.remaining != null) details.push(translateUiLiteral("{{value1}} left", [String(amount(window.remaining, window.unit))]));
    if (window.limit != null) details.push(translateUiLiteral("{{value1}} cap", [String(amount(window.limit, window.unit))]));
  }
  if (window.resetsAt) details.push(translateUiLiteral("Resets {{value1}}", [formatDateTime(window.resetsAt, { includeYear: false })]));
  else if (window.resetInterval) details.push(translateUiLiteral("Resets {{value1}}", [String(window.resetInterval)]));
  return details.join(" · ");
}

function overageSummary(usage: AiConnectionUsage) {
  const overage = usage.overage!;
  const details = [overage.available === true ? translateUiLiteral("Available")
    : overage.enabled === false ? translateUiLiteral("Off")
    : overage.available === false ? (overage.enabled === true ? translateUiLiteral("On · Unavailable") : translateUiLiteral("Unavailable"))
    : overage.enabled === true ? translateUiLiteral("On · Availability unknown") : translateUiLiteral("Not reported")];
  if (overage.unlimited === true) details.push(translateUiLiteral("Unlimited"));
  else if (overage.balance != null && (overage.balance !== 0 || overage.enabled !== false)) details.push(amount(overage.balance, overage.unit));
  if (overage.remaining != null && (overage.remaining !== 0 || overage.enabled !== false)
    && !usage.limits.some((window) => window.scope === "overage" && window.remaining === overage.remaining && window.unit === overage.unit)) {
    details.push(translateUiLiteral("{{value1}} left", [String(amount(overage.remaining, overage.unit))]));
  }
  return details.join(" · ");
}

function usageError(usage: AiConnectionUsage) {
  switch (usage.errorCode) {
    case "authentication_required": return translateUiLiteral("Sign in again to check usage.");
    case "permission_denied": return translateUiLiteral("Usage access denied.");
    case "rate_limited": return translateUiLiteral("Too many checks. Try again later.");
    case "provider_unavailable": return translateUiLiteral("Provider unavailable. Try again.");
    case "invalid_response": return translateUiLiteral("Couldn’t read usage. Try again.");
    case "connection_unavailable": return translateUiLiteral("Reconnect to check usage.");
    case "unsupported": return translateUiLiteral("Usage unavailable.");
    default: return usage.message ?? translateUiLiteral("Usage unavailable.");
  }
}

export function AiConnectionUsagePanel({ account, observation, cachedOnly = false }: { account: AiManagedConnectionSummary; observation?: AiConnectionUsage; cachedOnly?: boolean }) {
  const probe = useMutation({
    mutationFn: () => aiConnectionsApi.probeUsage(account.companyId, account.id, account.grantId),
  });
  const supported = supportsAiConnectionUsage(account.provider, account.method);
  const usage = cachedOnly ? observation : probe.isSuccess ? probe.data : undefined;
  return (
    <section aria-label="Account usage limits" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Usage</h3>
        {supported && !cachedOnly && <Button variant="outline" size="sm" disabled={probe.isPending || account.status !== "connected"} onClick={() => probe.mutate()}>
          {probe.isPending ? "Checking…" : usage?.status === "ok" ? "Refresh" : "Check usage"}
        </Button>}
      </div>
      {cachedOnly && !usage && <p className="text-xs text-muted-foreground">Usage not observed.</p>}
      {!supported && <p className="text-xs text-muted-foreground">Unavailable for this sign-in method.</p>}
      {probe.error && <p role="alert" className="text-sm text-destructive">{describeError(probe.error).body}</p>}
      {usage && usage.status !== "ok" && <p role={usage.status === "unsupported" ? "status" : "alert"} className="text-sm text-muted-foreground">{usageError(usage)}</p>}
      {usage?.status === "ok" && (
        <div className="space-y-3" aria-live="polite">
          {usage.limits.length === 0 && <p className="text-xs text-muted-foreground">Usage not reported.</p>}
          {usage.limits.map((window) => {
            const details = limitDetails(window);
            return <div key={window.id} className="space-y-1.5">
              {window.usedPercent != null ? <QuotaBar label={limitLabel(window)} percentUsed={window.usedPercent} leftLabel={limitValue(window)} />
                : <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{limitLabel(window)}</span>
                  <span className="font-mono">{limitValue(window)}</span>
                </div>}
              {details && <p className="text-xs text-muted-foreground">{details}</p>}
            </div>;
          })}
          {usage.overage && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">Overage</span>
            <span className="font-mono">{overageSummary(usage)}</span>
          </div>}
          <p className="text-xs text-muted-foreground">Updated <time className="font-mono" dateTime={usage.checkedAt} title={formatDateTime(usage.checkedAt)}>{formatDateTime(usage.checkedAt, { includeYear: false })}</time>{usage.planType ? ` · ${usage.planType}` : ""}</p>
        </div>
      )}
    </section>
  );
}
