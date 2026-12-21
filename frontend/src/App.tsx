import { Link, Route, Routes } from "react-router";
import { RecoveryPage } from "./features/auth/RecoveryPage";
import { RegisterPage } from "./features/auth/RegisterPage";
import { StatusPage } from "./features/status/StatusPage";
import { Home } from "./Home";
import { useI18n } from "./i18n/context";
import { languages, type Language } from "./i18n/messages";

export function App() {
  const { language, setLanguage, t } = useI18n();

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6">
      <header className="flex items-center justify-between py-6">
        <Link to="/" className="flex items-center gap-2.5 text-lg font-semibold">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          PassBox
        </Link>
        <select
          aria-label={t("language.label")}
          value={language}
          onChange={(event) => {
            setLanguage(event.target.value as Language);
          }}
          className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
        >
          {Object.entries(languages).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </header>
      <main className="flex-1 pt-12 pb-16">
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/recover" element={<RecoveryPage />} />
          <Route path="/status" element={<StatusPage />} />
          {/* The vault has its own screens. Before it is unlocked, every one of them asks for it. */}
          <Route path="/*" element={<Home />} />
        </Routes>
      </main>
      <footer className="py-6 text-sm">
        <Link to="/status" className="text-muted hover:text-ink">
          {t("status.title")}
        </Link>
      </footer>
    </div>
  );
}
