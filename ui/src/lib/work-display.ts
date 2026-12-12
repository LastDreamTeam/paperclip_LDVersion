import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";

/** Match the UI-owned sentence first. Names, task references, paths and tool output are opaque. */
export function workText(parts: TemplateStringsArray, ...values: unknown[]) {
  const source = parts.reduce((text, part, index) => text + `{{value${index}}}` + part);
  return translateUiLiteral(source, values.map(String));
}

/** Display an execution state, keeping enum values untouched in filters, payloads and history. */
export function workState(status: string) {
  const label = status.replaceAll("_", " ");
  return translateUiLiteral(label);
}

export function workCountSummary(commands: number, tools: number) {
  const parts: string[] = [];
  if (commands > 0) parts.push(commands === 1 ? workText`ran ${commands} command` : workText`ran ${commands} commands`);
  if (tools > 0) parts.push(tools === 1 ? workText`called ${tools} tool` : workText`called ${tools} tools`);
  return parts.length ? parts.join(", ") : null;
}

/** English plurals are part of the source, not values passed through to Chinese. */
export function durationWords(seconds: number) {
  if (seconds < 60) return seconds === 1 ? workText`${seconds} second` : workText`${seconds} seconds`;
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (hours) parts.push(hours === 1 ? workText`${hours} hour` : workText`${hours} hours`);
  if (minutes) parts.push(minutes === 1 ? workText`${minutes} minute` : workText`${minutes} minutes`);
  return parts.join(" ");
}
