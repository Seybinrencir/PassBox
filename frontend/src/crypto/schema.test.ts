// @vitest-environment node
import { describe, expect, it } from "vitest";
import { itemSchema } from "./schema";

const common = { name: "Örnek", folderId: null, favorite: false };
const valid = {
  login: { ...common, type: "login", url: "", username: "", password: "", notes: "" },
  apiKey: {
    ...common,
    type: "apiKey",
    service: "",
    key: "",
    secret: "",
    environment: "test",
    expiresOn: null,
    notes: "",
  },
  ssh: {
    ...common,
    type: "ssh",
    host: "",
    port: 22,
    username: "",
    password: "",
    privateKey: "",
    passphrase: "",
    notes: "",
  },
  database: {
    ...common,
    type: "database",
    engine: "",
    host: "",
    port: null,
    database: "",
    username: "",
    password: "",
    notes: "",
  },
  note: { ...common, type: "note", text: "" },
  folder: { type: "folder", name: "Örnek" },
};

describe.each(Object.entries(valid))("%s", (_type, item) => {
  it("geçerli haliyle kabul edilir", () => {
    expect(itemSchema.parse(item)).toEqual(item);
  });

  it("alanlarından biri eksikse ya da metin değilse reddedilir", () => {
    for (const field of Object.keys(item)) {
      const others = Object.entries(item).filter(([key]) => key !== field);
      expect(itemSchema.safeParse(Object.fromEntries(others)).success, field).toBe(false);
      expect(itemSchema.safeParse({ ...item, [field]: 1.5 }).success, field).toBe(false);
    }
  });

  it("tanınmayan alan taşıyorsa reddedilir", () => {
    expect(itemSchema.safeParse({ ...item, icon: "x" }).success).toBe(false);
  });

  it("adı boşsa reddedilir", () => {
    expect(itemSchema.safeParse({ ...item, name: " \n" }).success).toBe(false);
  });
});

it.each([
  ["portu 0 olan", { ...valid.ssh, port: 0 }],
  ["portu 65536 olan", { ...valid.ssh, port: 65536 }],
  ["portu metin olan", { ...valid.ssh, port: "22" }],
  ["ortamı tanınmayan", { ...valid.apiKey, environment: "staging" }],
  ["takvimde olmayan bir günde biten", { ...valid.apiKey, expiresOn: "2026-02-30" }],
  ["bitişi saat de taşıyan", { ...valid.apiKey, expiresOn: "2026-02-28T00:00:00Z" }],
  ["klasörü bir kimlik olmayan", { ...valid.note, folderId: "İş" }],
  ["klasörün içindeki klasör", { ...valid.folder, folderId: null }],
  ["türü tanınmayan", { ...valid.note, type: "card" }],
])("%s kayıt reddedilir", (_name, item) => {
  expect(itemSchema.safeParse(item).success).toBe(false);
});
