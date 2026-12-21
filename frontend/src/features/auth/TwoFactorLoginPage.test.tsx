import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { LoginPage } from "./LoginPage";
import type { Session, SessionStore } from "./session";
import { SessionContext } from "./sessionContext";
import { TwoFactorLoginPage } from "./TwoFactorLoginPage";

const sendCode = vi.fn<SessionStore["sendCode"]>();
const cancelLogin = vi.fn<SessionStore["cancelLogin"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  sendCode.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(page: React.ReactNode, session: Session = { status: "loggedOut" }) {
  const store = { sendCode, cancelLogin, getSession: () => session, subscribe: () => () => {} };
  render(
    <I18nProvider>
      <SessionContext value={store as unknown as SessionStore}>
        <MemoryRouter>{page}</MemoryRouter>
      </SessionContext>
    </I18nProvider>,
  );
}

function sendTyped(code: string) {
  fireEvent.change(screen.getByLabelText("Code from the app, or a backup code"), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

it("sends the code, and explains a wrong one", async () => {
  sendCode.mockRejectedValueOnce(new ApiError("code_invalid", 400));
  show(<TwoFactorLoginPage email="ayse@example.com" />);
  expect(screen.getByText(/^Two-step verification is on for ayse@example\.com\./)).toBeDefined();
  sendTyped("000000");
  expect((await screen.findByRole("alert")).textContent).toBe("The code is wrong.");
  sendTyped("ABCD-EFGH-JKMN-PQRS");
  await vi.waitFor(() => {
    expect(sendCode).toHaveBeenLastCalledWith("ABCD-EFGH-JKMN-PQRS");
  });
});

it("goes back to the login page", () => {
  show(<TwoFactorLoginPage email="ayse@example.com" />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(cancelLogin).toHaveBeenCalledOnce();
});

it("says on the login page why the last login ended", () => {
  show(<LoginPage />, { status: "loggedOut", notice: "error.two_factor_expired" });
  expect(screen.getByRole("alert").textContent).toMatch(/^The login has ended/);
  cleanup();
  show(<LoginPage />);
  expect(screen.queryByRole("alert")).toBeNull();
});
