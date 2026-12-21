import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import { ApiError } from "../../api/client";
import * as api from "../../api/security";
import { CryptoError } from "../../crypto/error";
import { I18nProvider } from "../../i18n/I18nProvider";
import { prepareRecoveryKey } from "./recoveryKey";
import { RecoveryKeyPage } from "./RecoveryKeyPage";

vi.mock("../../api/security");
vi.mock("./recoveryKey");

const account = { email: "ayse@example.com" } as Account;
const password = "mavi kedi ekmek deniz";
const renewal = { recovery_auth_key: "new" } as api.RecoveryKeyRenewal;

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(prepareRecoveryKey).mockResolvedValue({ text: "ABCD-EFGH", renewal });
  vi.mocked(api.renewRecoveryKey).mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open() {
  render(
    <I18nProvider>
      <MemoryRouter>
        <RecoveryKeyPage account={account} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function showNewKey() {
  fireEvent.change(screen.getByLabelText("Master Password"), { target: { value: password } });
  press("Continue");
  await screen.findByText("ABCD-EFGH");
}

it("shows the new key and switches to it once the user has saved it", async () => {
  open();
  await showNewKey();
  expect(prepareRecoveryKey).toHaveBeenCalledWith(account, password);
  press("Switch to the new key");
  // The checkbox is required, so the browser does not send the form without it.
  expect(api.renewRecoveryKey).not.toHaveBeenCalled();

  fireEvent.click(screen.getByLabelText("I have saved my new Recovery Key"));
  press("Switch to the new key");
  const done = await screen.findByText(
    "Your new Recovery Key is ready. The old one no longer works.",
  );
  expect(done.getAttribute("role")).toBe("status");
  expect(api.renewRecoveryKey).toHaveBeenCalledWith(renewal);
  expect(screen.queryByText("ABCD-EFGH")).toBeNull();
});

it("sends nothing if the user goes back without saving the key", async () => {
  open();
  await showNewKey();
  expect(screen.getByRole("link", { name: /Keep the old key/ }).getAttribute("href")).toBe(
    "/security",
  );
  expect(api.renewRecoveryKey).not.toHaveBeenCalled();
});

it("shows no key for a wrong Master Password", async () => {
  vi.mocked(prepareRecoveryKey).mockRejectedValue(new CryptoError("decrypt"));
  open();
  fireEvent.change(screen.getByLabelText("Master Password"), { target: { value: "wrong" } });
  press("Continue");
  expect((await screen.findByRole("alert")).textContent).toBe("The Master Password is wrong.");
  expect(screen.queryByText("ABCD-EFGH")).toBeNull();
});

it("keeps the new key on the screen if the server refuses it", async () => {
  vi.mocked(api.renewRecoveryKey).mockRejectedValue(new ApiError("locked_out", 429));
  open();
  await showNewKey();
  fireEvent.click(screen.getByLabelText("I have saved my new Recovery Key"));
  press("Switch to the new key");
  expect((await screen.findByRole("alert")).textContent).toMatch(/Too many failed attempts/);
  expect(screen.getByText("ABCD-EFGH")).toBeDefined();
});
