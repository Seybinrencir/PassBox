/** The steps of an account that several tests take. */
import { expect, type Page } from "@playwright/test";
import { readCode, sendsEmail } from "./installation";

export const password = "Çilek reçeli, yedi kavanoz";
export const wrongPassword = "Yanlış parola, beş harf";

export async function prepareRegistration(page: Page, link: string): Promise<string> {
  await page.goto(link);
  await page.getByLabel("Master Password", { exact: true }).fill(password);
  await page.getByLabel("Repeat the Master Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  const recoveryKey = await page.getByText(/^(\w{4}-){13}\w{4}$/).innerText();
  await page.getByLabel("I have saved my Recovery Key").check();
  await page.getByRole("button", { name: "Create account" }).click();
  return recoveryKey;
}

/** Ends on the open vault and returns the Recovery Key. */
export async function register(page: Page, link: string, email: string): Promise<string> {
  const recoveryKey = await prepareRegistration(page, link);
  if (sendsEmail) {
    await page.getByLabel("Verification code").fill(await readCode(email));
    await page.getByRole("button", { name: "Verify" }).click();
  }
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
