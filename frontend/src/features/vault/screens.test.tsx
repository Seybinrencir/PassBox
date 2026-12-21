import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Item } from "../../crypto/schema";
import { I18nProvider } from "../../i18n/I18nProvider";
import { EditItem } from "./ItemForm";
import { ItemList } from "./ItemList";
import { searchText } from "./itemTypes";
import { ItemView } from "./ItemView";
import { VaultContext, type ListView } from "./vaultContext";
import { ItemConflict, type Entry, type VaultState, type VaultStore } from "./vaultStore";

const save = vi.fn<VaultStore["save"]>();
const remove = vi.fn<VaultStore["delete"]>();

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function entry(id: string, change: Partial<Extract<Item, { type: "login" }>> = {}): Entry {
  const item: Item = {
    type: "login",
    name: `Hesap ${id}`,
    url: "",
    username: "ayse",
    password: "parola",
    notes: "",
    folderId: null,
    favorite: false,
    ...change,
  };
  return { id, revision: 1, item, search: searchText(item) };
}

function show(path: string, entries: Entry[]) {
  const state: VaultState = { status: "ready", entries, faulty: [] };
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
    save,
    delete: remove,
  } as unknown as VaultStore;
  let view: ListView = { query: "", filter: "all" };
  render(
    <I18nProvider>
      <VaultContext value={store}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/"
              element={
                <ItemList
                  view={view}
                  onViewChange={(next) => {
                    view = next;
                  }}
                />
              }
            />
            <Route path="/items/:id" element={<ItemView onShowFolder={() => undefined} />} />
            <Route path="/items/:id/edit" element={<EditItem />} />
          </Routes>
        </MemoryRouter>
      </VaultContext>
    </I18nProvider>,
  );
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("moves the keyboard to the delete question and back when it is cancelled", () => {
  show("/items/a", [entry("a")]);
  press("Delete");
  expect(screen.getByRole("group", { name: /Delete this item\?/ })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  press("Cancel");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));
  expect(remove).not.toHaveBeenCalled();
});

it("keeps what was typed when the item changed elsewhere, and names what changed", async () => {
  const mine = entry("a");
  const theirs = { ...entry("a", { notes: "their note" }), revision: 2 };
  show("/items/a/edit", [mine]);
  save.mockRejectedValueOnce(new ItemConflict(theirs));
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "ayse.kaya" } });
  press("Save");

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("This item was changed in another tab");
  expect(alert.textContent).toContain("What was changed there: Notes.");
  expect(screen.getByLabelText<HTMLInputElement>("Username").value).toBe("ayse.kaya");
  expect(save).toHaveBeenLastCalledWith({ ...mine.item, username: "ayse.kaya" }, mine);

  // Saving again writes over the version that is current now.
  save.mockResolvedValueOnce({ ...theirs, revision: 3 });
  press("Save my version");
  await vi.waitFor(() => {
    expect(save).toHaveBeenLastCalledWith({ ...mine.item, username: "ayse.kaya" }, theirs);
  });
});

// Role queries over hundreds of rows are slow in jsdom, more so while the other files run.
it("draws the list 100 rows at a time", { timeout: 20_000 }, () => {
  const entries = Array.from({ length: 250 }, (_, index) => entry(String(index).padStart(3, "0")));
  show("/", entries);
  expect(screen.getByRole("status").textContent).toBe("250 items");
  expect(screen.getAllByRole("link", { name: /^Hesap/ })).toHaveLength(100);
  press("Show more (150 left)");
  expect(screen.getAllByRole("link", { name: /^Hesap/ })).toHaveLength(200);
  press("Show more (50 left)");
  expect(screen.getAllByRole("link", { name: /^Hesap/ })).toHaveLength(250);
  expect(screen.queryByRole("button", { name: /^Show more/ })).toBeNull();
});
