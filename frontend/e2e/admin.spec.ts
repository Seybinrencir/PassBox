import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  chooseKeys,
  createAccount,
  expectOpenVault,
  invite,
  logIn,
  openAdmin,
  openSecurity,
  password,
  register,
  setUpTwoFactor,
  turnOnTwoFactor,
} from "./account";
import {
  createAdminInvite,
  makeOnlyAdmin,
  newEmail,
  readCode,
  readEmail,
  resetSettings,
  sendsEmail,
} from "./installation";

// The other tests expect the settings of a new installation, also after a test that failed.
test.afterEach(resetSettings);

/** Registers an admin, and someone who the admin invites, each in a browser of their own. */
async function registerBoth(
  page: Page,
  browser: Browser,
): Promise<{ admin: string; email: string; theirs: Page }> {
  const admin = newEmail("admin");
  await register(page, createAdminInvite(admin), admin);
  const email = newEmail("user");
  const link = await invite(page, email);
  const theirs = await (await browser.newContext()).newPage();
  await register(theirs, link, email);
  return { admin, email, theirs };
}

async function openUser(page: Page, email: string): Promise<void> {
  await openAdmin(page, "Manage users");
  await page.getByLabel("Search by email").fill(email);
  await page.getByRole("link", { name: email }).click();
  await expect(page.getByRole("heading", { name: email })).toBeVisible();
}

/** Clicks the button and answers the question that it asks. */
async function confirm(page: Page, button: string, yes: string): Promise<void> {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("button", { name: yes, exact: true }).click();
}

test("an admin disables, promotes and deletes accounts", async ({ browser, page }) => {
  const { email, theirs } = await registerBoth(page, browser);

  await test.step("a user has no way into the panel", async () => {
    await expect(theirs.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
    expect((await theirs.request.get("/api/v1/admin/users/")).status()).toBe(403);
  });

  await openUser(page, email);
  await test.step("a disabled account is logged out and cannot log in", async () => {
    await confirm(page, "Disable account", "Yes, disable");
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    await theirs.reload();
    await logIn(theirs, email, password);
    await expect(theirs.getByRole("alert")).toHaveText(
      "The email or the Master Password is wrong.",
    );
  });

  await test.step("an enabled account opens its vault again", async () => {
    await page.getByRole("button", { name: "Enable account" }).click();
    await expect(page.getByRole("button", { name: "Disable account" })).toBeVisible();
    await logIn(theirs, email, password);
    await expectOpenVault(theirs);
  });

  await test.step("a new admin sees the panel, and a former one does not", async () => {
    await confirm(page, "Make admin", "Yes, make admin");
    await expect(page.getByRole("button", { name: "Remove admin rights" })).toBeVisible();
    await theirs.getByRole("button", { name: "Log out" }).click();
    await logIn(theirs, email, password);
    // From the account of the second admin, the first one is just another user.
    await openAdmin(theirs, "Manage users");
    await expect(theirs.getByRole("heading", { name: "Users" })).toBeVisible();
    await confirm(page, "Remove admin rights", "Yes, remove");
    await expect(page.getByRole("button", { name: "Make admin" })).toBeVisible();
    expect((await theirs.request.get("/api/v1/admin/users/")).status()).toBe(403);
  });

  await test.step("a deleted account is gone", async () => {
    await confirm(page, "Delete account", "Yes, delete");
    await expect(page.getByText(`The account of ${email} was deleted.`)).toBeVisible();
    await expect(page.getByText("No user matches your search.")).toBeVisible();
    await theirs.goto("/");
    await logIn(theirs, email, password);
    await expect(theirs.getByRole("alert")).toHaveText(
      "The email or the Master Password is wrong.",
    );
  });
  await theirs.context().close();
});

test("an invite is emailed if possible, and can be cancelled", async ({ page }) => {
  const admin = newEmail("admin");
  await register(page, createAdminInvite(admin), admin);
  const email = newEmail("cancelled");
  const link = await invite(page, email);
  if (sendsEmail) {
    await expect(page.getByText(/PassBox also sends it to this address\.$/)).toBeVisible();
    // On a line of its own, so that mail programs make a link of it.
    expect((await readEmail(email, "You are invited")).split(/\r?\n/)).toContain(link);
  } else {
    await expect(page.getByText(/Pass it on yourself\.$/)).toBeVisible();
  }

  const row = page.getByRole("listitem").filter({ hasText: email });
  await expect(row).toHaveCount(1);
  await page.getByRole("button", { name: `Cancel the invite: ${email}` }).click();
  await expect(page.getByText(`The invite for ${email} was cancelled.`)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByText(link)).toHaveCount(0);

  await page.goto(link);
  await expect(page.getByRole("alert")).toContainText("This invite link is not valid.");
});

async function chooseMode(page: Page, mode: string): Promise<void> {
  await openAdmin(page, "Change settings");
  await page.getByRole("radio", { name: mode }).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The settings were saved.")).toBeVisible();
}

test("while registration is closed, nobody can register", async ({ browser, page }) => {
  const admin = newEmail("admin");
  await register(page, createAdminInvite(admin), admin);
  const email = newEmail("closed");
  const link = await invite(page, email);
  await chooseMode(page, "Nobody");

  const theirs = await (await browser.newContext()).newPage();
  await theirs.goto("/");
  await expect(
    theirs.getByText("New accounts cannot be created at the moment.", { exact: true }),
  ).toBeVisible();
  for (const address of [link, "/register"]) {
    await theirs.goto(address);
    await expect(theirs.getByText("New accounts cannot be created at the moment. Ask")).toBeVisible();
    await expect(theirs.getByRole("textbox")).toHaveCount(0);
  }
  await openAdmin(page, "Manage invites");
  await page.getByLabel("Email").fill(newEmail("refused"));
  await page.getByRole("button", { name: "Create link" }).click();
  await expect(page.getByRole("alert")).toContainText("You have closed registration");

  // The person who runs the server can still create an admin, and the link works again later.
  const second = newEmail("second-admin");
  await register(theirs, createAdminInvite(second), second);
  await theirs.getByRole("button", { name: "Log out" }).click();
  await chooseMode(page, "Only people with an invite");
  await register(theirs, link, email);
  await theirs.context().close();
});

test("in public mode, anyone registers with an address that they confirm", async ({
  browser,
  page,
}) => {
  const admin = newEmail("admin");
  await register(page, createAdminInvite(admin), admin);
  if (!sendsEmail) {
    await openAdmin(page, "Change settings");
    await expect(page.getByRole("radio", { name: "Everyone" })).toBeDisabled();
    return;
  }
  await chooseMode(page, "Everyone");

  const theirs = await (await browser.newContext()).newPage();
  const typeAddress = async (email: string) => {
    await theirs.goto("/");
    await theirs.getByRole("link", { name: "Create an account" }).click();
    await expect(theirs.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await theirs.getByLabel("Email").fill(email);
    await theirs.getByRole("button", { name: "Continue" }).click();
    await chooseKeys(theirs);
    await expect(theirs.getByLabel("Verification code")).toBeVisible();
  };
  // An address with an account looks like any other one. Only its owner learns the difference.
  await typeAddress(admin);
  await readEmail(admin, "already has an account");

  const email = newEmail("public");
  await typeAddress(email);
  await theirs.getByLabel("Verification code").fill(await readCode(email));
  await theirs.getByRole("button", { name: "Verify" }).click();
  await expectOpenVault(theirs);
  await expect(theirs.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
  await theirs.context().close();
});

test("while 2FA is mandatory, the vault opens only after its setup", async ({ browser, page }) => {
  // Three setups, each with the Master Password.
  test.slow();
  const { theirs } = await registerBoth(page, browser);
  const late = newEmail("late");
  const lateLink = await invite(page, late);

  // Admins start with themselves.
  await openAdmin(page, "Change settings");
  const mandatory = page.getByRole("checkbox", { name: "Mandatory for everyone" });
  await expect(mandatory).toBeDisabled();
  await page.getByRole("link", { name: "Turn on two-step verification" }).click();
  await turnOnTwoFactor(page);
  await openAdmin(page, "Change settings");
  await mandatory.check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The settings were saved.")).toBeVisible();

  // The session that was already open does not get the encrypted VEK any more.
  const answer = await theirs.evaluate(async () => {
    const response = await fetch("/api/v1/vaults/");
    return [response.status, await response.json()] as [number, unknown];
  });
  expect(answer).toEqual([403, { code: "two_factor_required" }]);
  // Their next step leads to the setup, and from there back into the vault.
  await openSecurity(theirs, "Show the history");
  await expect(theirs.getByText("On this server, everyone uses two-step")).toBeVisible();
  await expect(theirs.getByRole("link", { name: "Security", exact: true })).toHaveCount(0);
  await setUpTwoFactor(theirs);
  await expect(theirs.getByRole("listitem").first()).toContainText(
    "Two-step verification turned on",
  );

  // Turning it off, for example for a new phone, does not get around it.
  await openSecurity(theirs, "Manage two-step verification");
  await expect(theirs.getByText("mandatory on this server")).toBeVisible();
  await theirs.getByLabel("Master Password", { exact: true }).fill(password);
  await theirs.getByRole("button", { name: "Turn off" }).click();
  await expect(theirs.getByText("On this server, everyone uses two-step")).toBeVisible();
  await theirs.reload();
  await expect(theirs.getByText("On this server, everyone uses two-step")).toBeVisible();
  await theirs.getByRole("button", { name: "Log out" }).click();

  // Someone new gets there right after the registration.
  await createAccount(theirs, lateLink, late);
  await expect(theirs.getByText(`You are logged in as ${late}. On this server`)).toBeVisible();
  await setUpTwoFactor(theirs);
  await expectOpenVault(theirs);
  await theirs.context().close();
});

test("an admin sees the state of the server and tries out the email settings", async ({ page }) => {
  const admin = newEmail("admin");
  await register(page, createAdminInvite(admin), admin);
  await openAdmin(page, "Show the system status");
  const line = (name: string) => page.locator("dl > div").filter({ hasText: name });
  for (const name of ["PostgreSQL", "Redis", "Background tasks"]) {
    await expect(line(name)).toContainText("Running");
  }
  await expect(line("Disk")).toContainText(/[\d.,]+ GB of [\d.,]+ GB free/);
  await expect(line("Last backup")).toContainText("No backup");
  const send = page.getByRole("button", { name: "Send a test email" });
  if (!sendsEmail) {
    await expect(line("Email")).toContainText("Not set up");
    await expect(send).toHaveCount(0);
    return;
  }
  await send.click();
  await expect(page.getByText("The mail server has taken the email.")).toBeVisible();
  await readEmail(admin, "PassBox can send email from this server.");
});

test("the last admin stays", async ({ browser, page }) => {
  const { admin, email, theirs } = await registerBoth(page, browser);
  await theirs.context().close();
  makeOnlyAdmin(admin);
  await openUser(page, admin);
  const refused: string[] = [];
  for (const [button, yes] of [
    ["Remove admin rights", "Yes, remove"],
    ["Disable account", "Yes, disable"],
    ["Delete account", "Yes, delete"],
  ] as const) {
    await confirm(page, button, yes);
    // Each button explains its own error, and the explanation stays.
    refused.push("This is the only active admin. Make someone else an admin first.");
    await expect(page.getByRole("alert")).toHaveText(refused);
  }

  // Once there is another admin, this one can go.
  await openUser(page, email);
  await confirm(page, "Make admin", "Yes, make admin");
  await expect(page.getByRole("button", { name: "Remove admin rights" })).toBeVisible();
  await openUser(page, admin);
  await confirm(page, "Remove admin rights", "Yes, remove");
  await expectOpenVault(page);
  await expect(page.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
});

test("an admin resets the 2FA of someone who lost their phone", async ({ browser, page }) => {
  const { email, theirs } = await registerBoth(page, browser);
  await openSecurity(theirs, "Turn on two-step verification");
  await turnOnTwoFactor(theirs);
  // From the list, where the vault opens after the login too.
  await theirs.getByRole("link", { name: "PassBox" }).click();
  await theirs.getByRole("button", { name: "Log out" }).click();
  await logIn(theirs, email, password);
  await expect(theirs.getByLabel("Code from the app, or a backup code")).toBeVisible();

  await openUser(page, email);
  await confirm(page, "Reset", "Yes, reset");
  await expect(page.getByRole("button", { name: "Reset", exact: true })).toHaveCount(0);

  await theirs.getByRole("button", { name: "Cancel" }).click();
  await logIn(theirs, email, password);
  await expectOpenVault(theirs);
  // Both of them see it, but the user not from where the admin did it.
  await openSecurity(theirs, "Show the history");
  const received = theirs.getByRole("listitem").filter({ hasText: "An admin reset your" });
  await expect(received).toHaveCount(1);
  await expect(received).not.toContainText("Chrome");
  await openSecurity(page, "Show the history");
  await expect(
    page.getByRole("listitem").filter({ hasText: "You reset someone's" }).filter({ hasText: email }),
  ).toHaveCount(1);
  if (sendsEmail) await readEmail(email, "An admin has turned off two-step verification");
  await theirs.context().close();
});
