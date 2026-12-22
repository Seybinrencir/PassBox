import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { prepareAccount } from "./newAccount";
import type { PasswordChecker } from "./passwordCheck";
import { RegisterPage } from "./RegisterPage";
import type { SessionStore } from "./session";
import { SessionContext } from "./sessionContext";

vi.mock("../../api/account");
vi.mock("./newAccount");
const check = vi.hoisted(() => vi.fn<PasswordChecker["check"]>());
vi.mock("./passwordCheck", () => ({
  PasswordChecker: class {
    check = check;
    close = vi.fn();
  },
}));

const email = "ayse@example.com";
const password = "mavi kedi ekmek deniz";
const data = { vault_id: "vault" } as api.NewAccount;
const logIn = vi.fn<SessionStore["logIn"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["tr"]);
  vi.mocked(api.getInvitedEmail).mockResolvedValue(email);
  check.mockResolvedValue(null);
  vi.mocked(prepareAccount).mockResolvedValue({ recoveryKey: "ABCD-EFGH", data });
  logIn.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open(link = "/register#token") {
  render(
    <I18nProvider>
      <SessionContext value={{ logIn } as unknown as SessionStore}>
        <MemoryRouter initialEntries={[link]}>
          <Routes>
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/" element={null} />
          </Routes>
        </MemoryRouter>
      </SessionContext>
    </I18nProvider>,
  );
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function choosePassword(repeated = password) {
  await screen.findByText(new RegExp(email));
  type("Ana parola", password);
  type("Ana parola, tekrar", repeated);
  press("Devam et");
}

async function saveRecoveryKey() {
  await screen.findByText("ABCD-EFGH");
  fireEvent.click(screen.getByRole("checkbox"));
  press("Hesabı oluştur");
}

it.each([
  ["no longer valid", new ApiError("invite_invalid", 400), /davet linki geçerli değil/],
  ["cut off", new ApiError("invalid", 400), /davet linki geçerli değil/],
  ["closed for now", new ApiError("registration_closed", 403), /yeni hesap açılamıyor/],
  ["not checked", new ApiError("network"), /Sunucuya ulaşılamıyor/],
])("explains a link that is %s", async (_name, error, text) => {
  vi.mocked(api.getInvitedEmail).mockRejectedValue(error);
  open();
  expect((await screen.findByRole("alert")).textContent).toMatch(text);
  expect(screen.queryByLabelText("Ana parola")).toBeNull();
});

it.each([
  ["too weak", "too_weak", password, /Tahmin edilmesi kolay/],
  ["typed differently the second time", null, "mavi kedi", /aynı değil/],
] as const)("refuses a password that is %s", async (_name, problem, repeated, text) => {
  check.mockResolvedValue(problem);
  open();
  await choosePassword(repeated);
  expect((await screen.findByRole("alert")).textContent).toMatch(text);
  expect(prepareAccount).not.toHaveBeenCalled();
});

it("sends nothing before the Recovery Key is saved", async () => {
  open();
  await choosePassword();
  await screen.findByText("ABCD-EFGH");
  press("Hesabı oluştur");
  expect(api.register).not.toHaveBeenCalled();
});

it("logs in at once if PassBox does not send email", async () => {
  vi.mocked(api.register).mockResolvedValue(null);
  open();
  await choosePassword();
  await saveRecoveryKey();
  await vi.waitFor(() => {
    expect(logIn).toHaveBeenCalledWith(email, password);
  });
  expect(api.register).toHaveBeenCalledWith({ invite: "token" }, data);
});

it("asks for the code if PassBox sends email, and for a new one if needed", async () => {
  vi.mocked(api.register).mockResolvedValueOnce("first").mockResolvedValueOnce("second");
  vi.mocked(api.verifyEmail).mockRejectedValueOnce(new ApiError("code_expired", 400));
  open();
  await choosePassword();
  await saveRecoveryKey();
  fireEvent.change(await screen.findByLabelText("Doğrulama kodu"), { target: { value: "1111" } });
  press("Doğrula");
  expect((await screen.findByRole("alert")).textContent).toMatch(/Yeni bir kod iste/);
  expect(logIn).not.toHaveBeenCalled();

  press("Yeni kod gönder");
  await screen.findByText(/yeni bir kod gönderdik/);
  // The explanation and the digits belong to the previous code.
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Doğrulama kodu").value).toBe("");
  type("Doğrulama kodu", "1234 5678");
  press("Doğrula");
  await vi.waitFor(() => {
    expect(logIn).toHaveBeenCalledWith(email, password);
  });
  expect(vi.mocked(api.verifyEmail).mock.calls).toEqual([
    ["first", "1111"],
    ["second", "1234 5678"],
  ]);
});

it.each([
  ["invite", /davet linki gerekir/],
  ["closed", /yeni hesap açılamıyor/],
] as const)("asks for no address without an invite if the mode is %s", async (mode, explanation) => {
  vi.mocked(api.getRegistrationMode).mockResolvedValue(mode);
  open("/register");
  expect(await screen.findByText(explanation)).toBeDefined();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(api.getInvitedEmail).not.toHaveBeenCalled();
});

it("lets anyone register with their own address in public mode", async () => {
  vi.mocked(api.getRegistrationMode).mockResolvedValue("public");
  vi.mocked(api.register).mockResolvedValue("first");
  open("/register");
  await screen.findByLabelText("E-posta");
  type("E-posta", "aysee@example.com");
  press("Devam et");
  // A typing mistake is noticed on the next page, which says whose account it will be.
  await screen.findByText(/aysee@example.com/);
  press("Başka adres kullan");
  expect(screen.getByLabelText<HTMLInputElement>("E-posta").value).toBe("aysee@example.com");
  type("E-posta", email);
  press("Devam et");
  await choosePassword();
  await saveRecoveryKey();
  await screen.findByLabelText("Doğrulama kodu");
  type("Doğrulama kodu", "1234 5678");
  press("Doğrula");
  await vi.waitFor(() => {
    expect(logIn).toHaveBeenCalledWith(email, password);
  });
  expect(api.register).toHaveBeenCalledExactlyOnceWith({ email }, data);
});

it("refuses an address that the server does not accept before the password is chosen", async () => {
  vi.mocked(api.getRegistrationMode).mockResolvedValue("public");
  vi.mocked(api.getKdfSettings).mockRejectedValue(new ApiError("invalid", 400));
  open("/register");
  await screen.findByLabelText("E-posta");
  type("E-posta", "ayse@example");
  press("Devam et");
  expect((await screen.findByRole("alert")).textContent).toMatch(/kabul etmedi/);
  expect(screen.queryByLabelText("Ana parola")).toBeNull();
});
