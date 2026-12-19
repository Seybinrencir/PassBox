import { useEffect, useState, type ReactNode } from "react";
import { I18nContext } from "./context";
import { initialLanguage, messages, saveLanguage, type Language } from "./messages";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const value = {
    language,
    setLanguage: (next: Language) => {
      saveLanguage(next);
      setLanguage(next);
    },
    t: (key: keyof (typeof messages)[Language]) => messages[language][key],
  };
  return <I18nContext value={value}>{children}</I18nContext>;
}
