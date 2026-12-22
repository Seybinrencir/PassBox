import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { encode } from "uqr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import { ApiError } from "../../api/client";
import * as api from "../../api/security";
import { CryptoError } from "../../crypto/error";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { SessionStore } from "../auth/session";
import { SessionContext } from "../auth/sessionContext";
import { confirmPassword, type Confirmed } from "./password";
import { QrCode } from "./QrCode";
import { TwoFactorPage } from "./TwoFactorPage";

vi.mock("../../api/security");
vi.mock("./password", async (original) => ({
  ...(await original<typeof import("./password")>()),
  confirmPassword: vi.fn(),
}));

const off = { email: "ayse@example.com", two_factor: null } as Account;
const password = "mavi kedi ekmek deniz";
const uri = "otpauth://totp/PassBox:ayse%40example.com?secret=FCKUKAJCH3SXMPGJT7ZLR5YVBNI2LMEL";
const codes = Array.from({ length: 10 }, (_, index) => `AAAA-BBBB-CCCC-DDD${String(index)}`);
const reloadAccount = vi.fn<SessionStore["reloadAccount"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(confirmPassword).mockResolvedValue({ authKey: "login key" } as Confirmed);
  vi.mocked(api.startTwoFactor).mockResolvedValue({ secret: "FCKUKAJCH3SXMPGJ", uri });
  vi.mocked(api.confirmTwoFactor).mockResolvedValue(codes);
  vi.mocked(api.disableTwoFactor).mockResolvedValue();
  reloadAccount.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function page(account: Account) {
  return (
    <I18nProvider>
      <SessionContext value={{ reloadAccount } as unknown as SessionStore}>
        <MemoryRouter>
          <TwoFactorPage account={account} />
        </MemoryRouter>
      </SessionContext>
    </I18nProvider>
  );
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function startSetup() {
  type("Master Password", password);
  press("Continue");
  await screen.findByRole("img", { name: "QR code for the authenticator app" });
}

it("turns 2FA on with the first code and keeps the backup codes until they are saved", async () => {
  const { rerender } = render(page(off));
  await startSetup();
  expect(confirmPassword).toHaveBeenCalledWith(off, password);
  expect(api.startTwoFactor).toHaveBeenCalledWith("login key");
  expect(screen.getByText("FCKU KAJC H3SX MPGJ")).toBeDefined();

  vi.mocked(api.confirmTwoFactor).mockRejectedValueOnce(new ApiError("code_invalid", 400));
  type("Six-digit code from the app", "000000");
  press("Turn on");
  expect((await screen.findByRole("alert")).textContent).toBe("The code is wrong.");
  type("Six-digit code from the app", "123456");
  press("Turn on");
  expect(await screen.findAllByRole("listitem")).toHaveLength(10);
  expect(api.confirmTwoFactor).toHaveBeenLastCalledWith("123456");
  expect(reloadAccount).toHaveBeenCalledOnce();

  // The account now says that 2FA is on, but the codes stay until the user has saved them.
  rerender(page({ ...off, two_factor: { backup_codes_left: 10 } }));
  expect(screen.getByText(codes[0] ?? "")).toBeDefined();
  fireEvent.click(screen.getByLabelText("I have saved my backup codes"));
  press("Done");
  expect((await screen.findByText(/^Two-step verification is on\./)).getAttribute("role")).toBe(
    "status",
  );
  expect(screen.queryByText(codes[0] ?? "")).toBeNull();
});

it("starts nothing with a wrong Master Password", async () => {
  vi.mocked(confirmPassword).mockRejectedValue(new CryptoError("decrypt"));
  render(page(off));
  type("Master Password", "wrong");
  press("Continue");
  expect((await screen.findByRole("alert")).textContent).toBe("The Master Password is wrong.");
  expect(api.startTwoFactor).not.toHaveBeenCalled();
});

it.each([
  [10, false],
  [3, true],
])("shows the %i backup codes that are left", (left, warned) => {
  render(page({ ...off, two_factor: { backup_codes_left: left } }));
  expect(screen.getByText(`Two-step verification is on. Backup codes left: ${String(left)}.`));
  expect(screen.queryByText(/Few backup codes are left/) !== null).toBe(warned);
});

it("turns 2FA off with the Master Password", async () => {
  render(page({ ...off, two_factor: { backup_codes_left: 9 } }));
  type("Master Password", password);
  press("Turn off");
  const done = await screen.findByText("Two-step verification is off.");
  expect(done.getAttribute("role")).toBe("status");
  expect(api.disableTwoFactor).toHaveBeenCalledWith("login key");
  expect(reloadAccount).toHaveBeenCalledOnce();
});

it.each([
  [false, /^If you turn it off, your Master Password alone is enough/],
  [true, /^Two-step verification is mandatory on this server\. If you turn it off/],
])("says what turning 2FA off means (mandatory: %s)", (mandatory, text) => {
  render(page({ ...off, two_factor: { backup_codes_left: 9 }, two_factor_required: mandatory }));
  expect(screen.getByText(text)).toBeDefined();
});

it("keeps 2FA on if the Master Password is wrong", async () => {
  vi.mocked(confirmPassword).mockRejectedValue(new CryptoError("decrypt"));
  render(page({ ...off, two_factor: { backup_codes_left: 9 } }));
  type("Master Password", "wrong");
  press("Turn off");
  expect((await screen.findByRole("alert")).textContent).toBe("The Master Password is wrong.");
  expect(api.disableTwoFactor).not.toHaveBeenCalled();
});

it("draws every dark module of the QR code inside a quiet zone", () => {
  render(<QrCode text={uri} label="QR" />);
  const { size, data } = encode(uri, { ecc: "M", border: 4 });
  const svg = screen.getByRole("img", { name: "QR" });
  expect(svg.getAttribute("viewBox")).toBe(`0 0 ${String(size)} ${String(size)}`);
  const drawn = svg
    .querySelector("path")
    ?.getAttribute("d")
    ?.match(/M\d+ \d+/g);
  const dark = data.flatMap((row, y) =>
    row.flatMap((module, x) => (module ? [`M${String(x)} ${String(y)}`] : [])),
  );
  expect(drawn).toEqual(dark);
  expect(dark.length).toBeGreaterThan(100);
  const quiet = [...data.slice(0, 4), ...data.slice(-4)].flat();
  expect(quiet.some(Boolean)).toBe(false);
});
