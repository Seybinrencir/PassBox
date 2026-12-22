// First, because nothing may start a worker before it.
import "./trustedTypes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { SessionProvider } from "./features/auth/SessionProvider";
import { I18nProvider } from "./i18n/I18nProvider";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("There is no #root in index.html.");

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <SessionProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </SessionProvider>
    </I18nProvider>
  </StrictMode>,
);
