import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { confirmTwoFactor } from "../../api/security";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { SessionStore } from "../auth/session";
import { SessionContext } from "../auth/sessionContext";
import { MandatoryTwoFactorPage } from "./MandatoryTwoFactorPage";

vi.mock("../../api/security");

const codes = Array.from({ length: 10 }, (_, index) => `AAAA-BBBB-CCCC-DDD${String(index)}`);
const store = {
  startTwoFactorSetup: vi.fn<SessionStore["startTwoFactorSetup"]>(),
  finishTwoFactorSetup: vi.fn<SessionStore["finishTwoFactorSetup"]>(),
  logOut: vi.fn<SessionStore["logOut"]>(),
};

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  const uri = "otpauth://totp/PassBox:ayse%40example.com?secret=FCKUKAJCH3SXMPGJ";
  store.startTwoFactorSetup.mockResolvedValue({ secret: "FCKUKAJCH3SXMPGJ", uri });
  store.finishTwoFactorSetup.mockResolvedValue();
  vi.mocked(confirmTwoFactor).mockResolvedValue(codes);
  render(
    <I18nProvider>
      <SessionContext value={store as unknown as SessionStore}>
        <MandatoryTwoFactorPage email="ayse@example.com" />
      </SessionContext>
    </I18nProvider>,
  );
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("explains who is logged in and why the vault does not open, and lets them log out", () => {
  expect(screen.getByText(/^You are logged in as ayse@example\.com\. On this server, everyone/));
  press("Log out");
  expect(store.logOut).toHaveBeenCalledOnce();
});

it("opens the vault only after the backup codes were saved", async () => {
  store.startTwoFactorSetup.mockRejectedValueOnce(new ApiError("invalid_credentials", 400));
  type("Master Password", "wrong");
  press("Continue");
  expect((await screen.findByRole("alert")).textContent).toBe("The Master Password is wrong.");
  type("Master Password", "mavi kedi ekmek deniz");
  press("Continue");
  await screen.findByRole("img", { name: "QR code for the authenticator app" });
  expect(store.startTwoFactorSetup).toHaveBeenLastCalledWith("mavi kedi ekmek deniz");

  type("Six-digit code from the app", "123456");
  press("Turn on");
  expect(await screen.findAllByRole("listitem")).toHaveLength(10);
  expect(store.finishTwoFactorSetup).not.toHaveBeenCalled();
  store.finishTwoFactorSetup.mockRejectedValueOnce(new ApiError("network"));
  fireEvent.click(screen.getByLabelText("I have saved my backup codes"));
  press("Done");
  expect((await screen.findByRole("alert")).textContent).toMatch(/server/);
  // The codes are still there, so nothing is lost.
  expect(screen.getAllByRole("listitem")).toHaveLength(10);
  press("Done");
  await vi.waitFor(() => {
    expect(store.finishTwoFactorSetup).toHaveBeenCalledTimes(2);
  });
});
