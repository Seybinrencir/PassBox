import { expect, it, vi } from "vitest";
import type { Item } from "../../crypto/schema";
import type { Entry } from "../vault/vaultStore";
import { makeReport, passwordsIn, type StoredPassword } from "./passwordReport";

const common = { folderId: null, favorite: false };

function entry(id: string, item: Item): Entry {
  return { id, revision: 1, item, search: "" };
}

function login(id: string, password: string): Entry {
  return entry(id, {
    type: "login",
    ...common,
    name: `Forum ${id}`,
    url: "https://forum.example.com",
    username: "ayse",
    password,
    notes: "",
  });
}

function ssh(id: string, password: string, passphrase: string): Entry {
  return entry(id, {
    type: "ssh",
    ...common,
    name: `Server ${id}`,
    host: "server.example.com",
    port: 22,
    username: "deploy",
    password,
    privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----",
    passphrase,
    notes: "",
  });
}

function where(passwords: StoredPassword[]): string[] {
  return passwords.map(({ entry: { id }, field }) => `${id} ${field}`);
}

it("looks only at the passwords that people choose", () => {
  const entries = [
    login("1", "password 1"),
    login("2", ""),
    ssh("3", "password 3", "passphrase 3"),
    entry("4", {
      type: "database",
      ...common,
      name: "Accounts",
      engine: "PostgreSQL",
      host: "db.example.com",
      port: 5432,
      database: "accounts",
      username: "app",
      password: "password 4",
      notes: "",
    }),
    entry("5", {
      type: "apiKey",
      ...common,
      name: "Payments",
      service: "Payments",
      key: "key",
      secret: "secret",
      environment: "live",
      expiresOn: null,
      notes: "",
    }),
    entry("6", { type: "note", ...common, name: "Note", text: "password 6" }),
    entry("7", { type: "folder", name: "Work" }),
  ];
  expect(where(passwordsIn(entries))).toEqual([
    "1 password",
    "3 password",
    "3 passphrase",
    "4 password",
  ]);
});

it("finds weak passwords and the ones that more than one item uses", async () => {
  const scores = new Map([
    ["123456", 0],
    ["somewhat", 2],
    ["shared", 3],
    ["strong", 4],
  ]);
  const score = vi.fn((password: string) => Promise.resolve(scores.get(password) ?? 4));
  const report = await makeReport(
    [
      login("1", "123456"),
      login("2", "somewhat"),
      login("3", "shared"),
      login("4", "strong"),
      ssh("5", "shared", "shared"),
      // The same password twice in one item is not a second place.
      ssh("6", "strong 6", "strong 6"),
    ],
    score,
  );
  expect(where(report.weak)).toEqual(["1 password", "2 password"]);
  expect(report.reused.map(where)).toEqual([["3 password", "5 password", "5 passphrase"]]);
});

it("tells zxcvbn the words of the item, which an attacker would try first", async () => {
  const score = vi.fn(() => Promise.resolve(4));
  await makeReport([login("1", "forum ayse")], score);
  expect(score).toHaveBeenCalledWith(
    "forum ayse",
    expect.arrayContaining(["Forum", "ayse", "forum", "example"]),
  );
});
