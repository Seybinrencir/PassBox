import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { I18nProvider } from "./i18n/I18nProvider";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("isSecureContext", true);
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["tr-TR", "en"]);
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  fetchMock.mockReset();
});

function renderApp() {
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
}

it("sunucu çalışıyorsa bunu gösterir", async () => {
  renderApp();
  expect(await screen.findByText("Çalışıyor")).toBeDefined();
  expect(screen.getByText("Şifreli")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Yeniden dene" })).toBeNull();
});

it.each([
  ["yanıt gelmezse", () => fetchMock.mockRejectedValueOnce(new TypeError("ağ hatası"))],
  ["sağlıksızsa", () => fetchMock.mockResolvedValueOnce(new Response("{}", { status: 503 }))],
])("sunucu %s hata gösterir, yeniden deneyince düzelir", async (_name, breakServer) => {
  breakServer();
  renderApp();
  expect(await screen.findByText("Yanıt vermiyor")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
  expect(await screen.findByText("Çalışıyor")).toBeDefined();
});

it("HTTPS yoksa nedenini açıklar", async () => {
  vi.stubGlobal("isSecureContext", false);
  renderApp();
  await screen.findByText("Çalışıyor");
  expect(screen.getByText("Şifresiz")).toBeDefined();
  expect(screen.getByText(/https:\/\/ ile aç/)).toBeDefined();
});

it("seçilen dil bir sonraki açılışta da kalır", async () => {
  renderApp();
  await screen.findByText("Çalışıyor");
  fireEvent.change(screen.getByRole("combobox", { name: "Dil" }), { target: { value: "en" } });
  expect(screen.getByText("Running")).toBeDefined();
  expect(document.documentElement.lang).toBe("en");
  cleanup();
  renderApp();
  expect(await screen.findByText("Running")).toBeDefined();
});
