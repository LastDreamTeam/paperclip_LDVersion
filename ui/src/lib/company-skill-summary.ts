import { i18n } from "@/i18n";
import bundledDescriptions from "@/i18n/bundled-skill-descriptions.zh-CN.json";

type SkillSummaryInput = {
  tagline?: string | null;
  description?: string | null;
  key?: string | null;
  name?: string | null;
  sourceBadge?: string | null;
  sourceLabel?: string | null;
  forkedFrom?: boolean;
  forkedFromSkillId?: string | null;
};

// Match both the package identity and its exact published description. An
// edited description, an identically named local skill, or a fork stays verbatim.
export function bundledSkillDisplayDescription(skill: SkillSummaryInput) {
  const { description, key } = skill;
  if (i18n.resolvedLanguage !== "zh-CN" || !key || skill.forkedFrom || skill.forkedFromSkillId
    || skill.sourceBadge !== "paperclip" || skill.sourceLabel !== "Paperclip bundled"
    || !Object.hasOwn(bundledDescriptions, key)) return description;
  const entry = bundledDescriptions[key as keyof typeof bundledDescriptions];
  return description === entry.source ? entry["zh-CN"] : description;
}

function isStaleYamlBlockScalarIndicator(raw: string) {
  return /^[>|][+-]?$/.test(raw.trim());
}

export function sanitizeSkillSummaryText(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").trim();
  if (isStaleYamlBlockScalarIndicator(cleaned)) return null;
  return cleaned.length > 0 ? cleaned : null;
}

export function resolveSkillSummaryText(
  skill: SkillSummaryInput,
  options: { fallbackKey?: boolean } = {},
): string | null {
  const summary = sanitizeSkillSummaryText(skill.tagline) ?? sanitizeSkillSummaryText(bundledSkillDisplayDescription(skill));
  if (summary) return summary;

  if (options.fallbackKey) {
    const fallbackKey = skill.key?.trim();
    if (fallbackKey) return fallbackKey;
  }

  return null;
}
