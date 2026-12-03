import { i18n } from "@/i18n";
import bundledDescriptions from "@/i18n/bundled-skill-descriptions.zh-CN.json";
import { describe, expect, it } from "vitest";
import { resolveSkillSummaryText, sanitizeSkillSummaryText } from "./company-skill-summary";

describe("company skill summary text", () => {
  it("drops stray YAML block scalar markers without rewriting other markdown", () => {
    expect(sanitizeSkillSummaryText(">")).toBeNull();
    expect(sanitizeSkillSummaryText("|")).toBeNull();
    expect(sanitizeSkillSummaryText("- Helpful summary")).toBe("- Helpful summary");
    expect(sanitizeSkillSummaryText("# Helpful summary")).toBe("# Helpful summary");
  });

  it("falls back to the skill key when requested and the summary is empty", () => {
    expect(resolveSkillSummaryText({
      name: "Humanizer",
      key: "content/humanizer",
      description: ">",
    }, { fallbackKey: true })).toBe("content/humanizer");

    expect(resolveSkillSummaryText({
      name: "humanizer",
      key: "humanizer",
      description: "|",
    }, { fallbackKey: true })).toBe("humanizer");
  });

  it("falls back from a stale tagline to a real description", () => {
    expect(resolveSkillSummaryText({
      tagline: ">",
      description: "Cleans up rough AI prose.",
      key: "content/humanizer",
      name: "Humanizer",
    })).toBe("Cleans up rough AI prose.");
  });
});

it("translates exact bundled descriptions only, keeping forks, edits and user taglines intact", async () => {
  const previous = i18n.language;
  try {
    await i18n.changeLanguage("zh-CN");
    for (const [key, entry] of Object.entries(bundledDescriptions)) {
      const skill = { key, sourceBadge: "paperclip", sourceLabel: "Paperclip bundled", description: entry.source };
      expect(resolveSkillSummaryText(skill)).toBe(entry["zh-CN"]);
      expect(resolveSkillSummaryText({ ...skill, description: entry.source + " Edited." })).toBe(entry.source + " Edited.");
      expect(resolveSkillSummaryText({ ...skill, forkedFromSkillId: "original" })).toBe(entry.source);
      expect(resolveSkillSummaryText({ ...skill, key: "user/first-task" })).toBe(entry.source);
      expect(resolveSkillSummaryText({ ...skill, sourceBadge: "local" })).toBe(entry.source);
      expect(resolveSkillSummaryText({ ...skill, tagline: entry.source })).toBe(entry.source);
    }
    await i18n.changeLanguage("en");
    const [key, entry] = Object.entries(bundledDescriptions)[0];
    expect(resolveSkillSummaryText({ key, sourceBadge: "paperclip", sourceLabel: "Paperclip bundled", description: entry.source })).toBe(entry.source);
  } finally {
    await i18n.changeLanguage(previous);
  }
});
