import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/admin";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { SessionStore } from "../auth/session";
import { SessionContext } from "../auth/sessionContext";
import { UsersPage } from "./UsersPage";

vi.mock("../../api/admin");

const admin: api.User = {
  id: "1",
  email: "admin@example.com",
  is_admin: true,
  is_active: true,
  two_factor: true,
  items: 1234,
  created_at: "2026-12-01T10:00:00Z",
  last_login_at: "2026-12-21T10:00:00Z",
};
const ayse: api.User = {
  ...admin,
  id: "2",
  email: "ayse@example.com",
  is_admin: false,
  items: 0,
  last_login_at: null,
};
const mehmet: api.User = { ...ayse, id: "3", email: "mehmet@example.com", two_factor: false };
const reloadAccount = vi.fn<SessionStore["reloadAccount"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(api.listUsers).mockResolvedValue([mehmet, ayse, admin]);
  vi.mocked(api.changeUser).mockImplementation((id, changes) =>
    Promise.resolve({ ...([admin, ayse, mehmet].find((user) => user.id === id) ?? ayse), ...changes }),
  );
  vi.mocked(api.deleteUser).mockResolvedValue();
  vi.mocked(api.resetTwoFactor).mockResolvedValue();
  reloadAccount.mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function open(path = "") {
  render(
    <I18nProvider>
      <SessionContext value={{ reloadAccount } as unknown as SessionStore}>
        <MemoryRouter initialEntries={[`/admin/users${path}`]}>
          <Routes>
            <Route path="/admin/users/*" element={<UsersPage own={admin.email} />} />
          </Routes>
        </MemoryRouter>
      </SessionContext>
    </I18nProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
  await vi.waitFor(() => {
    expect(screen.queryByText("Loading…")).toBeNull();
  });
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function rows(): (string | null)[] {
  return screen.getAllByRole("listitem").map((row) => row.textContent);
}

it("lists the users by address and marks what matters", async () => {
  vi.mocked(api.listUsers).mockResolvedValue([{ ...mehmet, is_active: false }, ayse, admin]);
  await open();
  const [first, second, third] = rows();
  expect(first).toMatch(
    /^admin@example\.comYouAdminLast login: .+ · Items: 1,234 · Two-step verification on$/,
  );
  expect(second).toBe(
    "ayse@example.comHas not logged in yet · Items: 0 · Two-step verification on",
  );
  expect(third).toMatch(/^mehmet@example\.comDisabled.+verification off$/);
  expect(screen.getByText("3 users")).toBeDefined();
});

it("finds a user by a part of the address", async () => {
  await open();
  const search = screen.getByLabelText("Search by email");
  fireEvent.change(search, { target: { value: "MEHM" } });
  await screen.findByText("1 user");
  expect(rows()).toHaveLength(1);
  fireEvent.change(search, { target: { value: "nobody" } });
  await screen.findByText("No user matches your search.");
  expect(screen.queryByRole("listitem")).toBeNull();
});

it("asks before it disables an account", async () => {
  await open("/2");
  press("Disable account");
  const question = screen.getByRole("group", { name: "Disable the account of ayse@example.com?" });
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  expect(api.changeUser).not.toHaveBeenCalled();

  press("Disable account");
  press("Yes, disable");
  await screen.findByText("Disabled");
  expect(api.changeUser).toHaveBeenCalledExactlyOnceWith("2", { is_active: false });
  // The admin's own account has not changed.
  expect(reloadAccount).not.toHaveBeenCalled();

  press("Enable account");
  await vi.waitFor(() => {
    expect(screen.queryByText("Disabled")).toBeNull();
  });
  expect(api.changeUser).toHaveBeenLastCalledWith("2", { is_active: true });
});

it("gives and takes away admin rights", async () => {
  await open("/2");
  press("Make admin");
  press("Yes, make admin");
  await screen.findByRole("button", { name: "Remove admin rights" });
  expect(api.changeUser).toHaveBeenLastCalledWith("2", { is_admin: true });
  press("Remove admin rights");
  press("Yes, remove");
  await screen.findByRole("button", { name: "Make admin" });
  expect(api.changeUser).toHaveBeenLastCalledWith("2", { is_admin: false });
});

it("says that the last admin has to stay", async () => {
  vi.mocked(api.changeUser).mockRejectedValue(new ApiError("last_admin", 409));
  await open("/1");
  press("Remove admin rights");
  press("Yes, remove");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "This is the only active admin. Make someone else an admin first.",
  );
  expect(reloadAccount).not.toHaveBeenCalled();
});

it("asks the server who is logged in after admins change their own account", async () => {
  await open("/1");
  press("Remove admin rights");
  press("Yes, remove");
  await vi.waitFor(() => {
    expect(reloadAccount).toHaveBeenCalledOnce();
  });
});

it("resets the 2FA of others, but not one's own", async () => {
  await open("/2");
  press("Reset");
  press("Yes, reset");
  expect(await screen.findByText("Off")).toBeDefined();
  expect(api.resetTwoFactor).toHaveBeenCalledExactlyOnceWith("2");
  expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

  cleanup();
  await open("/1");
  expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  expect(screen.getByText(/^You turn off your own two-step verification/)).toBeDefined();
});

it("shows the list without an account that was deleted", async () => {
  await open("/3");
  press("Delete account");
  expect(screen.getByRole("group", { name: /and its vault\? This cannot be undone\.$/ })).toBeDefined();
  press("Yes, delete");
  expect(await screen.findByText("The account of mehmet@example.com was deleted.")).toBeDefined();
  expect(api.deleteUser).toHaveBeenCalledExactlyOnceWith("3");
  expect(rows()).toHaveLength(2);
});

it("notices that another admin has deleted the account", async () => {
  vi.mocked(api.changeUser).mockRejectedValue(new ApiError("not_found", 404));
  vi.mocked(api.listUsers).mockResolvedValueOnce([admin, ayse]).mockResolvedValue([admin]);
  await open("/2");
  press("Disable account");
  press("Yes, disable");
  expect(await screen.findByRole("heading", { name: "User not found" })).toBeDefined();
});

it("explains why there is no list", async () => {
  vi.mocked(api.listUsers).mockRejectedValueOnce(new ApiError("permission_denied", 403));
  await open();
  expect(screen.getByRole("alert").textContent).toMatch(/You are not allowed to do this/);
  press("Try again");
  await screen.findByText("3 users");
});
