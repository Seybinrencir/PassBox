import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/admin";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { SettingsPage } from "./SettingsPage";

vi.mock("../../api/admin");

const settings: api.InstanceSettings = { registration_mode: "invite", email: true };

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

async function show() {
  render(
    <I18nProvider>
      <MemoryRouter>
        <SettingsPage />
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

it("does not offer public registration without email", async () => {
  vi.mocked(api.getSettings).mockResolvedValue({ ...settings, email: false });
  await show();
  expect(choice("Everyone").disabled).toBe(true);
  expect(screen.getByText(/^Needs email, which is not set up on this server\./)).toBeDefined();
  expect(choice("Nobody").disabled).toBe(false);
});

it("explains what public registration misses after email was removed from the server", async () => {
  vi.mocked(api.getSettings).mockResolvedValue({ registration_mode: "public", email: false });
  vi.mocked(api.changeSettings).mockRejectedValue(new ApiError("email_not_set_up", 409));
  await show();
  expect(choice("Everyone").checked).toBe(true);
  expect(screen.getByText(/only people with an invite can create an account\.$/)).toBeDefined();
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Email is not set up on this server.");
  expect(screen.queryByText("The settings were saved.")).toBeNull();
});
