import { describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { coordinatorRelativeLabel } from "./CoordinatorRelativeTime";
const now = Date.parse("2026-10-26T12:00:00Z");
describe("Coordinator message time", () => {
  it("uses the durable timestamp and handles clock skew without future ages", () => {
    expect(coordinatorRelativeLabel("2026-10-26T11:58:00Z", now)).toBe("2m ago");
    expect(coordinatorRelativeLabel("2026-10-26T10:00:00Z", now)).toBe("2h ago");
    expect(coordinatorRelativeLabel("2026-10-25T12:00:00Z", now)).toBe("1d ago");
    expect(coordinatorRelativeLabel("2026-10-26T12:01:00Z", now)).toBe("Just now");
  });
  it("does not invent a time for an invalid timestamp", () => expect(coordinatorRelativeLabel("invalid", now)).toBeNull());
});

it("formats chat timestamps in the selected language and keeps the same timestamp", async () => {
  const previous = i18n.language;
  try {
    await i18n.changeLanguage("zh-CN");
    expect(coordinatorRelativeLabel("2026-10-26T09:00:00Z", now)).toBe("3 小时前");
    await i18n.changeLanguage("en");
    expect(coordinatorRelativeLabel("2026-10-26T09:00:00Z", now)).toBe("3h ago");
  } finally {
    await i18n.changeLanguage(previous);
  }
});
