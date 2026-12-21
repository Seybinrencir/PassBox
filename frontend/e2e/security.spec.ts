import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  expectLockedVault,
  expectOpenVault,
  logIn,
  password,
  register,
  unlock,
  wrongPassword,
} from "./account";
import { createAdminInvite, newEmail, readEmail, sendsEmail } from "./installation";
import { contains, deriveKeys, recordRequests } from "./traffic";

const newPassword = "Yeşil kapı, sabah çayı, dört kedi";
const android =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/141.0.0.0 Mobile Safari/537.36";

/** Logs the account in with another browser, which gets a session of its own. */
async function logInElsewhere(browser: Browser, email: string, userAgent?: string): Promise<Page> {
  const context = await browser.newContext(userAgent ? { userAgent } : {});
  const page = await context.newPage();
  await page.goto("/");
  await logIn(page, email, password);
  await expectOpenVault(page);
  return page;
}

/** The server no longer accepts the session, so the next request leads to the login form. */
async function expectLoggedOut(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
}

async function openSecurity(page: Page, link: string): Promise<void> {
  await page.getByRole("link", { name: "Security", exact: true }).click();
  await page.getByRole("link", { name: link }).click();
}

test("the user sees where they are logged in and closes those sessions", async ({
  browser,
  page,
}) => {
  const email = newEmail("sessions");
  await register(page, createAdminInvite(email), email);
  const phone = await logInElsewhere(browser, email, android);
  const laptop = await logInElsewhere(browser, email);

  await openSecurity(page, "Manage sessions");
  const rows = page.getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "This device" })).toHaveCount(1);
  await page.getByRole("button", { name: "Close the session: Chrome on Android" }).click();
  await expect(page.getByRole("status")).toHaveText("The session was closed.");
  await expect(rows).toHaveCount(2);
  await expectLoggedOut(phone);
  // A reload locks the vault, but the session goes on.
  await laptop.reload();
  await expectLockedVault(laptop);

  await page.getByRole("button", { name: "Close all other sessions" }).click();
  await expect(page.getByRole("status")).toHaveText("All other sessions were closed.");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("This device");
  await expectLoggedOut(laptop);

  await page.getByRole("link", { name: "Back to Security" }).click();
  await page.getByRole("link", { name: "Show the history" }).click();
  await expect(page.locator("main li > p:first-child")).toHaveText([
    "All other sessions were closed",
    "A session was closed",
    "Logged in",
    "Logged in from a new device",
    "Logged in",
    "Account created",
  ]);
  await expect(page.getByRole("listitem").nth(3)).toContainText("Chrome on Android");
  await phone.context().close();
  await laptop.context().close();
});

test("a new Master Password opens the same vault and logs the other devices out", async ({
  browser,
  context,
  page,
}) => {
  const sentRequests = recordRequests(context);
  const email = newEmail("password");
  const recoveryKey = await register(page, createAdminInvite(email), email);
  const note = "Kasa aynı kaldı";
  await page.getByRole("link", { name: "New item" }).click();
  await page.getByRole("link", { name: /^Secure note/ }).click();
  await page.getByLabel("Name", { exact: true }).fill(note);
  await page.getByLabel("Text", { exact: true }).fill("Parola değişti, not yerinde.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: note, exact: true })).toBeVisible();
  const tab = await context.newPage();
  await tab.goto("/");
  await unlock(tab, password);
  const elsewhere = await logInElsewhere(browser, email);

  const change = async (current: string) => {
    await page.getByLabel("Current Master Password", { exact: true }).fill(current);
    await page.getByLabel("New Master Password", { exact: true }).fill(newPassword);
    await page.getByLabel("Repeat the new Master Password", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Change the Master Password" }).click();
  };
  await openSecurity(page, "Change the Master Password");
  await change(wrongPassword);
  await expect(page.getByRole("alert")).toHaveText("The current Master Password is wrong.");
  await change(password);
  await expect(page.getByRole("status")).toHaveText(
    "Your Master Password was changed. Your other sessions were closed.",
  );

  await test.step("other devices are logged out, other tabs ask for the new password", async () => {
    await expectLoggedOut(elsewhere);
    await elsewhere.context().close();
    await expectLockedVault(tab);
    await unlock(tab, password);
    await expect(tab.getByRole("alert")).toHaveText("The Master Password is wrong.");
    await unlock(tab, newPassword);
    await expectOpenVault(tab);
    await expect(tab.getByRole("link", { name: note })).toBeVisible();
  });

  await test.step("only the new password logs in", async () => {
    await page.getByRole("link", { name: "PassBox" }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await logIn(page, email, password);
    await expect(page.getByRole("alert")).toHaveText("The email or the Master Password is wrong.");
    await logIn(page, email, newPassword);
    await expectOpenVault(page);
  });

  await test.step("no request contains a secret", async () => {
    const requests = await sentRequests();
    const changes = requests.filter(({ url }) => url.endsWith("/account/password/"));
    // The wrong password did not open the vault key, so it was not sent.
    expect(changes).toHaveLength(1);
    const registration = requests.find(({ url }) => url.endsWith("/auth/register/"));
    const before = JSON.parse(registration?.body ?? "") as Record<string, unknown>;
    const sent = JSON.parse(changes[0]?.body ?? "") as Record<string, unknown>;
    expect(sent.auth_key).toBe(before.auth_key);
    const old = deriveKeys(JSON.stringify(before), password, recoveryKey);
    const now = { ...before, auth_key: sent.new_auth_key, vault_keys: [sent.vault_key] };
    const fresh = deriveKeys(
      JSON.stringify({ ...now, kdf_salt: sent.kdf_salt, kdf_params: sent.kdf_params }),
      newPassword,
      recoveryKey,
    );
    expect(fresh.derived).toEqual(fresh.sentToServer);
    // The same vault key, wrapped for the new password.
    expect(fresh.secrets.VEK).toEqual(old.secrets.VEK);
    const secrets = {
      ...old.secrets,
      ...Object.fromEntries(
        Object.entries(fresh.secrets).map(([name, key]) => [`new ${name}`, key]),
      ),
      "wrong password": Buffer.from(wrongPassword),
    };
    for (const [name, secret] of Object.entries(secrets)) {
      const leaks = requests.filter(({ bytes }) => contains(bytes, secret)).map(({ url }) => url);
      expect(leaks, name).toEqual([]);
    }
  });

  if (sendsEmail) {
    await expect(async () => {
      expect(await readEmail(email)).toContain(
        "Master Password of your PassBox account was changed",
      );
    }).toPass({ timeout: 20_000 });
  }
});

test("a new Recovery Key opens the same vault, and only after the user saved it", async ({
  context,
  page,
}) => {
  const sentRequests = recordRequests(context);
  const email = newEmail("renewal");
  const oldKey = await register(page, createAdminInvite(email), email);
  await openSecurity(page, "Renew the Recovery Key");
  const typePassword = async (typed: string) => {
    await page.getByLabel("Master Password", { exact: true }).fill(typed);
    await page.getByRole("button", { name: "Continue" }).click();
  };
  await typePassword(wrongPassword);
  await expect(page.getByRole("alert")).toHaveText("The Master Password is wrong.");
  await typePassword(password);
  const shown = page.getByText(/^(\w{4}-){13}\w{4}$/);
  const firstKey = await shown.innerText();
  expect(firstKey).not.toBe(oldKey);

  // Leaving now keeps the old key, and the next attempt shows another new one.
  await page.getByRole("link", { name: "Keep the old key" }).click();
  await page.getByRole("link", { name: "Renew the Recovery Key" }).click();
  await typePassword(password);
  const newKey = await shown.innerText();
  expect(newKey).not.toBe(firstKey);
  await page.getByLabel("I have saved my new Recovery Key").check();
  await page.getByRole("button", { name: "Switch to the new key" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Your new Recovery Key is ready. The old one no longer works.",
  );

  const requests = await sentRequests();
  const renewals = requests.filter(({ url }) => url.endsWith("/account/recovery-key/"));
  expect(renewals).toHaveLength(1);
  const registration = requests.find(({ url }) => url.endsWith("/auth/register/"));
  const before = JSON.parse(registration?.body ?? "") as Record<string, unknown>;
  const sent = JSON.parse(renewals[0]?.body ?? "") as Record<string, unknown>;
  expect(sent.auth_key).toBe(before.auth_key);
  const old = deriveKeys(JSON.stringify(before), password, oldKey);
  const renewed = { ...before, recovery_auth_key: sent.recovery_auth_key };
  const fresh = deriveKeys(
    JSON.stringify({ ...renewed, vault_keys: [sent.vault_key] }),
    password,
    newKey,
  );
  expect(fresh.derived).toEqual(fresh.sentToServer);
  // The same vault key, wrapped for the new Recovery Key.
  expect(fresh.vaultKeys.recovery).toEqual(old.secrets.VEK);
  const secrets = {
    ...old.secrets,
    ...Object.fromEntries(Object.entries(fresh.secrets).map(([name, key]) => [`new ${name}`, key])),
    "key that was not used": Buffer.from(firstKey),
    "wrong password": Buffer.from(wrongPassword),
  };
  for (const [name, secret] of Object.entries(secrets)) {
    const leaks = requests.filter(({ bytes }) => contains(bytes, secret)).map(({ url }) => url);
    expect(leaks, name).toEqual([]);
  }
});
