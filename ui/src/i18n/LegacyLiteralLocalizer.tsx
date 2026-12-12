import { useTranslation } from "react-i18next";
import { i18n } from ".";
import { decodeJsxEntities } from "../../vite-jsx-entities";

import legacyZhCN from "./legacy-zh-CN.json";
import legacyZhCNOverrides from "./legacy-zh-CN.overrides.json";
import agentDisplay from "./agent-display.zh-CN.json";
import boardDisplay from "./board-display.zh-CN.json";
import displayCopy from "./display-copy.zh-CN.json";
import connectorDescriptions from "./connector-descriptions.zh-CN.json";
import globalDisplay from "./global-display.zh-CN.json";
import inboxDisplay from "./inbox-display.zh-CN.json";
import settingsDisplay from "./settings-display.zh-CN.json";
import workDisplay from "./work-display.zh-CN.json";
import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";

type LegacyTranslations = Record<string, string>;
function collectKeyedTranslations(
  english: unknown,
  chinese: unknown,
  output: Record<string, string> = {},
) {
  if (typeof english === "string" && typeof chinese === "string") {
    output[english] = chinese;
    return output;
  }
  if (english && chinese && typeof english === "object" && typeof chinese === "object") {
    for (const key of Object.keys(english)) {
      // Context-specific labels such as "Active" apply only at their keyed call sites.
      if (key === "boardCopy") continue;
      collectKeyedTranslations(
        (english as Record<string, unknown>)[key],
        (chinese as Record<string, unknown>)[key],
        output,
      );
    }
  }
  return output;
}

const translations = {
  ...collectKeyedTranslations(en, zhCN),
  ...(legacyZhCN as LegacyTranslations),
  ...(legacyZhCNOverrides as LegacyTranslations),
  ...displayCopy,
  ...connectorDescriptions,
  ...boardDisplay,
  ...agentDisplay,
  ...globalDisplay,
  ...inboxDisplay,
  ...settingsDisplay,
  ...workDisplay,
};

// Match source templates before interpolating any user content.
const exactTranslations = new Map<string, string>();
for (const [source, translation] of Object.entries(translations)) {
  const key = source.trim().replace(/\s+/g, " ");
  exactTranslations.set(key, translation);
  if (key.includes("&")) exactTranslations.set(decodeJsxEntities(key), translation);
}

/** Resolve a static UI literal while preserving spaces around inline elements. */
export function translateLegacyLiteral(source: string) {
  const key = source.trim().replace(/\s+/g, " ");
  const result = exactTranslations.get(key);
  if (result === undefined) return null;
  return source.slice(0, source.length - source.trimStart().length)
    + result + source.slice(source.trimEnd().length);
}

/** Substitute opaque values only after choosing the displayed language. */
export function translateUiLiteral(source: string, values?: readonly string[], pluralSuffixes?: readonly number[]) {
  const isChinese = (i18n.resolvedLanguage ?? i18n.language) === "zh-CN";
  const translation = isChinese ? translateLegacyLiteral(source) : null;
  const text = translation ?? source;
  if (!values?.length) return text;
  return text.replace(/{{value(\d+)}}/g, (placeholder, index: string) =>
    translation && pluralSuffixes?.includes(Number(index)) ? "" : values[Number(index) - 1] ?? placeholder);
}

export function useUiLiteralLocale() {
  useTranslation();
}

// The value remains English for filters, routes, callbacks and serialized data.
// Only the original object can supply a translated value at a display read.
const displaySources = new WeakMap<object, Map<PropertyKey, string>>();

export function registerUiDisplay<T extends object>(object: T, keys: readonly (keyof T)[]): T {
  const literals = new Map<PropertyKey, string>();
  for (const key of keys) {
    const value = object[key];
    if (typeof value === "string") literals.set(key, value);
  }
  displaySources.set(object, literals);
  return object;
}

/** A built-in label and a user name can coincide even in English. */
export function hasUiDisplaySource<T extends object, K extends keyof T>(object: T, key: K): boolean {
  return typeof object[key] === "string" && displaySources.get(object)?.get(key) === object[key];
}

export function readUiDisplay<T extends object, K extends keyof T>(object: T, key: K): T[K] | string {
  const value = object[key];
  if (typeof value === "string" && displaySources.get(object)?.get(key) === value) {
    return translateUiLiteral(value);
  }
  return value;
}
