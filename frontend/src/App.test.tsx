import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "./api/account";
import { ApiError } from "./api/client";
import { App } from "./App";
import { SessionProvider } from "./features/auth/SessionProvider";
import { checkEncryption } from "./features/status/encryptionCheck";
import { I18nProvider } from "./i18n/I18nProvider";

vi.mock("./api/account");
vi.mock("./features/status/encryptionCheck");
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("isSecureContext", true);
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["tr-TR", "en"]);
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  vi.mocked(checkEncryption).mockResolvedValue(0.934);
  vi.mocked(api.getAccount).mockRejectedValue(new ApiError("not_authenticated", 401));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  fetchMock.mockReset();
});

function renderApp(path = "/status") {
  render(
    <I18nProvider>
      <SessionProvider>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </SessionProvider>
    </I18nProvider>,
  );
}

it.each(["/", "/login", "/some/old/link"])("shows the login page on %s", async (path) => {
  renderApp(path);
  expect(await screen.findByRole("heading", { name: "Giriş yap" })).toBeDefined();
});

it("offers to try again if the server cannot be reached", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(new ApiError("network"));
  renderApp("/");
  fireEvent.click(await screen.findByRole("button", { name: "Yeniden dene" }));
  expect(await screen.findByRole("heading", { name: "Giriş yap" })).toBeDefined();
});

it("asks for the password again if the session is still open", async () => {
  const account = { email: "ayse@example.com" } as api.Account;
  vi.mocked(api.getAccount).mockResolvedValue(account);
  renderApp("/");
  expect(await screen.findByText(/ayse@example.com olarak giriş yaptın/)).toBeDefined();
  expect(screen.getByRole("button", { name: "Kilidi aç" })).toBeDefined();
});

it("shows that the server is running", async () => {
  renderApp();
  expect(await screen.findByText("Çalışıyor")).toBeDefined();
  expect(screen.getByText("Şifreli")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Yeniden dene" })).toBeNull();
});

it.each([
  ["does not answer", () => fetchMock.mockRejectedValueOnce(new TypeError("network error"))],
  ["is unhealthy", () => fetchMock.mockResolvedValueOnce(new Response("{}", { status: 503 }))],
])("shows an error if the server %s, and recovers on retry", async (_name, breakServer) => {
  breakServer();
  renderApp();
  expect(await screen.findByText("Yanıt vermiyor")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
  expect(await screen.findByText("Çalışıyor")).toBeDefined();
});

it("explains the problem if there is no HTTPS", async () => {
  vi.stubGlobal("isSecureContext", false);
  renderApp();
  await screen.findByText("Çalışıyor");
  expect(screen.getByText("Şifresiz")).toBeDefined();
  expect(screen.getByText(/https:\/\/ ile aç/)).toBeDefined();
});

it("shows the unlock time if encryption works on this device", async () => {
  renderApp();
  expect(await screen.findByText("Bu cihazda çalışıyor")).toBeDefined();
  expect(screen.getByText(/^0,93/)).toBeDefined();
});

it("shows that encryption does not work on this device", async () => {
  vi.mocked(checkEncryption).mockRejectedValue(new Error("out of memory"));
  renderApp();
  expect(await screen.findByText("Bu cihazda çalışmıyor")).toBeDefined();
  expect(screen.queryByText("Kilit açma süresi")).toBeNull();
});

it("keeps the chosen language the next time it opens", async () => {
  renderApp();
  await screen.findByText("Çalışıyor");
  fireEvent.change(screen.getByRole("combobox", { name: "Dil" }), { target: { value: "en" } });
  expect(screen.getByText("Running")).toBeDefined();
  expect(document.documentElement.lang).toBe("en");
  cleanup();
  renderApp();
  expect(await screen.findByText("Running")).toBeDefined();
});
