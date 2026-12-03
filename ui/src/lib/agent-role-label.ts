import { i18n } from "@/i18n";
import { AGENT_ROLE_LABELS } from "@paperclipai/shared";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";

export function agentRoleLabel(role: string, originalLabel?: string): string {
  if (originalLabel !== undefined && i18n.resolvedLanguage !== "zh-CN") return originalLabel;
  return Object.hasOwn(AGENT_ROLE_LABELS, role)
    ? translateUiLiteral(AGENT_ROLE_LABELS[role as keyof typeof AGENT_ROLE_LABELS])
    : role;
}
