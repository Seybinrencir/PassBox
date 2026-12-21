import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { expectLockedVault, expectOpenVault, password, register, unlock } from "./account";
import { createAdminInvite, dumpDatabase, insertItems, newEmail } from "./installation";
import { contains, deriveKeys, recordRequests } from "./traffic";

/** Labels and what to type into them: a checkbox takes true, a list the text of an option. */
type Fields = Record<string, string | boolean>;

/** A random part in every value, so that a search finds it only where the test put it. */
function newTag(): string {
  return randomUUID().slice(0, 8);
}

async function newVault(page: Page, name: string): Promise<string> {
  const email = newEmail(name);
  await register(page, createAdminInvite(email), email);
  return email;
}

async function openList(page: Page): Promise<void> {
  await page.getByRole("link", { name: "PassBox" }).click();
  await expectOpenVault(page);
}

async function fill(page: Page, fields: Fields): Promise<void> {
  for (const [label, value] of Object.entries(fields)) {
    const field = page.getByLabel(label, { exact: true });
    if (typeof value === "boolean") await field.setChecked(value);
    else if (await field.evaluate((element) => element instanceof HTMLSelectElement)) {
      await field.selectOption({ label: value });
    } else await field.fill(value);
  }
}

async function startItem(page: Page, type: string): Promise<void> {
  await openList(page);
  await page.getByRole("link", { name: "New item" }).click();
  await page.getByRole("link", { name: startingWith(type) }).click();
}

/** Saves the form and waits for the item. */
async function save(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

async function addItem(page: Page, type: string, fields: Fields & { Name: string }) {
  await startItem(page, type);
  await fill(page, fields);
  await save(page, fields.Name);
}

function startingWith(text: string): RegExp {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}`);
}

/** A row of the list. Its name starts with the name of the item. */
function row(page: Page, name: string) {
  return page.getByRole("link", { name: startingWith(name) });
}

async function openItem(page: Page, name: string): Promise<void> {
  await openList(page);
  await row(page, name).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

/** The number of items that the list shows. */
async function expectCount(page: Page, items: number): Promise<void> {
  const text =
    items === 0
      ? "No item matches your search."
      : `${items.toLocaleString("en-US")} item${items === 1 ? "" : "s"}`;
  // CSS and not the role: working out the role of thousands of rows made the test itself slow.
  const status = page.locator("[role=status]", { hasText: new RegExp(`^${text}$`) });
  await expect(status).toBeVisible();
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

/** Only Chromium lets a test read the clipboard. */
async function allowClipboard(context: BrowserContext, browserName: string): Promise<boolean> {
  if (browserName !== "chromium") return false;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  return true;
}

test("items of five types are added, found, changed and deleted, and stay encrypted", async ({
  browserName,
  context,
  page,
}) => {
  const clipboard = await allowClipboard(context, browserName);
  const sentRequests = recordRequests(context);
  const email = await newVault(page, "items");
  const tag = newTag();
  const folder = { Name: `İş hesapları ${tag}` };
  const login = {
    Name: `Banka ${tag}`,
    "Website address": `bank-${tag}.example`,
    Username: `ayşe.yılmaz.${tag}`,
    Notes: `Güvenlik sorusu: ilk okulum ${tag}`,
    Folder: folder.Name,
    Favorite: true,
  };
  const expiresOn = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const apiKey = {
    Name: `Ödeme servisi ${tag}`,
    Service: `payments-${tag}.example`,
    Key: `pk_test_${tag}_51Hçğü`,
    "Secret key": `sk_test_${tag}_9fXöş`,
    Environment: "Test",
    "Expires on": expiresOn,
  };
  const ssh = {
    Name: `Web sunucusu ${tag}`,
    Host: `ssh-${tag}.example`,
    Port: "2222",
    Username: `deploy-${tag}`,
    "Private key": [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      `b3BlbnNzaC1rZXktdjE${tag}`,
      "-----END OPENSSH PRIVATE KEY-----",
    ].join("\n"),
    "Key passphrase": `anahtar parolası ${tag}`,
  };
  const database = {
    Name: `Siparişler ${tag}`,
    "Database type": "postgresql",
    Host: `db-${tag}.example`,
    Port: "5432",
    "Database name": `siparisler_${tag}`,
    Username: `uygulama_${tag}`,
    Password: `p@ss:w/rd ${tag}`,
  };
  const note = { Name: `Wi-Fi ${tag}`, Text: `Işıklı oda ${tag}: anahtar 4815162342` };
  let generated = "";

  await test.step("five types and a folder are added", async () => {
    await addItem(page, "Folder", folder);
    await startItem(page, "Login");
    await fill(page, login);
    await page.getByRole("button", { name: "Generate a password" }).click();
    // The keyboard moves the slider the way a user does, and React sees the change.
    await page.getByLabel(/^Length/).press("End");
    await page.getByRole("button", { name: "Use this password" }).click();
    generated = await page.getByLabel("Password", { exact: true }).inputValue();
    expect(generated).toHaveLength(64);
    await save(page, login.Name);
    await addItem(page, "API key", apiKey);
    await addItem(page, "SSH", ssh);
    await addItem(page, "Database", database);
    await addItem(page, "Secure note", note);
    await openList(page);
    await expectCount(page, 5);
    await expect(row(page, apiKey.Name)).toContainText("Expires soon");
  });

  await test.step("the search ignores case and accents and skips secrets", async () => {
    const search = page.getByLabel("Search", { exact: true });
    await search.fill(`isikli ODA ${tag}`);
    await expectCount(page, 1);
    await expect(row(page, note.Name)).toBeVisible();
    await search.fill(`AYSE.yilmaz.${tag}`);
    await expectCount(page, 1);
    await expect(row(page, login.Name)).toBeVisible();
    for (const secret of [generated, apiKey.Key, ssh["Key passphrase"], database.Password]) {
      await search.fill(secret);
      await expectCount(page, 0);
    }
    await search.fill(tag);
    await expectCount(page, 5);
    await search.fill("");
  });

  await test.step("folders and favorites narrow the list", async () => {
    const show = page.getByLabel("Show", { exact: true });
    await show.selectOption({ label: "Favorites" });
    await expectCount(page, 1);
    await show.selectOption({ label: folder.Name });
    await expectCount(page, 1);
    await expect(row(page, login.Name)).toBeVisible();
    await show.selectOption({ label: "No folder" });
    await expectCount(page, 4);
    await show.selectOption({ label: "All items" });
    await expectCount(page, 5);
  });

  await test.step("secrets stay hidden until shown, and are copied", async () => {
    await openItem(page, login.Name);
    await expect(page.getByText(generated)).toHaveCount(0);
    await page.getByRole("button", { name: "Show Password" }).click();
    await expect(page.getByText(generated)).toBeVisible();
    await page.getByRole("button", { name: "Copy Password" }).click();
    // Whether another engine has a clipboard depends on the computer that runs the test.
    if (clipboard) {
      await expect(page.getByText("Copied. It leaves the clipboard in 30 seconds.")).toBeVisible();
      expect(await readClipboard(page)).toBe(generated);
    }

    await openItem(page, ssh.Name);
    await page.getByRole("button", { name: "Copy ssh command" }).click();
    const command = `ssh -p 2222 ${ssh.Username}@${ssh.Host}`;
    if (clipboard) expect(await readClipboard(page)).toBe(command);

    await openItem(page, database.Name);
    await page.getByRole("button", { name: "Copy connection address" }).click();
    const credentials = `${database.Username}:${encodeURIComponent(database.Password)}`;
    const target = `${database.Host}:5432/${database["Database name"]}`;
    const address = `postgresql://${credentials}@${target}`;
    if (clipboard) expect(await readClipboard(page)).toBe(address);
  });

  await test.step("an item is changed and another one deleted", async () => {
    await openItem(page, login.Name);
    await page.getByRole("link", { name: "Edit" }).click();
    login.Username = `ayşe.kaya.${tag}`;
    await fill(page, { Username: login.Username });
    await save(page, login.Name);
    await expect(page.getByText(login.Username)).toBeVisible();

    await openItem(page, note.Name);
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Yes, delete" }).click();
    await expectOpenVault(page);
    await expectCount(page, 4);
  });

  await test.step("the items are there after the vault is unlocked again", async () => {
    await page.reload();
    await expectLockedVault(page);
    await unlock(page, password);
    await expectCount(page, 4);
    await openItem(page, ssh.Name);
    await expect(page.getByText(ssh.Host)).toBeVisible();
    await expect(page.getByText("2222")).toBeVisible();
    await openItem(page, login.Name);
    await expect(page.getByText(login.Username)).toBeVisible();
    await expect(page.getByText(`Folder: ${folder.Name}`)).toBeVisible();
  });

  await test.step("no request and no database row contains what was typed", async () => {
    const typed: Record<string, string> = { "generated password": generated };
    for (const [type, fields] of Object.entries({ folder, login, apiKey, ssh, database, note })) {
      for (const [label, value] of Object.entries(fields)) {
        if (typeof value === "string" && value.includes(tag)) typed[`${type} ${label}`] = value;
      }
    }
    const requests = await sentRequests();
    const dump = dumpDatabase();
    // The search finds what is stored as it is.
    expect(contains(dump, Buffer.from(email))).toBe(true);
    for (const [name, value] of Object.entries(typed)) {
      const secret = Buffer.from(value);
      const leaks = requests.filter(({ bytes }) => contains(bytes, secret)).map(({ url }) => url);
      expect(leaks, name).toEqual([]);
      expect(contains(dump, secret), `${name} in the database`).toBe(false);
    }
  });
});

test("an item over 64 KB is refused before it is sent", async ({ page }) => {
  await newVault(page, "large");
  await startItem(page, "Secure note");
  await fill(page, { Name: "Büyük not", Text: "x".repeat(70_000) });
  const sent = page.waitForRequest(/\/items\/$/, { timeout: 2000 }).catch(() => null);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/This item is too large/);
  expect(await sent).toBeNull();
});

test("a save that ends after the user has left does not take them back", async ({ page }) => {
  await newVault(page, "leave");
  await startItem(page, "Secure note");
  await fill(page, { Name: "Yavaş not", Text: "Sunucu geç cevap veriyor" });
  let answer: () => void = () => undefined;
  await page.route(/\/items\/$/, async (route) => {
    if (route.request().method() === "POST") {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
    }
    await route.continue();
  });
  const saved = page.waitForResponse(/\/items\/$/);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await openList(page);
  answer();
  expect((await saved).status()).toBe(201);
  await expectCount(page, 1);
  await expectOpenVault(page);
});

test("a delete that ends after the user has left does not take them back", async ({ page }) => {
  await newVault(page, "leave-delete");
  await addItem(page, "Secure note", { Name: "Silinecek", Text: "x" });
  await addItem(page, "Secure note", { Name: "Kalacak", Text: "y" });
  await openItem(page, "Silinecek");
  let answer: () => void = () => undefined;
  await page.route(/\/items\/[^/]+\/\?revision=1$/, async (route) => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    await route.continue();
  });
  const deleted = page.waitForResponse(/\?revision=1$/);
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await openItem(page, "Kalacak");
  answer();
  expect((await deleted).status()).toBe(204);
  await expect(page.getByRole("heading", { name: "Kalacak", exact: true })).toBeVisible();
  await openList(page);
  await expectCount(page, 1);
});

test("a copied secret leaves the clipboard after 30 seconds", async ({
  browserName,
  context,
  page,
}) => {
  test.skip(!(await allowClipboard(context, browserName)), "only Chromium lets a test read it");
  await page.clock.install();
  await newVault(page, "clipboard");
  await addItem(page, "Login", { Name: "Posta", Password: "kısa ömürlü parola" });
  await page.getByRole("button", { name: "Copy Password" }).click();
  expect(await readClipboard(page)).toBe("kısa ömürlü parola");
  await page.clock.fastForward("00:29");
  expect(await readClipboard(page)).toBe("kısa ömürlü parola");
  await page.clock.fastForward("00:02");
  await expect.poll(() => readClipboard(page)).toBe("");
  await expect(page.getByText("Copied.")).toHaveCount(0);
});

test("an item changed in two tabs loses nothing, and the second tab is warned", async ({
  context,
  page,
}) => {
  await newVault(page, "conflict");
  const name = "Ortak hesap";
  await addItem(page, "Login", { Name: name, Username: "ilk", Notes: "" });
  const second = await context.newPage();
  await second.goto("/");
  await unlock(second, password);
  await openItem(second, name);

  await page.getByRole("link", { name: "Edit" }).click();
  await fill(page, { Notes: "Birinci sekmenin notu" });
  await save(page, name);

  await second.getByRole("link", { name: "Edit" }).click();
  await fill(second, { Username: "ikinci" });
  await second.getByRole("button", { name: "Save", exact: true }).click();
  const secondWarning = second.getByRole("alert");
  await expect(secondWarning).toContainText("This item was changed in another tab");
  await expect(secondWarning).toContainText("What was changed there: Notes.");
  // What the user typed is still there, and nothing was written over.
  await expect(second.getByLabel("Username", { exact: true })).toHaveValue("ikinci");
  await second.getByRole("button", { name: "Save my version" }).click();
  await expect(second.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(second.getByText("ikinci")).toBeVisible();

  // The first tab still has the older version, so it is warned too, and keeps the newest one.
  await page.getByRole("link", { name: "Edit" }).click();
  await fill(page, { Username: "üçüncü" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const warning = page.getByRole("alert");
  await expect(warning).toContainText("What was changed there: Username and Notes.");
  await page.getByRole("button", { name: "Discard my changes" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("ikinci")).toBeVisible();
  await expect(page.getByText("üçüncü")).toHaveCount(0);
});

interface Registration {
  vault_id: string;
}

/** Encrypts an item outside the browser, by docs/crypto.md, as another device would. */
function encryptItem(vaultKey: Buffer, vaultId: string, item: object) {
  const id = randomUUID();
  const json = Buffer.from(JSON.stringify(item));
  const padded = Buffer.alloc(Math.ceil(json.length / 256) * 256, " ");
  json.copy(padded);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey, nonce);
  cipher.setAAD(Buffer.from(`passbox/item/v1/${vaultId}/${id}/1`));
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);
  return {
    id,
    version: 1,
    revision: 1,
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function bigVaultItem(index: number): object {
  const name = `Hesap ${String(index).padStart(4, "0")}`;
  const common = { name, folderId: null, favorite: false };
  const notes = `Kayıt ${String(index)} için not: ${"ayrıntı ".repeat(index % 20)}`;
  switch (index % 5) {
    case 0:
      return { type: "note", ...common, text: notes };
    case 1:
      return {
        type: "apiKey",
        ...common,
        service: `servis-${String(index)}.example`,
        key: randomBytes(24).toString("base64url"),
        secret: randomBytes(32).toString("base64url"),
        environment: "live",
        expiresOn: null,
        notes,
      };
    case 2:
      return {
        type: "ssh",
        ...common,
        host: `sunucu-${String(index)}.example`,
        port: 22,
        username: "deploy",
        password: "",
        privateKey: randomBytes(300).toString("base64"),
        passphrase: randomBytes(12).toString("base64url"),
        notes,
      };
    case 3:
      return {
        type: "database",
        ...common,
        engine: "postgresql",
        host: `db-${String(index)}.example`,
        port: 5432,
        database: "uygulama",
        username: `kullanici${String(index)}`,
        password: randomBytes(18).toString("base64url"),
        notes,
      };
    default:
      return {
        type: "login",
        ...common,
        url: `https://site-${String(index)}.example/giris`,
        username: `kullanici${String(index)}`,
        password: randomBytes(18).toString("base64url"),
        notes,
      };
  }
}

test("unlocking and searching stay quick with 2,000 items", async ({ browserName, page }) => {
  const email = newEmail("large");
  const registration = page.waitForRequest((request) => request.url().endsWith("/auth/register/"));
  const recoveryKey = await register(page, createAdminInvite(email), email);
  const body = (await registration).postData() ?? "";
  const vaultId = (JSON.parse(body) as Registration).vault_id;
  const vaultKey = deriveKeys(body, password, recoveryKey).secrets.VEK;

  const items = Array.from({ length: 1999 }, (_, index) => bigVaultItem(index + 1));
  items.push({ type: "note", name: "Işıklı oda", text: "Kapı kodu", folderId: null, favorite: false });
  insertItems(
    vaultId,
    items.map((item) => encryptItem(vaultKey, vaultId, item)),
  );

  await page.reload();
  await expectLockedVault(page);
  const longTasks = browserName === "chromium";
  if (longTasks) {
    await page.evaluate(() => {
      const durations: number[] = [];
      Object.assign(window, { longTasks: durations });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) durations.push(entry.duration);
      }).observe({ type: "longtask" });
    });
  }

  let started = Date.now();
  await unlock(page, password);
  await expectCount(page, 2000);
  const unlocked = Date.now() - started;

  const search = page.getByLabel("Search", { exact: true });
  started = Date.now();
  await search.pressSequentially("isikli");
  await expectCount(page, 1);
  const typed = Date.now() - started;
  started = Date.now();
  await search.fill("kullanici1999");
  await expectCount(page, 1);
  const searched = Date.now() - started;
  await search.fill("");
  await expectCount(page, 2000);

  const longest = longTasks
    ? await page.evaluate(() => {
        const { longTasks: durations } = window as unknown as { longTasks: number[] };
        return Math.round(Math.max(0, ...durations));
      })
    : null;
  const timings = [
    `unlocked and listed in ${String(unlocked)} ms`,
    `typed a search in ${String(typed)} ms`,
    `searched again in ${String(searched)} ms`,
    `longest task ${longest === null ? "not measured" : `${String(longest)} ms`}`,
  ].join(", ");
  test.info().annotations.push({ type: "2,000 items", description: timings });
  console.log(`2,000 items in ${browserName}: ${timings}`);
  expect(unlocked).toBeLessThan(10_000);
  expect(typed).toBeLessThan(3000);
  expect(searched).toBeLessThan(1000);
});
