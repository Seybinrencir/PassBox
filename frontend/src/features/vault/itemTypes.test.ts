import { describe, expect, it } from "vitest";
import { itemSchema, type Item } from "../../crypto/schema";
import { FormError } from "../../i18n/errors";
import {
  changedFields,
  connectionAddress,
  emptyItem,
  expiry,
  itemTypes,
  localToday,
  readItem,
  searchText,
  sshCommand,
  subtitle,
  webAddress,
} from "./itemTypes";
import { fold } from "./search";

type Of<T extends Item["type"]> = Extract<Item, { type: T }>;

const folderId = "3f1c9e52-7d4a-4b8e-9a61-0c2d5e8f7b13";

function reader(values: Record<string, string>): (name: string) => string {
  return (name) => values[name] ?? "";
}

function ssh(change: Partial<Of<"ssh">> = {}): Of<"ssh"> {
  return {
    ...(emptyItem("ssh") as Of<"ssh">),
    name: "Web server",
    host: "203.0.113.7",
    username: "deploy",
    ...change,
  };
}

function database(change: Partial<Of<"database">> = {}): Of<"database"> {
  return {
    ...(emptyItem("database") as Of<"database">),
    name: "Orders",
    engine: "postgresql",
    host: "db.example.com",
    port: 5432,
    database: "orders",
    username: "app",
    password: "s3cr3t",
    ...change,
  };
}

describe("a form", () => {
  it.each(itemTypes)("of a new %s gives an item that the format accepts", (type) => {
    const item = { ...emptyItem(type), name: "Bir ad" };
    expect(itemSchema.safeParse(item).success).toBe(true);
    // The environment is a list in the form, it always sends one of its values.
    expect(readItem(type, reader({ name: "Bir ad", environment: "live" }))).toEqual(item);
  });

  it("is read with its folder, its favorite mark and every field", () => {
    const values = {
      name: "Banka",
      url: "https://bank.example",
      username: "ayse",
      password: "  boşluklu parola  ",
      notes: "satır 1\nsatır 2",
      folderId,
      favorite: "on",
    };
    expect(readItem("login", reader(values))).toEqual({ type: "login", ...values, favorite: true });
  });

  it("reads an empty port and an empty date as nothing", () => {
    expect(readItem("ssh", reader({ name: "x", port: " " }))).toMatchObject({ port: null });
    const key = readItem("apiKey", reader({ name: "x", environment: "test", expiresOn: "" }));
    expect(key).toMatchObject({ environment: "test", expiresOn: null });
    expect(readItem("ssh", reader({ name: "x", port: "2222" }))).toMatchObject({ port: 2222 });
  });

  it.each<[string, Item["type"], Record<string, string>, string]>([
    ["without a name", "login", { name: "" }, "item.nameMissing"],
    ["with a name of spaces", "note", { name: "   " }, "item.nameMissing"],
    ["with port 0", "ssh", { name: "x", port: "0" }, "item.portInvalid"],
    ["with port 65536", "database", { name: "x", port: "65536" }, "item.portInvalid"],
    ["with a fractional port", "ssh", { name: "x", port: "22.5" }, "item.portInvalid"],
    ["with a port that is not a number", "ssh", { name: "x", port: "abc" }, "item.portInvalid"],
    ["with month 13", "apiKey", { name: "x", expiresOn: "2027-13-01" }, "item.dateInvalid"],
    ["with an unknown environment", "apiKey", { name: "x", environment: "prod" }, "error.invalid"],
  ])("is refused %s", (_name, type, values, text) => {
    const read = () => readItem(type, reader({ environment: "live", ...values }));
    expect(read).toThrow(FormError);
    expect(read).toThrow(text);
  });
});

describe("the search", () => {
  it("looks at every field except passwords, keys and passphrases", () => {
    const items: Item[] = [
      {
        ...(emptyItem("login") as Of<"login">),
        name: "n",
        url: "u.example",
        username: "un",
        password: "SECRET1",
        notes: "no",
      },
      {
        ...(emptyItem("apiKey") as Of<"apiKey">),
        name: "n",
        service: "sv",
        key: "SECRET2",
        secret: "SECRET3",
        notes: "no",
      },
      ssh({ password: "SECRET4", privateKey: "SECRET5", passphrase: "SECRET6", notes: "no" }),
      database({ password: "SECRET7", notes: "no" }),
    ];
    for (const item of items) {
      const words = searchText(item);
      expect(words).not.toContain("secret");
      expect(words).toContain("no");
    }
    expect(searchText(items[0] as Item)).toBe(fold("n\nu.example\nun\nno"));
    expect(searchText(ssh())).toContain("deploy");
    expect(searchText(database())).toContain("postgresql\ndb.example.com");
  });

  it("finds a note by its text and a folder by its name", () => {
    const note = { ...(emptyItem("note") as Of<"note">), name: "Wi-Fi", text: "Işık" };
    expect(searchText(note)).toBe("wi-fi\nisik");
    expect(searchText({ type: "folder", name: "İş" })).toBe("is");
  });
});

describe("a conflict", () => {
  it("names the fields that the other version changed, and no values", () => {
    const changed = ssh({ name: "New", port: 2222, privateKey: "KEY", favorite: true, folderId });
    expect(changedFields(ssh(), changed)).toEqual([
      "field.name",
      "field.port",
      "field.privateKey",
      "field.folder",
      "field.favorite",
    ]);
    expect(changedFields(ssh(), ssh())).toEqual([]);
    expect(changedFields({ type: "folder", name: "A" }, { type: "folder", name: "B" })).toEqual([
      "field.name",
    ]);
  });
});

describe("the list", () => {
  it("never shows a secret as the second line", () => {
    const login = { ...(emptyItem("login") as Of<"login">), name: "n", password: "SECRET" };
    expect(subtitle({ ...login, username: "ayse" })).toBe("ayse");
    expect(subtitle({ ...login, url: "https://bank.example/login?next=1" })).toBe("bank.example");
    expect(subtitle({ ...login, url: "bank.example:8443/x" })).toBe("bank.example:8443");
    expect(subtitle(ssh())).toBe("deploy@203.0.113.7");
    expect(subtitle(ssh({ username: "" }))).toBe("203.0.113.7");
    expect(subtitle(database())).toBe("postgresql · db.example.com");
    expect(subtitle({ ...(emptyItem("note") as Of<"note">), name: "n", text: "SECRET" })).toBe("");
  });
});

describe("a link", () => {
  it.each([
    ["https://bank.example/login", "https://bank.example/login"],
    ["  HTTP://bank.example  ", "HTTP://bank.example"],
    ["bank.example", "https://bank.example"],
    ["bank.example:8443/giris?x=1", "https://bank.example:8443/giris?x=1"],
  ])("opens the web address %j", (url, link) => {
    expect(webAddress(url)).toBe(link);
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
    "file:///etc/passwd",
    "ftp://files.example",
    "localhost",
    "not an address",
    "",
  ])("is not made from %j", (url) => {
    expect(webAddress(url)).toBeNull();
  });
});

describe("the ssh command", () => {
  it.each<[Partial<Of<"ssh">>, string | null]>([
    [{}, "ssh deploy@203.0.113.7"],
    [{ port: 22 }, "ssh deploy@203.0.113.7"],
    [{ port: 2222 }, "ssh -p 2222 deploy@203.0.113.7"],
    [{ username: "" }, "ssh 203.0.113.7"],
    [{ host: "  example.com " }, "ssh deploy@example.com"],
    [{ username: "o'neil; rm -rf ~" }, "ssh 'o'\\''neil; rm -rf ~@203.0.113.7'"],
    [{ host: "$(reboot)" }, "ssh 'deploy@$(reboot)'"],
    [{ host: "" }, null],
  ])("for %j is %j", (change, command) => {
    expect(sshCommand(ssh(change))).toBe(command);
  });
});

describe("the connection address", () => {
  it.each<[Partial<Of<"database">>, string | null]>([
    [{}, "postgresql://app:s3cr3t@db.example.com:5432/orders"],
    [{ engine: " PostgreSQL " }, "postgresql://app:s3cr3t@db.example.com:5432/orders"],
    [
      { password: "p@ss:w/rd?#%" },
      "postgresql://app:p%40ss%3Aw%2Frd%3F%23%25@db.example.com:5432/orders",
    ],
    [{ username: "ayşe" }, "postgresql://ay%C5%9Fe:s3cr3t@db.example.com:5432/orders"],
    [{ password: "" }, "postgresql://app@db.example.com:5432/orders"],
    [{ username: "", password: "" }, "postgresql://db.example.com:5432/orders"],
    [{ host: "2001:db8::1" }, "postgresql://app:s3cr3t@[2001:db8::1]:5432/orders"],
    [{ port: null, database: "" }, "postgresql://app:s3cr3t@db.example.com"],
    [{ database: "a/b" }, "postgresql://app:s3cr3t@db.example.com:5432/a%2Fb"],
    [{ engine: "mongodb+srv" }, "mongodb+srv://app:s3cr3t@db.example.com:5432/orders"],
    [{ engine: "" }, null],
    [{ engine: "SQL Server" }, null],
    [{ engine: "javascript:alert(1)//" }, null],
    [{ host: "" }, null],
  ])("for %j is %j", (change, address) => {
    expect(connectionAddress(database(change))).toBe(address);
  });
});

describe("an API key", () => {
  const key = (expiresOn: string | null): Item => ({
    ...(emptyItem("apiKey") as Of<"apiKey">),
    name: "n",
    expiresOn,
  });

  it.each<[string | null, ReturnType<typeof expiry>]>([
    ["2026-12-20", "expired"],
    ["2026-12-21", "soon"],
    ["2027-01-20", "soon"],
    ["2027-01-21", null],
    [null, null],
  ])("that expires on %s is %s on 2026-12-21", (expiresOn, state) => {
    expect(expiry(key(expiresOn), "2026-12-21")).toBe(state);
  });

  it("counts the days across a month and a leap day", () => {
    expect(expiry(key("2028-03-30"), "2028-02-29")).toBe("soon");
    expect(expiry(key("2028-03-31"), "2028-02-29")).toBeNull();
  });

  it("is the only type that expires", () => {
    expect(expiry(ssh(), "2026-12-21")).toBeNull();
  });
});

it("takes today from the clock of the user", () => {
  expect(localToday(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  expect(localToday(new Date(2026, 11, 31, 0, 0))).toBe("2026-12-31");
});
