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
  backup: { set_up: false, last: null, late: false, problem: null },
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
  expect(screen.getByText(/^PassBox makes no backups until they are set up\./)).toBeDefined();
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

const last = { made_at: "2027-01-05T03:00:00Z", size: 5_310_000, copied_to: "b2" as const };

/** What the line about the backup says, and the text below it. */
async function backupLine(backup: Partial<api.SystemStatus["backup"]>) {
  vi.mocked(api.getSystemStatus).mockResolvedValue({
    ...status,
    backup: { set_up: true, last, late: false, problem: null, ...backup },
  });
  await show();
  const value = screen.getByText("Last backup").nextElementSibling;
  return [value?.textContent, value?.nextElementSibling?.textContent];
}

it.each([
  [{ set_up: false }, /^PassBox makes no backups until they are set up\./],
  [{ late: true }, /^It is more than two days old\./],
  [{ last: { ...last, copied_to: null } }, /^5\.3 MB, only on this server\. If the server is lost/],
  [{}, /^5\.3 MB, on this server and at Backblaze B2\.$/],
  [
    { last: { ...last, size: 48_200, copied_to: "r2" as const } },
    /^48\.2 kB, on this server and at Cloudflare R2\.$/,
  ],
])("shows when the last backup was made, and where it is (%o)", async (backup, help) => {
  const [value, text] = await backupLine(backup);
  expect(value).toMatch(/^Jan 5, 2027/);
  expect(text).toMatch(help);
});

it("says that the first backup follows", async () => {
  expect(await backupLine({ last: null })).toEqual([
    "No backup",
    "The first backup follows within an hour.",
  ]);
});

it("says why the last attempt failed, in the words of the storage", async () => {
  const detail = "An error occurred (InvalidAccessKeyId)";
  const [value, text] = await backupLine({
    // Also if there is an older one, or the attempt was the first.
    late: true,
    problem: { code: "storage_refused", detail, at: "2027-01-06T03:00:00Z" },
  });
  expect(value).toMatch(/^Jan 5, 2027/);
  expect(text).toMatch(/^The attempt on Jan 6, 2027.* failed\. .*the storage refuses the key\./);
  expect(text).toMatch(/PassBox tries again every hour\.An error occurred/);
  expect(screen.getByText(detail)).toBeDefined();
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
