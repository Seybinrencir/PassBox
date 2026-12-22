import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/admin";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { InvitesPage } from "./InvitesPage";

vi.mock("../../api/admin");

const ayse: api.Invite = {
  id: "1",
  email: "ayse@example.com",
  is_admin: false,
  expires_at: "2026-12-25T10:00:00Z",
};
const mehmet: api.Invite = { ...ayse, id: "2", email: "mehmet@example.com", is_admin: true };
const link = "https://203.0.113.10:8443/register#0123456789abcdef0123456789abcdef";

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(api.listInvites).mockResolvedValue([ayse, mehmet]);
  vi.mocked(api.createInvite).mockResolvedValue({ ...ayse, link, emailed: false });
  vi.mocked(api.cancelInvite).mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show() {
  render(
    <I18nProvider>
      <MemoryRouter>
        <InvitesPage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

function create(email: string) {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Create link" }));
}

function cancel(email: string) {
  fireEvent.click(screen.getByRole("button", { name: `Cancel the invite: ${email}` }));
}

it("lists the open invites", async () => {
  show();
  const [first, second] = await screen.findAllByRole("listitem");
  expect(first?.textContent).toMatch(/^ayse@example\.comExpires: Dec 25, 2026/);
  // It was created with the command on the server.
  expect(second?.textContent).toMatch(/^mehmet@example\.comAdmin/);
});

it("says so if there is none", async () => {
  vi.mocked(api.listInvites).mockResolvedValue([]);
  show();
  expect(await screen.findByText("There are no open invites.")).toBeDefined();
});

it.each([
  [false, "Pass it on yourself."],
  [true, "PassBox also sends it to this address."],
])("shows a new link once and says how it gets there (email: %s)", async (emailed, text) => {
  vi.mocked(api.listInvites).mockResolvedValueOnce([]);
  vi.mocked(api.createInvite).mockResolvedValue({ ...ayse, link, emailed });
  show();
  await screen.findByText("There are no open invites.");
  create("Ayse@example.com");
  expect(await screen.findByText(link)).toBeDefined();
  expect(screen.getByText(new RegExp(`is not shown again\\. ${text}$`))).toBeDefined();
  expect(api.createInvite).toHaveBeenCalledExactlyOnceWith("Ayse@example.com");
  // The list has the new invite, but not its link.
  expect(await screen.findAllByRole("listitem")).toHaveLength(2);
  expect(screen.getAllByText(link)).toHaveLength(1);
});

it("keeps no old link on the screen if the next invite fails", async () => {
  show();
  create("ayse@example.com");
  await screen.findByText(link);
  vi.mocked(api.createInvite).mockRejectedValue(new ApiError("already_registered", 400));
  create("mehmet@example.com");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "This address already has an account.",
  );
  expect(screen.queryByText(link)).toBeNull();
});

it("tells admins that they have closed registration themselves", async () => {
  vi.mocked(api.createInvite).mockRejectedValue(new ApiError("registration_closed", 409));
  show();
  create("ayse@example.com");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "You have closed registration in the settings, so no invites can be created.",
  );
});

it("cancels an invite and takes its link away", async () => {
  show();
  create("ayse@example.com");
  await screen.findByText(link);
  vi.mocked(api.listInvites).mockResolvedValue([mehmet]);
  cancel(ayse.email);
  expect(
    await screen.findByText(
      "The invite for ayse@example.com was cancelled. Its link no longer works.",
    ),
  ).toBeDefined();
  expect(api.cancelInvite).toHaveBeenCalledExactlyOnceWith("1");
  expect(screen.queryByText(link)).toBeNull();
  await vi.waitFor(() => {
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});

it("does not claim to have cancelled an invite that was used meanwhile", async () => {
  vi.mocked(api.cancelInvite).mockRejectedValue(new ApiError("not_found", 404));
  show();
  await screen.findAllByRole("listitem");
  vi.mocked(api.listInvites).mockResolvedValue([mehmet]);
  cancel(ayse.email);
  expect(await screen.findByText(/ayse@example\.com was no longer open/)).toBeDefined();
  expect(screen.queryByText(/was cancelled/)).toBeNull();
});
