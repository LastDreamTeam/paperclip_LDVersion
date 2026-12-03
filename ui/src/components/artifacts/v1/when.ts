import { i18n } from "@/i18n";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";

const DAY = 86_400_000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** The Artifacts page's form: "4:05 PM" · "Yesterday" · "Monday" · "Sep 12". */
export function updatedLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
  const locale = i18n.resolvedLanguage || "en-US";
  if (days <= 0) return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return translateUiLiteral("Yesterday");
  if (days < 7) return date.toLocaleDateString(locale, { weekday: "long" });
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** The panel row's form: "Today" · "Yesterday" · "2D ago" · "July 23". */
export function panelDateLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);
  if (days <= 0) return translateUiLiteral("Today");
  if (days === 1) return translateUiLiteral("Yesterday");
  if (days < 7) return translateUiLiteral("{{value1}}D ago", [String(days)]);
  return date.toLocaleDateString(i18n.resolvedLanguage || "en-US", { month: "long", day: "numeric" });
}

export const countLabel = (count: number) =>
  translateUiLiteral(count === 1 ? "{{value1}} Artifact" : "{{value1}} Artifacts", [String(count)]);

export function sizeLabel(bytes: number | null | undefined): string | null {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
