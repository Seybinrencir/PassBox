import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/admin";
import { ApiError } from "../../api/client";
import { I18nProvider } from "../../i18n/I18nProvider";
import { SystemPage } from "./SystemPage";

vi.mock("../../api/admin", async (original) => ({
  ...(await original<typeof api>()),
  getSystemStatus: vi.fn(),
  sendTestEmail: vi.fn(),
}));

const status: api.SystemStatus = {
  services: { database: true, redis: true, worker: true },
  disk: { free: 34.24e9, total: 80e9 },
  email: true,
  last_backup: null,
};

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.mocked(api.getSystemStatus).mockResolvedValue(status);
  vi.mocked(api.sendTestEmail).mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function show() {
  render(
    <I18nProvider>
      <MemoryRouter>
        <SystemPage own="admin@example.com" />
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByRole("button", { name: "Check again" });
}

/** The label of every line and what it says. */
function lines(): Record<string, string | null | undefined> {
  return Object.fromEntries(
    screen
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
  );
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("shows the state of the server", async () => {
  await show();
  expect(lines()).toEqual({
    PostgreSQL: "Running",
    Redis: "Running",
    "Background tasks": "Running",
    Disk: "34.2 GB of 80 GB free",
    "Last backup": "No backup",
    Email: "Set up",
  });
  // Without backups, somebody has to make them.
  expect(screen.getByText(/^PassBox does not make backups by itself yet\./)).toBeDefined();
  expect(screen.queryByText(/docker compose logs/)).toBeNull();
});

it("says what to do about a service that does not answer, and checks again", async () => {
  const services = { ...status.services, worker: false };
  vi.mocked(api.getSystemStatus).mockResolvedValueOnce({ ...status, services });
  await show();
  expect(lines()).toMatchObject({ Redis: "Running", "Background tasks": "Not responding" });
  expect(screen.getByText(/docker compose logs worker$/)).toBeDefined();

  press("Check again");
  await vi.waitFor(() => {
    expect(lines()).toMatchObject({ "Background tasks": "Running" });
  });
  expect(screen.queryByText(/docker compose logs/)).toBeNull();
});

it.each([
  [8e9, false],
  [7.9e9, true],
])("warns when the disk is almost full (%d of 80 GB free)", async (free, warned) => {
  vi.mocked(api.getSystemStatus).mockResolvedValue({ ...status, disk: { free, total: 80e9 } });
  await show();
  expect(screen.queryByText(/^The disk is almost full/) !== null).toBe(warned);
});

it("shows when the last backup was made", async () => {
  const last_backup = "2027-01-05T03:00:00Z";
  vi.mocked(api.getSystemStatus).mockResolvedValue({ ...status, last_backup });
  await show();
  expect(lines()["Last backup"]).toMatch(/^Jan 5, 2027/);
  expect(screen.queryByText(/does not make backups/)).toBeNull();
});

it("says why the test email did not go out, in the words of the mail server", async () => {
  const detail = "SMTPAuthenticationError: (535, b'5.7.8 Wrong password')";
  vi.mocked(api.sendTestEmail)
    .mockRejectedValueOnce(
      new ApiError("email_login_refused", 409, { code: "email_login_refused", detail }),
    )
    .mockRejectedValueOnce(new ApiError("network"));
  await show();
  press("Send a test email");
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/^The mail server refuses the login\. Check EMAIL_HOST_USER/);
  expect(alert.textContent).toContain(detail);

  press("Send a test email");
  await screen.findByText(/^The server cannot be reached/);
  // That answer belonged to the first attempt.
  expect(screen.queryByText(detail)).toBeNull();

  press("Send a test email");
  await screen.findByText(/^The mail server has taken the email\..*admin@example\.com/);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not offer a test email if email is not set up", async () => {
  vi.mocked(api.getSystemStatus).mockResolvedValue({ ...status, email: false });
  await show();
  expect(lines()).toMatchObject({ Email: "Not set up" });
  expect(screen.queryByRole("button", { name: "Send a test email" })).toBeNull();
  expect(screen.getByText(/^PassBox works without it\./)).toBeDefined();
});
