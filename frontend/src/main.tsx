import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";

import { routes } from "./app/routes";
import { I18nProvider } from "./i18n/I18nProvider";

const root = document.getElementById("root");
if (!root) throw new Error("index.html içinde #root yok.");

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <RouterProvider router={createBrowserRouter(routes)} />
    </I18nProvider>
  </StrictMode>,
);
