// @vitest-environment node
import { describe, expect, it } from "vitest";
import { itemSchema } from "./schema";

const common = { name: "Example", folderId: null, favorite: false };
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
  folder: { type: "folder", name: "Example" },
};

describe.each(Object.entries(valid))("%s", (_type, item) => {
  it("is accepted in its valid form", () => {
    expect(itemSchema.parse(item)).toEqual(item);
  });

  it("is rejected if a field is missing or has the wrong type", () => {
    for (const field of Object.keys(item)) {
      const others = Object.entries(item).filter(([key]) => key !== field);
      expect(itemSchema.safeParse(Object.fromEntries(others)).success, field).toBe(false);
      expect(itemSchema.safeParse({ ...item, [field]: 1.5 }).success, field).toBe(false);
    }
  });

  it("is rejected if it has an unknown field", () => {
    expect(itemSchema.safeParse({ ...item, icon: "x" }).success).toBe(false);
  });

  it("is rejected if its name is empty", () => {
    expect(itemSchema.safeParse({ ...item, name: " \n" }).success).toBe(false);
  });
});

it.each([
  ["with port 0", { ...valid.ssh, port: 0 }],
  ["with port 65536", { ...valid.ssh, port: 65536 }],
  ["with a port given as text", { ...valid.ssh, port: "22" }],
  ["with an unknown environment", { ...valid.apiKey, environment: "staging" }],
  ["that expires on a day that does not exist", { ...valid.apiKey, expiresOn: "2026-02-30" }],
  ["with a time in its expiry date", { ...valid.apiKey, expiresOn: "2026-02-28T00:00:00Z" }],
  ["with a folder that is not an ID", { ...valid.note, folderId: "Work" }],
  ["for a folder inside a folder", { ...valid.folder, folderId: null }],
  ["with an unknown type", { ...valid.note, type: "card" }],
])("rejects an item %s", (_name, item) => {
  expect(itemSchema.safeParse(item).success).toBe(false);
});
