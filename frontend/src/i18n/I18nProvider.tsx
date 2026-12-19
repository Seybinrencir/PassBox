import { type ReactNode, useEffect, useMemo, useState } from "react";

import { I18nContext } from "./context";
import { initialLanguage, type Language, type MessageKey, messages, saveLanguage } from "./messages";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);

  useEffect(() => {
    // Ekran okuyucular telaffuzu, tarayıcı da tirelemeyi buna göre seçer.
    document.documentElement.lang = language;
  }, [language]);

  const i18n = useMemo(
    () => ({
      language,
      setLanguage: (next: Language) => {
        saveLanguage(next);
        setLanguage(next);
      },
      t: (key: MessageKey) => messages[language][key],
    }),
    [language],
  );

  return <I18nContext value={i18n}>{children}</I18nContext>;
}
