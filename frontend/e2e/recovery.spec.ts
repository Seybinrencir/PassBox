import { expect, test, type Page } from "@playwright/test";
import {
  expectOpenVault,
  logIn,
  openSecurity,
  password,
  register,
  turnOnTwoFactor,
} from "./account";
import { createAdminInvite, newEmail, readCode, readEmail, sendsEmail } from "./installation";
import { totpCode, wrongCode } from "./totp";
import { contains, deriveKeys, recordRequests } from "./traffic";

const newPassword = "Yeşil kapı, sabah çayı, dört kedi";

/** From the login page to the step after the Recovery Key. */
async function startRecovery(page: Page, email: string, recoveryKey: string): Promise<void> {
  await page.getByRole("link", { name: "Forgot your Master Password?" }).click();
  // The login page has an Email field too, and stays on the screen until the next one is drawn.
  await expect(page.getByRole("heading", { name: "Recover your account" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  if (sendsEmail) {
    await page.getByLabel("Verification code").fill(await readCode(email));
  }
  await page.getByLabel("Recovery Key").fill(recoveryKey);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** From the new Master Password to the open vault. Returns the new Recovery Key. */
async function finishRecovery(page: Page): Promise<string> {
  await page.getByLabel("New Master Password", { exact: true }).fill(newPassword);
  await page.getByLabel("Repeat the new Master Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Continue" }).click();
  const recoveryKey = await page.getByText(/^(\w{4}-){13}\w{4}$/).innerText();
  await page.getByLabel("I have saved my new Recovery Key").check();
  await page.getByRole("button", { name: "Finish the recovery" }).click();
  await expectOpenVault(page);
  return recoveryKey;
}

async function logOut(page: Page): Promise<void> {
  await page.getByRole("link", { name: "PassBox" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
}

test("the Recovery Key sets a new Master Password, and the old keys stop working", async ({
  browser,
  context,
  page,
}) => {
  const sentRequests = recordRequests(context);
  const email = newEmail("recovery");
  const recoveryKey = await register(page, createAdminInvite(email), email);
  const note = "Kurtarmadan sonra da burada";
  await page.getByRole("link", { name: "New item" }).click();
  await page.getByRole("link", { name: /^Secure note/ }).click();
  await page.getByLabel("Name", { exact: true }).fill(note);
  await page.getByLabel("Text", { exact: true }).fill("Kasa aynı anahtarla açılıyor.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: note, exact: true })).toBeVisible();
  const elsewhere = await (await browser.newContext()).newPage();
  await elsewhere.goto("/");
  await logIn(elsewhere, email, password);
  await expectOpenVault(elsewhere);
  await logOut(page);

  // As someone types it from paper: in lower case, with spaces.
  const typed = recoveryKey.replaceAll("-", " ").toLowerCase();
  await startRecovery(page, email, typed);
  const newRecoveryKey = await finishRecovery(page);
  await expect(page.getByRole("link", { name: note })).toBeVisible();

  await test.step("every other device is logged out", async () => {
    await elsewhere.reload();
    await expect(elsewhere.getByRole("heading", { name: "Log in" })).toBeVisible();
    await elsewhere.context().close();
  });

  await test.step("only the new Master Password logs in", async () => {
    await logOut(page);
    await logIn(page, email, password);
    await expect(page.getByRole("alert")).toHaveText("The email or the Master Password is wrong.");
    await logIn(page, email, newPassword);
    await expectOpenVault(page);
  });

  await test.step("the old Recovery Key no longer works", async () => {
    await logOut(page);
    await startRecovery(page, email, recoveryKey);
    await expect(page.getByRole("alert")).toHaveText("The email or the Recovery Key is wrong.");
  });

  await test.step("no request contains a secret", async () => {
    const requests = await sentRequests();
    const registration = requests.find(({ url }) => url.endsWith("/auth/register/"));
    const completion = requests.find(({ url }) => url.endsWith("/auth/recovery/complete/"));
    const before = JSON.parse(registration?.body ?? "") as Record<string, unknown>;
    const sent = JSON.parse(completion?.body ?? "") as Record<string, unknown>;
    const old = deriveKeys(JSON.stringify(before), password, recoveryKey);
    const fresh = deriveKeys(
      JSON.stringify({ ...sent, vault_id: before.vault_id }),
      newPassword,
      newRecoveryKey,
    );
    expect(fresh.derived).toEqual(fresh.sentToServer);
    // The same vault key, wrapped for the new password and the new Recovery Key.
    expect(fresh.vaultKeys).toEqual({ master: old.secrets.VEK, recovery: old.secrets.VEK });
    const secrets = {
      ...old.secrets,
      ...Object.fromEntries(
        Object.entries(fresh.secrets).map(([name, key]) => [`new ${name}`, key]),
      ),
      "Recovery Key, as typed": Buffer.from(typed),
    };
    for (const [name, secret] of Object.entries(secrets)) {
      const leaks = requests.filter(({ bytes }) => contains(bytes, secret)).map(({ url }) => url);
      expect(leaks, name).toEqual([]);
    }
  });

  if (sendsEmail)
    await readEmail(email, "Your PassBox account was recovered with its Recovery Key.");
});

test("recovery asks for the 2FA code as well, and 2FA stays on", async ({ page }) => {
  const email = newEmail("recoverytwofactor");
  const recoveryKey = await register(page, createAdminInvite(email), email);
  await openSecurity(page, "Turn on two-step verification");
  const { secret } = await turnOnTwoFactor(page);
  await logOut(page);

  await startRecovery(page, email, recoveryKey);
  const codeField = page.getByLabel("Code from the app, or a backup code");
  await codeField.fill(wrongCode(secret));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toHaveText("The code is wrong.");
  // The code that the app shows next, because the one of this moment was used to turn 2FA on.
  await codeField.fill(totpCode(secret, Date.now() + 30_000));
  await page.getByRole("button", { name: "Continue" }).click();
  await finishRecovery(page);

  await logOut(page);
  await logIn(page, email, newPassword);
  await expect(page.getByLabel("Code from the app, or a backup code")).toBeVisible();
});
