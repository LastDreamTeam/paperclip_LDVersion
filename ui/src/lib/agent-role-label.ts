import { AGENT_ROLE_LABELS } from "@paperclipai/shared";
import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";

export function agentRoleLabel(role: string): string {
  return Object.hasOwn(AGENT_ROLE_LABELS, role)
    ? translateUiLiteral(AGENT_ROLE_LABELS[role as keyof typeof AGENT_ROLE_LABELS])
    : role;
}
