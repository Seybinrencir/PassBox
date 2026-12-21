import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { CryptoError } from "../../crypto/error";
import { openVault, type UnlockedVault } from "../../crypto/keys";
import type { DerivedKeys } from "../../crypto/primitives";
import { readRecoveryKey } from "../../crypto/recovery";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { PasswordChecker } from "./passwordCheck";
import { prepareRecovery, type PreparedRecovery } from "./recovery";
import { RecoveryPage } from "./RecoveryPage";
import type { SessionStore } from "./session";
import { SessionContext } from "./sessionContext";

vi.mock("../../api/account");
vi.mock("../../crypto/keys");
vi.mock("../../crypto/recovery");
vi.mock("./recovery");
const check = vi.hoisted(() => vi.fn<PasswordChecker["check"]>());
vi.mock("./passwordCheck", () => ({
  PasswordChecker: class {
    check = check;
    close = vi.fn();
  },
}));

const email = "ayse@example.com";
const password = "Yeşil kapı, sabah çayı, dört kedi";
const typedKey = "ABCD-EFGH-JKMN-PQRS";
const vault = { id: "vault", key: { kind: "recovery" } } as api.Vault;
const kek = { kind: "recovery" } as DerivedKeys["kek"];
const opened = { id: "vault" } as UnlockedVault;
const prepared = {
  recoveryKey: "NEW0-KEY0-NEW0-KEY0",
  keys: { auth_key: "new login key" },
  vault: opened,
} as PreparedRecovery;
const recovered = vi.fn<SessionStore["recovered"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(api.startRecovery).mockResolvedValue(null);
  vi.mocked(api.verifyRecovery).mockResolvedValue(vault);
  vi.mocked(api.completeRecovery).mockResolvedValue();
  vi.mocked(readRecoveryKey).mockResolvedValue({ authKey: "recovery login key", kek });
  vi.mocked(openVault).mockResolvedValue(opened);
  vi.mocked(prepareRecovery).mockResolvedValue(prepared);
  check.mockResolvedValue(null);
  recovered.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open() {
  render(
    <I18nProvider>
      <SessionContext value={{ recovered } as unknown as SessionStore}>
        <MemoryRouter initialEntries={["/recover"]}>
          <Routes>
            <Route path="/recover" element={<RecoveryPage />} />
            <Route path="/" element={<p>The vault</p>} />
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

async function sendEmail() {
  type("Email", email);
  press("Continue");
  await screen.findByLabelText("Recovery Key");
}

function sendKey(typed = typedKey) {
  type("Recovery Key", typed);
  press("Continue");
}

async function chooseAndFinish() {
  await screen.findByText("Choose a new Master Password");
  type("New Master Password", password);
  type("Repeat the new Master Password", password);
  press("Continue");
  await screen.findByText(prepared.recoveryKey);
  fireEvent.click(screen.getByLabelText("I have saved my new Recovery Key"));
  press("Finish the recovery");
  await screen.findByText("The vault");
}

it("opens the vault with the Recovery Key and sets a new Master Password", async () => {
  open();
  await sendEmail();
  // Without email, no code is asked for.
  expect(screen.queryByLabelText("Verification code")).toBeNull();
  sendKey();
  await chooseAndFinish();
  expect(readRecoveryKey).toHaveBeenCalledWith(typedKey);
  expect(api.verifyRecovery).toHaveBeenCalledWith({
    email,
    recovery_auth_key: "recovery login key",
    verification: null,
    code: "",
    two_factor_code: "",
  });
  expect(openVault).toHaveBeenCalledWith(vault.id, vault.key, kek);
  expect(prepareRecovery).toHaveBeenCalledWith(vault, kek, password);
  expect(api.completeRecovery).toHaveBeenCalledWith(prepared.keys);
  expect(recovered).toHaveBeenCalledWith(opened);
});

it("asks for the emailed code, and for the 2FA code if 2FA is on", async () => {
  vi.mocked(api.startRecovery).mockResolvedValue("verification");
  vi.mocked(api.verifyRecovery).mockResolvedValueOnce(null);
  open();
  await sendEmail();
  expect(screen.getByRole("status").textContent).toMatch(/^If ayse@example\.com has an account/);
  type("Verification code", "1234 5678");
  sendKey();
  await screen.findByText(/^Two-step verification is on for this account\./);
  type("Code from the app, or a backup code", "123456");
  press("Continue");
  await chooseAndFinish();
  expect(api.verifyRecovery).toHaveBeenLastCalledWith({
    email,
    recovery_auth_key: "recovery login key",
    verification: "verification",
    code: "1234 5678",
    two_factor_code: "123456",
  });
});

it("sends a new code", async () => {
  vi.mocked(api.startRecovery).mockResolvedValue("verification");
  open();
  await sendEmail();
  vi.mocked(api.startRecovery).mockResolvedValue("again");
  type("Recovery Key", typedKey);
  press("Send a new code");
  expect((await screen.findByText(/^We sent a new code/)).getAttribute("role")).toBe("status");
  // The Recovery Key that was typed stays.
  expect(screen.getByLabelText<HTMLInputElement>("Recovery Key").value).toBe(typedKey);
  type("Verification code", "1234 5678");
  sendKey();
  await screen.findByText("Choose a new Master Password");
  expect(vi.mocked(api.verifyRecovery).mock.lastCall?.[0].verification).toBe("again");
});

it.each([
  [new CryptoError("recovery_key_typo"), /^The Recovery Key has a typo\./],
  [new ApiError("invalid_credentials", 400), /^The email or the Recovery Key is wrong\.$/],
  [new ApiError("locked_out", 429), /^Too many failed attempts\./],
])("explains a Recovery Key that is refused: %s", async (error, text) => {
  vi.mocked(readRecoveryKey).mockRejectedValueOnce(error);
  vi.mocked(api.verifyRecovery).mockRejectedValueOnce(error);
  open();
  await sendEmail();
  sendKey();
  expect((await screen.findByRole("alert")).textContent).toMatch(text);
});

it("does not go on if the Recovery Key does not open the vault", async () => {
  vi.mocked(openVault).mockRejectedValue(new CryptoError("decrypt"));
  open();
  await sendEmail();
  sendKey();
  expect((await screen.findByRole("alert")).textContent).toMatch(/^The Recovery Key is right, but/);
  expect(screen.queryByText("Choose a new Master Password")).toBeNull();
});

it("changes nothing until the new Recovery Key is saved, and says when it is too late", async () => {
  vi.mocked(api.completeRecovery).mockRejectedValue(new ApiError("recovery_expired", 400));
  open();
  await sendEmail();
  sendKey();
  await screen.findByText("Choose a new Master Password");
  type("New Master Password", password);
  type("Repeat the new Master Password", password);
  press("Continue");
  await screen.findByText(prepared.recoveryKey);
  expect(api.completeRecovery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("I have saved my new Recovery Key"));
  press("Finish the recovery");
  expect((await screen.findByRole("alert")).textContent).toMatch(/^The recovery has ended/);
  expect(recovered).not.toHaveBeenCalled();
});
