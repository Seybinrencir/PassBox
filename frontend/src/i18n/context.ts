import { createContext, use } from "react";
import type { Language, MessageKey } from "./messages";

interface I18n {
  language: Language;
  setLanguage: (language: Language) => void;
  /** `values` fill in the {placeholders} of the text. */
  t: (key: MessageKey, values?: Record<string, string>) => string;
}

export const I18nContext = createContext<I18n | null>(null);

export function useI18n(): I18n {
  const i18n = use(I18nContext);
  if (!i18n) throw new Error("useI18n must be called inside I18nProvider.");
  return i18n;
}
