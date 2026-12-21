import { expect, test } from "@playwright/test";
import {
  expectLockedVault,
  expectOpenVault,
  logIn,
  password,
  prepareRegistration,
  register,
  unlock,
  wrongPassword,
} from "./account";
import {
  createAdminInvite,
  expireInvite,
  forceInvite,
  newEmail,
  overHttps,
  readCode,
  readEmail,
  sendsEmail,
} from "./installation";
import { contains, deriveKeys, recordRequests } from "./traffic";

test("the search for secrets finds them in every encoding", () => {
  const secret = Buffer.from(password);
  const shifted = (before: string) => Buffer.from(`${before}${password}!`).toString("base64");
  const sent = [
    password,
    encodeURIComponent(password),
    JSON.stringify(password).replace(
      /[^\x20-\x7e]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
    secret.toString("hex").toUpperCase(),
    secret.toString("base64url"),
    ...["", "a", "ab", "abc"].map(shifted),
  ];
  for (const text of sent) expect(contains(Buffer.from(`x=${text}&y`), secret), text).toBe(true);
  expect(contains(Buffer.from(sent.join()), Buffer.from(wrongPassword))).toBe(false);
});

test("registers, unlocks and logs in, and no request contains a secret", async ({
  context,
  page,
}) => {
  const sentRequests = recordRequests(context);
  const email = newEmail("admin");
  const link = createAdminInvite(email);
  const recoveryKey = await register(page, link, email);

  await test.step("a reload locks the vault and only the right password opens it", async () => {
    await page.reload();
    await expectLockedVault(page);
    await unlock(page, wrongPassword);
    await expect(page.getByRole("alert")).toHaveText("The Master Password is wrong.");
    await unlock(page, password);
    await expectOpenVault(page);
  });

  await test.step("the user logs out and in again", async () => {
    await page.getByRole("button", { name: "Log out" }).click();
    await logIn(page, email, wrongPassword);
    await expect(page.getByRole("alert")).toHaveText("The email or the Master Password is wrong.");
    await logIn(page, email, password);
    await expectOpenVault(page);
  });

  await test.step("nothing is written to the storage of the browser", async () => {
    const stored = await page.evaluate(async () => ({
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
      databases: await indexedDB.databases(),
      caches: await caches.keys(),
    }));
    expect(stored).toEqual({ local: [], session: [], databases: [], caches: [] });
  });

  await test.step("the used link does not work again", async () => {
    await page.goto(link);
    await expect(page.getByRole("alert")).toContainText("This invite link is not valid.");
  });

  await test.step("no request contains a secret", async () => {
    const requests = await sentRequests();
    const registration = requests.find(({ url }) => url.endsWith("/auth/register/"));
    const keys = deriveKeys(registration?.body ?? "", password, recoveryKey);
    // The keys are the right ones, and the search finds what does go to the server.
    expect(keys.derived).toEqual(keys.sentToServer);
    expect(keys.vaultKeys.recovery).toEqual(keys.vaultKeys.master);
    for (const [name, key] of Object.entries(keys.sentToServer)) {
      expect(requests.some(({ bytes }) => contains(bytes, key)), name).toBe(true);
    }
    const secrets = { ...keys.secrets, "wrong password": Buffer.from(wrongPassword) };
    for (const [name, secret] of Object.entries(secrets)) {
      const leaks = requests.filter(({ bytes }) => contains(bytes, secret)).map(({ url }) => url);
      expect(leaks, name).toEqual([]);
    }
  });
});

test("the session cookie is out of reach for scripts and other sites", async ({
  context,
  page,
}) => {
  test.skip(!overHttps, "browsers accept the __Host- prefix only over HTTPS");
  const email = newEmail("cookie");
  await register(page, createAdminInvite(email), email);
  const cookies = await context.cookies();
  const session = cookies.find(({ name }) => name === "__Host-sessionid");
  expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", path: "/" });
  const days = ((session?.expires ?? 0) - Date.now() / 1000) / (24 * 60 * 60);
  expect(days).toBeGreaterThan(6.9);
  expect(days).toBeLessThanOrEqual(7);
  expect(await page.evaluate(() => document.cookie)).not.toContain("sessionid");
});

test("a login request without a CSRF token is refused", async ({ request }) => {
  const response = await request.post("/api/v1/auth/login/", {
    data: { email: newEmail("csrf"), auth_key: Buffer.alloc(32).toString("base64") },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ code: "csrf_failed" });
});

test("five failed logins lock the right password out", async ({ page }) => {
  const email = newEmail("locked");
  await register(page, createAdminInvite(email), email);
  await page.getByRole("button", { name: "Log out" }).click();
  const alert = page.getByRole("alert");
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const answer = page.waitForResponse(/\/auth\/login\/$/);
    await logIn(page, email, wrongPassword);
    expect((await answer).status()).toBe(attempt < 5 ? 400 : 429);
    await expect(alert).toHaveText(attempt < 5 ? /is wrong/ : /Too many failed attempts/);
  }
  const answer = page.waitForResponse(/\/auth\/login\/$/);
  await logIn(page, email, password);
  expect((await answer).status()).toBe(429);
  await expect(alert).toHaveText("Too many failed attempts. Try again in 15 minutes.");
});

test("an expired link does not work", async ({ page }) => {
  const email = newEmail("expired");
  const link = createAdminInvite(email);
  expireInvite(email);
  await page.goto(link);
  await expect(page.getByRole("alert")).toContainText("This invite link is not valid.");
  await expect(page.getByLabel("Master Password", { exact: true })).toHaveCount(0);
});

test("an admin invites someone, who does not become an admin", async ({ browser, page }) => {
  const email = newEmail("admin");
  await register(page, createAdminInvite(email), email);
  const guest = newEmail("guest");
  await page.getByRole("link", { name: "Invite someone" }).click();
  await page.getByLabel("Email").fill(guest);
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByText(/\/register#\w+$/).innerText();

  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  await register(guestPage, link, guest);
  await expect(guestPage.getByText(guest)).toBeVisible();
  await expect(guestPage.getByRole("link", { name: "Invite someone" })).toHaveCount(0);
  await guestContext.close();

  await page.getByRole("button", { name: "Create link" }).click();
  await expect(page.getByRole("alert")).toHaveText("This address already has an account.");
});

test("a registered address cannot be told apart from a new one", async ({ browser, page }) => {
  test.skip(!sendsEmail, "without email, an invite ends as soon as its address is registered");
  const registered = newEmail("registered");
  await register(page, createAdminInvite(registered), registered);

  const unknown = newEmail("new");
  const seen = [];
  for (const email of [registered, unknown]) {
    const context = await browser.newContext();
    const attempt = await context.newPage();
    const answers: string[] = [];
    attempt.on("response", (response) => {
      // The other answers do not depend on the address, and their order changes.
      const step = /\/auth\/(register|verify-email)\/$/.exec(response.url())?.[1];
      const size = response.headers()["content-length"] ?? "unknown";
      if (step) answers.push(`${step}: ${String(response.status())}, ${size} bytes`);
    });
    await prepareRegistration(attempt, forceInvite(email));
    await attempt.getByLabel("Verification code").fill("00000000");
    await attempt.getByRole("button", { name: "Verify" }).click();
    await expect(attempt.getByRole("alert")).toHaveText("The code is wrong.");
    const text = await attempt.locator("main").innerText();
    seen.push({ answers, text: text.replace(email, "*") });
    await context.close();
  }
  expect(seen[0]?.answers).toHaveLength(2);
  expect(seen[0]).toEqual(seen[1]);
  expect(await readCode(unknown)).toMatch(/\d/);
  // Only the owner of the registered address learns it, and the email carries no code.
  expect(await readEmail(registered, "already has an account")).not.toMatch(/^\d{4} \d{4}$/m);
});

test("the vault locks after 15 minutes without activity", async ({ page }) => {
  await page.clock.install();
  const email = newEmail("idle");
  await register(page, createAdminInvite(email), email);
  await page.clock.fastForward("14:00");
  await page.mouse.move(100, 100);
  await page.clock.fastForward("14:00");
  await expectOpenVault(page);
  await page.clock.fastForward("01:01");
  await expectLockedVault(page);
});

test("tabs are locked and logged out together, and leaving the page locks it", async ({
  context,
  page,
}) => {
  const email = newEmail("tabs");
  await register(page, createAdminInvite(email), email);
  const second = await context.newPage();
  await second.goto("/");
  await unlock(second, password);
  await expectOpenVault(second);

  await page.getByRole("button", { name: "Lock" }).click();
  await expectLockedVault(page);
  await expectLockedVault(second);

  await unlock(page, password);
  await expectOpenVault(page);
  await page.goto("/favicon.svg");
  await page.goBack();
  await expectLockedVault(page);

  await second.getByRole("button", { name: "Log out" }).click();
  await expect(second.getByRole("heading", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
});
