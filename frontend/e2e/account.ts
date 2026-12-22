/** The steps of an account that several tests take. */
import { expect, type Page } from "@playwright/test";
import { readCode, sendsEmail } from "./installation";
import { totpCode, wrongCode } from "./totp";

export const password = "Çilek reçeli, yedi kavanoz";
export const wrongPassword = "Yanlış parola, beş harf";

export async function prepareRegistration(page: Page, link: string): Promise<string> {
  await page.goto(link);
  return chooseKeys(page);
}

/** The Master Password and the Recovery Key of a new account, which the last click sends. */
export async function chooseKeys(page: Page): Promise<string> {
  await page.getByLabel("Master Password", { exact: true }).fill(password);
  await page.getByLabel("Repeat the Master Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  const recoveryKey = await page.getByText(/^(\w{4}-){13}\w{4}$/).innerText();
  await page.getByLabel("I have saved my Recovery Key").check();
  await page.getByRole("button", { name: "Create account" }).click();
  return recoveryKey;
}

/** Creates the account and returns the Recovery Key. */
export async function createAccount(page: Page, link: string, email: string): Promise<string> {
  const recoveryKey = await prepareRegistration(page, link);
  if (sendsEmail) {
    await page.getByLabel("Verification code").fill(await readCode(email));
    await page.getByRole("button", { name: "Verify" }).click();
  }
  return recoveryKey;
}

/** Ends on the open vault and returns the Recovery Key. */
export async function register(page: Page, link: string, email: string): Promise<string> {
  const recoveryKey = await createAccount(page, link, email);
  await expectOpenVault(page);
  return recoveryKey;
}

export async function logIn(page: Page, email: string, typed: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  // Not the button that shows the password, whose name is "Show Master Password".
  await page.getByLabel("Master Password", { exact: true }).fill(typed);
  await page.getByRole("button", { name: "Log in" }).click();
}

export async function unlock(page: Page, typed: string): Promise<void> {
  await page.getByLabel("Master Password", { exact: true }).fill(typed);
  await page.getByRole("button", { name: "Unlock" }).click();
}

/** The list of items, the first screen of an open vault. */
export async function expectOpenVault(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Your vault", exact: true })).toBeVisible();
}

export async function expectLockedVault(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Your vault is locked" })).toBeVisible();
}

export async function openSecurity(page: Page, link: string): Promise<void> {
  await page.getByRole("link", { name: "Security", exact: true }).click();
  await page.getByRole("link", { name: link }).click();
}

export async function openAdmin(page: Page, link: string): Promise<void> {
  await page.getByRole("link", { name: "Admin", exact: true }).click();
  await page.getByRole("link", { name: link }).click();
}

/** Creates an invite in the app and returns its link. */
export async function invite(page: Page, email: string): Promise<string> {
  await openAdmin(page, "Manage invites");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Create link" }).click();
  return page.getByText(/\/register#\w+$/).innerText();
}

interface TwoFactor {
  secret: string;
  backupCodes: string[];
}

/** On the page that sets 2FA up: what the user and their authenticator app do. */
export async function setUpTwoFactor(page: Page): Promise<TwoFactor> {
  await page.getByLabel("Master Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("img", { name: "QR code for the authenticator app" })).toBeVisible();
  const grouped = await page.getByText(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/).innerText();
  const secret = grouped.replaceAll(" ", "");
  const typeCode = async (code: string) => {
    await page.getByLabel("Six-digit code from the app").fill(code);
    await page.getByRole("button", { name: "Turn on" }).click();
  };
  await typeCode(wrongCode(secret));
  await expect(page.getByRole("alert")).toHaveText("The code is wrong.");
  await typeCode(totpCode(secret));
  const codes = page.getByRole("listitem");
  await expect(codes).toHaveCount(10);
  const backupCodes = await codes.allInnerTexts();
  for (const code of backupCodes) {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
  }
  await page.getByLabel("I have saved my backup codes").check();
  await page.getByRole("button", { name: "Done" }).click();
  return { secret, backupCodes };
}

/** The same in the security settings, where the page says at the end that 2FA is on. */
export async function turnOnTwoFactor(page: Page): Promise<TwoFactor> {
  const twoFactor = await setUpTwoFactor(page);
  await expect(page.getByRole("status")).toHaveText(/^Two-step verification is on\./);
  return twoFactor;
}
