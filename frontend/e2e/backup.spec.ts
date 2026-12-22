import { expect, test, type Page } from "@playwright/test";
import { expectOpenVault, logIn, openAdmin, password, register } from "./account";
import { createAdminInvite } from "./installation";

// scripts/smoke_test.py makes and restores the backups, and runs one of these tests in between.
const moment = process.env.PASSBOX_BACKUP;
const email = "backup@example.com";
const item = { Name: "Kasa kodu", Text: "Kiraz reçeli, dört kavanoz" };

async function findTheItem(page: Page): Promise<void> {
  await page.goto("/login");
  await logIn(page, email, password);
  await expectOpenVault(page);
  await page.getByRole("link", { name: item.Name }).click();
  await expect(page.getByText(item.Text)).toBeVisible();
}

test("before the first backup, an admin fills their vault", async ({ page }) => {
  test.skip(moment !== "before", "only while the smoke test sets up the backups");
  await register(page, createAdminInvite(email), email);
  await openAdmin(page, "Show the system status");
  await expect(page.getByText("PassBox makes no backups until they are set up.")).toBeVisible();

  await page.getByRole("link", { name: "PassBox" }).click();
  await page.getByRole("link", { name: "New item" }).click();
  await page.getByRole("link", { name: /^Secure note/ }).click();
  for (const [label, value] of Object.entries(item)) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: item.Name })).toBeVisible();
});

test("a restore with a wrong key changes nothing", async ({ page }) => {
  test.skip(moment !== "kept", "only after the smoke test tried a wrong key");
  await findTheItem(page);
  await openAdmin(page, "Show the system status");
  await expect(page.getByText(/on this server and at Cloudflare R2\.$/)).toBeVisible();
});

test("on a new server, the vault opens with the old Master Password", async ({ page }) => {
  test.skip(moment !== "after", "only after the smoke test restored a backup");
  await findTheItem(page);
  await openAdmin(page, "Show the system status");
  await expect(page.getByText("The first backup follows within an hour.")).toBeVisible();
});
