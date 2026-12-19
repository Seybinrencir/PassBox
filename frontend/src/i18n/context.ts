import { createContext, use } from "react";

import type { Language, MessageKey } from "./messages";

export interface I18n {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: MessageKey) => string;
}

export const I18nContext = createContext<I18n | null>(null);

export function useI18n(): I18n {
  const i18n = use(I18nContext);
  if (!i18n) throw new Error("useI18n yalnızca I18nProvider içinde kullanılabilir.");
  return i18n;
}
