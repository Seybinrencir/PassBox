import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import { ApiError } from "../../api/client";
import * as api from "../../api/security";
import { I18nProvider } from "../../i18n/I18nProvider";
import { HistoryPage } from "./HistoryPage";
import { SecurityPage } from "./SecurityPage";
import { SessionsPage } from "./SessionsPage";

vi.mock("../../api/security");

const laptop: api.SessionInfo = {
  id: "laptop",
  current: true,
  created_at: "2026-12-20T09:00:00Z",
  last_seen_at: "2026-12-21T10:00:00Z",
  ip: "203.0.113.7",
  browser: "Firefox",
  os: "Windows",
};
const phone: api.SessionInfo = {
  ...laptop,
  id: "phone",
  current: false,
  ip: "198.51.100.4",
  browser: null,
  os: "Android",
};

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(page: React.ReactNode) {
  render(
    <I18nProvider>
      <MemoryRouter>{page}</MemoryRouter>
    </I18nProvider>,
  );
}

it("lists the sessions and marks this one", async () => {
  vi.mocked(api.listSessions).mockResolvedValue([laptop, phone]);
  show(<SessionsPage />);
  const [mine, other] = await screen.findAllByRole("listitem");
  expect(mine?.textContent).toMatch(/^Firefox on WindowsThis deviceLast used: .* · 203\.0\.113\.7/);
  expect(other?.textContent).toMatch(/^Unknown browser on AndroidLast used: .* · 198\.51\.100\.4/);
  // This session is closed by logging out.
  expect(within(mine as HTMLElement).queryByRole("button")).toBeNull();
});

it("closes a session and shows the list again", async () => {
  vi.mocked(api.listSessions).mockResolvedValueOnce([laptop, phone]).mockResolvedValue([laptop]);
  vi.mocked(api.closeSession).mockResolvedValue();
  show(<SessionsPage />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Close the session: Unknown browser on Android" }),
  );
  expect(await screen.findByText("The session was closed.")).toBeDefined();
  expect(api.closeSession).toHaveBeenCalledWith("phone");
  await vi.waitFor(() => {
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
  // Nothing else is left to close.
  expect(screen.queryByRole("button", { name: "Close all other sessions" })).toBeNull();
});

it("takes a session that is gone already for closed", async () => {
  vi.mocked(api.listSessions).mockResolvedValue([laptop, phone]);
  vi.mocked(api.closeSession).mockRejectedValue(new ApiError("not_found", 404));
  show(<SessionsPage />);
  fireEvent.click(await screen.findByRole("button", { name: /^Close the session/ }));
  expect(await screen.findByText("The session was closed.")).toBeDefined();
});

it("says why a session could not be closed", async () => {
  vi.mocked(api.listSessions).mockResolvedValue([laptop, phone]);
  vi.mocked(api.closeSession).mockRejectedValue(new ApiError("network"));
  show(<SessionsPage />);
  fireEvent.click(await screen.findByRole("button", { name: /^Close the session/ }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/cannot be reached/);
});

it("closes all other sessions", async () => {
  vi.mocked(api.listSessions).mockResolvedValue([laptop, phone]);
  vi.mocked(api.closeOtherSessions).mockResolvedValue();
  show(<SessionsPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Close all other sessions" }));
  expect(await screen.findByText("All other sessions were closed.")).toBeDefined();
  // The list is loaded again after the text is shown.
  await vi.waitFor(() => {
    expect(api.listSessions).toHaveBeenCalledTimes(2);
  });
});

it("shows the history page by page", async () => {
  const event = (id: string, name: string): api.HistoryEvent => ({
    id,
    event: name,
    target: null,
    created_at: "2026-12-21T10:00:00Z",
    ip: null,
    browser: "Safari",
    os: "iOS",
  });
  vi.mocked(api.getHistory)
    .mockResolvedValueOnce({ events: [event("1", "new_device")], next: "1" })
    .mockResolvedValueOnce({ events: [event("2", "admin_did_something")], next: null });
  show(<HistoryPage />);
  expect(await screen.findByText("Logged in from a new device")).toBeDefined();
  expect(screen.getByRole("listitem").textContent).toMatch(/ · Safari on iOS$/);

  fireEvent.click(screen.getByRole("button", { name: "Show older events" }));
  // An event that this interface does not know yet.
  expect(await screen.findByText("Another change to the account")).toBeDefined();
  expect(api.getHistory).toHaveBeenLastCalledWith("1");
  expect(screen.queryByRole("button", { name: "Show older events" })).toBeNull();
});

it("shows whose account an admin changed, and nothing about the device of the admin", async () => {
  const base = { created_at: "2026-12-21T10:00:00Z", ip: null, browser: null, os: null };
  const other = "mehmet@example.com";
  const device = { ip: "203.0.113.7", browser: "Firefox", os: null };
  vi.mocked(api.getHistory).mockResolvedValue({
    events: [
      { ...base, ...device, id: "1", event: "user_disabled", target: other },
      { ...base, id: "2", event: "admin_granted", target: null },
    ],
    next: null,
  });
  show(<HistoryPage />);
  const [done, received] = await screen.findAllByRole("listitem");
  expect(done?.textContent).toMatch(
    /^You disabled an accountmehmet@example\.com.* · Firefox on an unknown system · 203\.0\.113\.7$/,
  );
  expect(received?.textContent).toMatch(/^An admin made you an admin/);
  expect(received?.textContent).not.toMatch(/ · |nknown/);
});

it.each([
  [null, /^Off\./, "Turn on two-step verification"],
  [{ backup_codes_left: 7 }, /^On\. Backup codes left: 7\.$/, "Manage two-step verification"],
])("shows whether 2FA is on", (twoFactor, text, link) => {
  show(<SecurityPage account={{ two_factor: twoFactor } as Account} />);
  expect(screen.getByText(text)).toBeDefined();
  expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(
    "/security/two-factor",
  );
});
