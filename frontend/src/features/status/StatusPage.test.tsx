import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { routes } from "../../app/routes";
import { I18nProvider } from "../../i18n/I18nProvider";
import { saveLanguage } from "../../i18n/messages";

function open(path: string) {
  render(
    <I18nProvider>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </I18nProvider>,
  );
}

beforeEach(() => {
  saveLanguage("tr");
  vi.stubGlobal("isSecureContext", true);
});

afterEach(cleanup);

it("sunucu yanıt verince çalıştığını söyler", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));

  open("/");

  expect(await screen.findByText("Çalışıyor")).toBeDefined();
  expect(screen.getByText("Var")).toBeDefined();
});

it.each([
  ["503 dönerse", () => Promise.resolve(new Response("{}", { status: 503 }))],
  ["bağlantı kurulamazsa", () => Promise.reject(new TypeError("Failed to fetch"))],
])("sunucu %s bunu söyler ve yeniden denetir", async (_name, reply) => {
  const request = vi.fn(reply);
  vi.stubGlobal("fetch", request);

  open("/");
  await screen.findByText("Yanıt vermiyor");
  request.mockResolvedValue(new Response("{}", { status: 200 }));
  fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));

  expect(await screen.findByText("Çalışıyor")).toBeDefined();
});

it("HTTPS yoksa uyarır", async () => {
  vi.stubGlobal("isSecureContext", false);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));

  open("/");

  expect(await screen.findByText(/yalnızca HTTPS ile çalışır/)).toBeDefined();
});

it("dil değişince metinler ve sayfanın dili değişir", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));

  open("/");
  fireEvent.click(screen.getByRole("button", { name: "English" }));

  expect(await screen.findByText("Running")).toBeDefined();
  expect(document.documentElement.lang).toBe("en");
});

it("bilinmeyen adreste ana sayfaya yol gösterir", () => {
  open("/olmayan-sayfa");

  expect(screen.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeDefined();
  expect(screen.getByRole("link", { name: "Ana sayfaya dön" }).getAttribute("href")).toBe("/");
});
