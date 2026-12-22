import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import * as api from "../../api/admin";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { SettingsPage } from "./SettingsPage";

vi.mock("../../api/admin");

const settings: api.InstanceSettings = {
  registration_mode: "invite",
  require_2fa: false,
  email: true,
};
const admin = { is_admin: true, two_factor: { backup_codes_left: 10 } } as Account;

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(api.getSettings).mockResolvedValue(settings);
  vi.mocked(api.changeSettings).mockImplementation((changes) =>
    Promise.resolve({ ...settings, ...changes }),
  );
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function show(account = admin) {
  render(
    <I18nProvider>
      <MemoryRouter>
        <SettingsPage account={account} />
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByRole("button", { name: "Save" });
}

function choice(name: string) {
  return screen.getByRole<HTMLInputElement>("radio", { name });
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

it("shows who can register and changes it", async () => {
  await show();
  expect(choice("Only people with an invite").checked).toBe(true);
  fireEvent.click(choice("Everyone"));
  save();
  expect(await screen.findByText("The settings were saved.")).toBeDefined();
  expect(api.changeSettings).toHaveBeenCalledExactlyOnceWith({ registration_mode: "public" });
  expect(choice("Everyone").checked).toBe(true);

  // The next choice has not been saved yet.
  fireEvent.click(choice("Nobody"));
  expect(screen.queryByText("The settings were saved.")).toBeNull();
});

it("leaves alone what another admin has changed meanwhile", async () => {
  vi.mocked(api.changeSettings).mockImplementation((changes) =>
    Promise.resolve({ ...settings, require_2fa: true, ...changes }),
  );
  await show();
  const mandatory = screen.getByRole<HTMLInputElement>("checkbox");
  // Tried out and taken back, so this admin does not want to change it.
  fireEvent.click(mandatory);
  fireEvent.click(mandatory);
  fireEvent.click(choice("Nobody"));
  save();
  await screen.findByText("The settings were saved.");
  expect(api.changeSettings).toHaveBeenCalledExactlyOnceWith({ registration_mode: "closed" });
  expect(mandatory.checked).toBe(true);

  // From here on, that is what the page starts from.
  fireEvent.click(mandatory);
  save();
  await screen.findByText("The settings were saved.");
  expect(api.changeSettings).toHaveBeenLastCalledWith({ require_2fa: false });
});

it("does not offer public registration without email", async () => {
  vi.mocked(api.getSettings).mockResolvedValue({ ...settings, email: false });
  await show();
  expect(choice("Everyone").disabled).toBe(true);
  expect(screen.getByText(/^Needs email, which is not set up on this server\./)).toBeDefined();
  expect(choice("Nobody").disabled).toBe(false);
});

it("explains what public registration misses after email was removed from the server", async () => {
  const chosen = { ...settings, registration_mode: "public", email: false } as const;
  vi.mocked(api.getSettings).mockResolvedValue(chosen);
  await show();
  expect(choice("Everyone").checked).toBe(true);
  expect(screen.getByText(/only people with an invite can create an account\.$/)).toBeDefined();

  // The rest can be changed without giving that up.
  fireEvent.click(screen.getByRole("checkbox"));
  save();
  await screen.findByText("The settings were saved.");
  expect(api.changeSettings).toHaveBeenCalledExactlyOnceWith({ require_2fa: true });
});

it("explains why the settings were not saved", async () => {
  vi.mocked(api.changeSettings).mockRejectedValue(new ApiError("email_not_set_up", 409));
  await show();
  fireEvent.click(choice("Everyone"));
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Email is not set up on this server.");
  expect(screen.queryByText("The settings were saved.")).toBeNull();
  expect(choice("Everyone").checked).toBe(true);
});

it("makes 2FA mandatory and optional again", async () => {
  await show();
  const mandatory = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Mandatory for everyone",
  });
  expect(mandatory.checked).toBe(false);
  for (const chosen of [true, false]) {
    fireEvent.click(mandatory);
    expect(screen.queryByText("The settings were saved.")).toBeNull();
    save();
    await screen.findByText("The settings were saved.");
    expect(api.changeSettings).toHaveBeenLastCalledWith({ require_2fa: chosen });
  }
});

it("asks admins to use 2FA themselves before they can make it mandatory", async () => {
  await show({ ...admin, two_factor: null });
  expect(screen.getByRole<HTMLInputElement>("checkbox").disabled).toBe(true);
  expect(screen.getByRole("link", { name: "Turn on two-step verification" })).toBeDefined();
  // The rest of the form still works.
  fireEvent.click(choice("Nobody"));
  save();
  await screen.findByText("The settings were saved.");
  expect(api.changeSettings).toHaveBeenCalledWith({ registration_mode: "closed" });
});
