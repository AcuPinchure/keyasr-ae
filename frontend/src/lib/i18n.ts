import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import en from "@/locales/en.json";
import zhTW from "@/locales/zh-TW.json";

import { setDayjsLocale } from "./format";

/**
 * i18n（LAYOUT §10 / DESIGN-SYSTEM §12）。
 *
 * - 主要語言 zh-TW，fallback 為 en
 * - 兩份語系檔 key 必須完全一致（缺 key 會在中文畫面裡渲染出一句英文）
 * - 切語言時一併切 dayjs locale 與 document.documentElement.lang
 */

export const SUPPORTED_LANGUAGES = ["zh-TW", "en"] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = "zh-TW";
export const LANGUAGE_STORAGE_KEY = "keyasr.language";

/** 語言選單顯示各語言的自稱。 */
export const LANGUAGE_LABELS: Record<Language, string> = {
  "zh-TW": "中文",
  en: "English",
};

export function isSupportedLanguage(value: string): value is Language {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

function readStoredLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored && isSupportedLanguage(stored)) return stored;
  } catch {
    /* localStorage 不可用：退回預設語言 */
  }
  return DEFAULT_LANGUAGE;
}

const initialLanguage = readStoredLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    "zh-TW": { translation: zhTW },
    en: { translation: en },
  },
  lng: initialLanguage,
  fallbackLng: "en",
  supportedLngs: [...SUPPORTED_LANGUAGES],
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** 切換語言：i18next + localStorage + dayjs + <html lang>。 */
export function changeLanguage(language: Language): void {
  void i18n.changeLanguage(language);
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    /* 忽略 */
  }
  applyLanguageSideEffects(language);
}

export function applyLanguageSideEffects(language: string): void {
  setDayjsLocale(language);
  if (typeof document !== "undefined") {
    document.documentElement.lang = language;
  }
}

applyLanguageSideEffects(initialLanguage);
i18n.on("languageChanged", applyLanguageSideEffects);

export default i18n;
