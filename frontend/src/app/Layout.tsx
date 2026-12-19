import { Outlet } from "react-router";

import { useI18n } from "../i18n/context";
import { languages } from "../i18n/messages";

const languageNames = { tr: "Türkçe", en: "English" };

export function Layout() {
  const { language, setLanguage, t } = useI18n();

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <header className="flex items-center gap-3">
        <img src="/favicon.svg" alt="" width={40} height={40} />
        <div>
          <p className="text-lg leading-tight font-semibold">PassBox</p>
          <p className="text-sm text-muted">{t("app.tagline")}</p>
        </div>
      </header>

      <main className="flex-1 py-10">
        <Outlet />
      </main>

      <footer className="flex gap-4 text-sm" role="group" aria-label={t("language.label")}>
        {languages.map((code) => (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={code === language}
            onClick={() => {
              setLanguage(code);
            }}
            className="cursor-pointer py-1 text-muted underline-offset-4 hover:text-ink aria-pressed:text-ink aria-pressed:underline"
          >
            {languageNames[code]}
          </button>
        ))}
      </footer>
    </div>
  );
}
