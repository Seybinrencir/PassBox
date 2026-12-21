import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import { ApiError } from "../../api/client";
import * as api from "../../api/security";
import { CryptoError } from "../../crypto/error";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { PasswordChecker } from "../auth/passwordCheck";
import type { SessionStore } from "../auth/session";
import { SessionContext } from "../auth/sessionContext";
import { prepareNewPassword } from "./password";
import { PasswordPage } from "./PasswordPage";

vi.mock("../../api/security");
vi.mock("./password", async (original) => ({
  ...(await original<typeof import("./password")>()),
  prepareNewPassword: vi.fn(),
}));
const check = vi.hoisted(() => vi.fn<PasswordChecker["check"]>());
vi.mock("../auth/passwordCheck", () => ({
  PasswordChecker: class {
    check = check;
    close = vi.fn();
  },
}));

const account = { email: "ayse@example.com" } as Account;
const current = "mavi kedi ekmek deniz";
const next = "yeşil kapı sabah çayı";
const change = { new_auth_key: "new" } as api.PasswordChange;
const passwordChanged = vi.fn<SessionStore["passwordChanged"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  check.mockResolvedValue(null);
  vi.mocked(prepareNewPassword).mockResolvedValue(change);
  vi.mocked(api.changePassword).mockResolvedValue();
  passwordChanged.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open() {
  render(
    <I18nProvider>
      <SessionContext value={{ passwordChanged } as unknown as SessionStore}>
        <MemoryRouter>
          <PasswordPage account={account} />
        </MemoryRouter>
      </SessionContext>
    </I18nProvider>,
  );
}

function fill(typed: string, repeated = typed, old = current) {
  const type = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  type("Current Master Password", old);
  type("New Master Password", typed);
  type("Repeat the new Master Password", repeated);
  fireEvent.click(screen.getByRole("button", { name: "Change the Master Password" }));
}

const done = "Your Master Password was changed. Your other sessions were closed.";

it("changes the password and says so", async () => {
  open();
  fill(next);
  expect((await screen.findByText(done)).getAttribute("role")).toBe("status");
  expect(screen.queryByLabelText("Current Master Password")).toBeNull();
  expect(prepareNewPassword).toHaveBeenCalledWith(account, current, next);
  expect(api.changePassword).toHaveBeenCalledWith(change);
  expect(passwordChanged).toHaveBeenCalledOnce();
});

it.each([
  ["the current password is wrong", new CryptoError("decrypt"), /current Master Password is wrong/],
  ["the server cannot be reached", new ApiError("network"), /cannot be reached/],
])("sends nothing if %s", async (_name, error, text) => {
  vi.mocked(prepareNewPassword).mockRejectedValue(error);
  open();
  fill(next);
  expect((await screen.findByRole("alert")).textContent).toMatch(text);
  expect(api.changePassword).not.toHaveBeenCalled();
  expect(passwordChanged).not.toHaveBeenCalled();
});

it("stays on the form if the server refuses the change", async () => {
  vi.mocked(api.changePassword).mockRejectedValue(new ApiError("locked_out", 429));
  open();
  fill(next);
  expect((await screen.findByRole("alert")).textContent).toMatch(/Too many failed attempts/);
  expect(passwordChanged).not.toHaveBeenCalled();
});

const ligature = "ﬁncan kahve şeker su";

it.each([
  ["too weak", "too_weak", [next, next, current], /Easy to guess/],
  ["typed differently the second time", null, [next, "mavi kedi", current], /not the same/],
  ["the same as the current one", null, [current, current, current], /same as the current/],
  // NFKC makes the ligature two letters, so both passwords give the same keys.
  ["the same once normalized", null, [ligature, ligature, "fincan kahve şeker su"], /same as/],
] as const)("refuses a new password that is %s", async (_name, problem, typed, text) => {
  check.mockResolvedValue(problem);
  open();
  const [typedNew, repeated, old] = typed;
  fill(typedNew, repeated, old);
  expect((await screen.findByRole("alert")).textContent).toMatch(text);
  expect(prepareNewPassword).not.toHaveBeenCalled();
  expect(screen.queryByText(done)).toBeNull();
});
