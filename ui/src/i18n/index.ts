import i18n, { type InitOptions, type TOptions } from "i18next";
import { initReactI18next, useTranslation as useReactI18nextTranslation } from "react-i18next";

import { DEFAULT_LOCALE, i18nextResources, supportedLocales } from "./locales";

export const LOCALE_STORAGE_KEY = "paperclip.locale";
const boardLocales = ["en", "zh-CN"];

/** Match browser language tags to the complete catalogs offered by the board. */
function matchBoardLocale(candidate: string): string | null {
  const [language, ...subtags] = candidate.toLowerCase().replaceAll("_", "-").split("-");
  if (language === "en") return "en";
  if (language !== "zh") return null;
  if (subtags.includes("hans")) return "zh-CN";
  if (subtags.some((tag) => ["hant", "tw", "hk", "mo"].includes(tag))) return null;
  return "zh-CN";
}

export function applyDocumentLocale(locale: string) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = ["ar", "fa", "he", "ur"].includes(locale.split("-")[0]) ? "rtl" : "ltr";
}

/** Prefer a saved selection, then the first supported browser language. */
export function resolveInitialLocale(): string {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const persisted = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (persisted && boardLocales.includes(persisted)) return persisted;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  for (const candidate of [...(window.navigator.languages ?? []), window.navigator.language]) {
    if (!candidate) continue;
    const match = matchBoardLocale(candidate);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}

const initialLocale = resolveInitialLocale();

const i18nextOptions: InitOptions = {
  resources: i18nextResources,
  lng: initialLocale,
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: supportedLocales,
  defaultNS: "translation",
  interpolation: { escapeValue: false },
  returnObjects: false,
  initAsync: false,
};

void i18n.use(initReactI18next).init(i18nextOptions).catch((error: unknown) => {
  console.error("Failed to initialize i18next", error);
});
applyDocumentLocale(initialLocale);
i18n.on("languageChanged", applyDocumentLocale);

export function t(key: string, options: TOptions = {}) {
  return i18n.t(key, options);
}

export function setLocale(locale: string) {
  if (!boardLocales.includes(locale)) return;
  void i18n.changeLanguage(locale);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage failures.
  }
}

export const useTranslation = useReactI18nextTranslation;
export { boardLocales, i18n, supportedLocales };
