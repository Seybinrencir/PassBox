import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../api/account";
import type { Item } from "../../crypto/schema";
import { I18nProvider } from "../../i18n/I18nProvider";
import type { PasswordChecker } from "../auth/passwordCheck";
import { VaultContext } from "../vault/vaultContext";
import type { Entry, VaultStore } from "../vault/vaultStore";
import { PasswordReportPage } from "./PasswordReportPage";

const score = vi.hoisted(() => vi.fn<PasswordChecker["score"]>());
vi.mock("../auth/passwordCheck", async (original) => ({
  ...(await original<typeof import("../auth/passwordCheck")>()),
  PasswordChecker: class {
    score = score;
    close = vi.fn();
  },
}));

const scores = new Map([
  ["123456", 0],
  ["shared password", 4],
]);

function login(id: string, name: string, password: string): Entry {
  const item: Item = {
    type: "login",
    name,
    folderId: null,
    favorite: false,
    url: "",
    username: "",
    password,
    notes: "",
  };
  return { id, revision: 1, item, search: "" };
}

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  score.mockImplementation((password) => Promise.resolve(scores.get(password) ?? 4));
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(entries: Entry[]) {
  // The same object every time, as the real store gives it.
  const state = { status: "ready", entries, faulty: [] };
  const store = { subscribe: () => () => undefined, getState: () => state };
  render(
    <I18nProvider>
      <VaultContext value={store as unknown as VaultStore}>
        <MemoryRouter>
          <PasswordReportPage account={{ email: "ayse@example.com" } as Account} />
        </MemoryRouter>
      </VaultContext>
    </I18nProvider>,
  );
}

it("lists the weak passwords and the ones that more than one item uses", async () => {
  show([
    login("1", "Forum", "123456"),
    login("2", "Bank", "shared password"),
    login("3", "Mail", "shared password"),
    login("4", "Shop", "unique and strong"),
  ]);
  expect(screen.getByRole("status").textContent).toBe("Checking your passwords…");
  const weak = await screen.findByRole("region", { name: "Weak passwords: 1" });
  expect(Array.from(weak.querySelectorAll("a"), (link) => link.textContent)).toEqual(["Forum"]);
  expect(weak.querySelector("a")?.getAttribute("href")).toBe("/items/1");
  const reused = screen.getByRole("region", { name: "Passwords used in more than one item: 1" });
  expect(Array.from(reused.querySelectorAll("a"), (link) => link.textContent)).toEqual([
    "Bank",
    "Mail",
  ]);
});

it("says so when there is nothing to change", async () => {
  show([login("1", "Shop", "unique and strong")]);
  expect(await screen.findByText(/^None of your passwords is weak/)).toBeDefined();
});
