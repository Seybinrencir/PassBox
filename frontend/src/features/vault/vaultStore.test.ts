// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import * as api from "../../api/vault";
import { CryptoError } from "../../crypto/error";
import { decryptItem, encryptItem, newItemId, type EncryptedItem } from "../../crypto/items";
import { openVault, type UnlockedVault } from "../../crypto/keys";
import { readRecoveryKey } from "../../crypto/recovery";
import type { Item } from "../../crypto/schema";
import { flipBit, hexToBase64, vectors } from "../../crypto/testing";
import { ItemConflict, VaultStore, type Entry } from "./vaultStore";

vi.mock("../../api/vault");

let vault: UnlockedVault;

beforeAll(async () => {
  const { vault_id, recovery } = vectors.vault_key;
  const { kek } = await readRecoveryKey(vectors.recovery_key.text);
  vault = await openVault(
    vault_id,
    {
      kind: "recovery",
      version: 1,
      nonce: hexToBase64(recovery.nonce),
      wrapped_key: hexToBase64(recovery.wrapped_key),
    },
    kek,
  );
});

afterEach(() => {
  vi.resetAllMocks();
});

function login(name: string, password = "parola"): Item {
  const item = { name, url: "", username: "ayse", password, notes: "" };
  return { type: "login", ...item, folderId: null, favorite: false };
}

/** New IDs, in the order that the server sorts them. */
function newIds(count: number): string[] {
  return Array.from({ length: count }, newItemId).sort();
}

function encrypt(id: string, revision: number, item: Item): Promise<EncryptedItem> {
  return encryptItem(vault, id, revision, item);
}

async function loadedStore(...items: EncryptedItem[]): Promise<VaultStore> {
  vi.mocked(api.listItems).mockResolvedValueOnce({ items, next: null });
  const store = new VaultStore(vault);
  await store.load();
  return store;
}

function ready(store: VaultStore) {
  const state = store.getState();
  if (state.status !== "ready") throw new Error(`The store is ${state.status}.`);
  return state;
}

function names(store: VaultStore): string[] {
  return ready(store)
    .entries.map(({ item }) => item.name)
    .sort();
}

function conflict(item: EncryptedItem): ApiError {
  return new ApiError("conflict", 409, { code: "conflict", item });
}

function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("It did not fail.");
    },
    (error: unknown) => error,
  );
}

describe("loading", () => {
  it("fetches every page and opens every item", async () => {
    const [a = "", b = "", c = ""] = newIds(3);
    vi.mocked(api.listItems)
      .mockResolvedValueOnce({
        items: [await encrypt(a, 1, login("A")), await encrypt(b, 4, login("B"))],
        next: b,
      })
      .mockResolvedValueOnce({ items: [await encrypt(c, 2, login("C"))], next: null });
    const store = new VaultStore(vault);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getState().status));

    await store.load();

    expect(vi.mocked(api.listItems).mock.calls).toEqual([
      [vault.id, null],
      [vault.id, b],
    ]);
    expect(seen).toEqual(["loading", "ready"]);
    const { entries, faulty } = ready(store);
    expect(faulty).toEqual([]);
    expect(entries.map(({ id, revision }) => [id, revision]).sort()).toEqual([
      [a, 1],
      [b, 4],
      [c, 2],
    ]);
    expect(entries.find(({ id }) => id === a)).toEqual({
      id: a,
      revision: 1,
      item: login("A"),
      search: "a\n\nayse\n",
    });
  });

  it("shows the items that do not open, and opens the rest", async () => {
    const [good = "", changed = "", moved = "", other = ""] = newIds(4);
    const tampered = await encrypt(changed, 1, login("Changed"));
    const store = await loadedStore(
      await encrypt(good, 1, login("Good")),
      { ...tampered, ciphertext: flipBit(tampered.ciphertext) },
      // An item that the server put in place of another one.
      { ...(await encrypt(other, 1, login("Other"))), id: moved },
      { ...(await encrypt(other, 1, login("Other"))), version: 2 },
    );
    expect(names(store)).toEqual(["Good"]);
    expect(ready(store).faulty).toEqual([
      { id: changed, revision: 1, error: "decrypt" },
      { id: moved, revision: 1, error: "decrypt" },
      { id: other, revision: 1, error: "version" },
    ]);
  });

  it.each([
    ["goes back", 1],
    ["stays where it is", 0],
  ])("stops if the server %s, instead of fetching forever", async (_name, step) => {
    const ids = newIds(2);
    const page = { items: [], next: ids[1] ?? null };
    vi.mocked(api.listItems)
      .mockResolvedValueOnce(page)
      .mockResolvedValue({ items: [], next: ids[1 - step] ?? null });
    const store = new VaultStore(vault);
    await store.load();
    expect(store.getState()).toEqual({ status: "failed", error: new CryptoError("format") });
    expect(api.listItems).toHaveBeenCalledTimes(2);
  });

  it("can be tried again after it fails", async () => {
    const [id = ""] = newIds(1);
    vi.mocked(api.listItems)
      .mockRejectedValueOnce(new ApiError("network"))
      .mockResolvedValueOnce({ items: [await encrypt(id, 1, login("A"))], next: null });
    const store = new VaultStore(vault);
    await store.load();
    expect(store.getState()).toEqual({ status: "failed", error: new ApiError("network") });
    await store.load();
    expect(names(store)).toEqual(["A"]);
  });

  it("keeps only the result of the newest load", async () => {
    const [id = ""] = newIds(1);
    let answer: (page: api.ItemPage) => void = () => undefined;
    vi.mocked(api.listItems)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      )
      .mockResolvedValueOnce({ items: [await encrypt(id, 2, login("Newer"))], next: null });
    const store = new VaultStore(vault);
    const older = store.load();
    await store.load();
    answer({ items: [await encrypt(id, 1, login("Older"))], next: null });
    await older;
    expect(names(store)).toEqual(["Newer"]);
  });
});

describe("saving", () => {
  it("adds a new item with a new ID and revision 1", async () => {
    const store = await loadedStore();
    vi.mocked(api.addItem).mockResolvedValue();

    const entry = await store.save(login("New"), null);

    expect(entry).toMatchObject({ revision: 1, item: login("New") });
    const [vaultId, sent] = vi.mocked(api.addItem).mock.calls[0] ?? [];
    expect(vaultId).toBe(vault.id);
    expect(sent).toMatchObject({ id: entry.id, revision: 1, version: 1 });
    expect(await decryptItem(vault, sent as EncryptedItem)).toEqual(login("New"));
    expect(ready(store).entries).toEqual([entry]);
  });

  it("changes an item with its next revision", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 3, login("Old")));
    const base = ready(store).entries[0] as Entry;
    vi.mocked(api.changeItem).mockResolvedValue();

    const entry = await store.save(login("New"), base);

    expect(entry).toMatchObject({ id, revision: 4 });
    const sent = vi.mocked(api.changeItem).mock.calls[0]?.[1] as EncryptedItem;
    expect(sent).toMatchObject({ id, revision: 4 });
    expect(await decryptItem(vault, sent)).toEqual(login("New"));
    expect(ready(store).entries).toEqual([entry]);
  });

  it("keeps the current item when it was changed elsewhere", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 1, login("Mine")));
    const base = ready(store).entries[0] as Entry;
    vi.mocked(api.changeItem).mockRejectedValue(
      conflict(await encrypt(id, 2, login("Theirs", "their password"))),
    );

    const error = await failure(store.save(login("Mine, changed"), base));

    expect(error).toBeInstanceOf(ItemConflict);
    const current = (error as ItemConflict).current;
    expect(current).toMatchObject({ id, revision: 2, item: login("Theirs", "their password") });
    expect(ready(store).entries).toEqual([current]);

    // Saving again on top of the current version keeps the change of the user.
    vi.mocked(api.changeItem).mockResolvedValue();
    expect(await store.save(login("Mine, changed"), current)).toMatchObject({ id, revision: 3 });
  });

  it("tells that the item was deleted elsewhere", async () => {
    const [id = "", other = ""] = newIds(2);
    const store = await loadedStore(
      await encrypt(id, 1, login("Gone")),
      await encrypt(other, 1, login("Stays")),
    );
    const base = ready(store).entries.find((entry) => entry.id === id) as Entry;
    vi.mocked(api.changeItem).mockRejectedValue(new ApiError("not_found", 404));

    const error = await failure(store.save(login("Gone, changed"), base));

    expect(error).toEqual(new ItemConflict(null));
    expect((error as ItemConflict).current).toBeNull();
    expect(names(store)).toEqual(["Stays"]);
  });

  it("does not show a current item that does not open", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 1, login("Mine")));
    const base = ready(store).entries[0] as Entry;
    const current = await encrypt(id, 2, login("Theirs"));
    vi.mocked(api.changeItem).mockRejectedValue(
      conflict({ ...current, ciphertext: flipBit(current.ciphertext) }),
    );

    expect(await failure(store.save(login("Mine"), base))).toEqual(new CryptoError("decrypt"));
    expect(ready(store)).toMatchObject({ entries: [], faulty: [{ id, revision: 2 }] });
  });

  it.each([
    ["a conflict without the current item", new ApiError("conflict", 409, { code: "conflict" })],
    ["a full vault", new ApiError("vault_full", 400)],
    ["a missing vault", new ApiError("not_found", 404)],
    ["a network failure", new ApiError("network")],
  ])("passes on %s and changes nothing", async (_name, problem) => {
    const store = await loadedStore();
    vi.mocked(api.addItem).mockRejectedValue(problem);
    expect(await failure(store.save(login("New"), null))).toBe(problem);
    expect(ready(store).entries).toEqual([]);
  });

  it("refuses an item over 64 KB before it is sent", async () => {
    const store = await loadedStore();
    const note: Item = {
      type: "note",
      name: "n",
      text: "x".repeat(70_000),
      folderId: null,
      favorite: false,
    };
    expect(await failure(store.save(note, null))).toEqual(new CryptoError("item_too_large"));
    expect(api.addItem).not.toHaveBeenCalled();
  });
});

describe("deleting", () => {
  it("sends the revision that the user saw", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 5, login("A")));
    vi.mocked(api.deleteItem).mockResolvedValue();
    await store.delete({ id, revision: 5 });
    expect(api.deleteItem).toHaveBeenCalledWith(vault.id, id, 5);
    expect(ready(store).entries).toEqual([]);
  });

  it("counts an item that was deleted elsewhere as deleted", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 1, login("A")));
    vi.mocked(api.deleteItem).mockRejectedValue(new ApiError("not_found", 404));
    await store.delete({ id, revision: 1 });
    expect(ready(store).entries).toEqual([]);
  });

  it("keeps an item that was changed elsewhere, and shows its current version", async () => {
    const [id = ""] = newIds(1);
    const store = await loadedStore(await encrypt(id, 1, login("Old")));
    vi.mocked(api.deleteItem).mockRejectedValue(conflict(await encrypt(id, 2, login("New"))));
    const error = await failure(store.delete({ id, revision: 1 }));
    expect(error).toBeInstanceOf(ItemConflict);
    expect(ready(store).entries).toMatchObject([{ id, revision: 2, item: login("New") }]);
  });

  it("deletes an item that does not open", async () => {
    const [id = ""] = newIds(1);
    const item = await encrypt(id, 1, login("A"));
    const store = await loadedStore({ ...item, ciphertext: flipBit(item.ciphertext) });
    vi.mocked(api.deleteItem).mockResolvedValue();
    await store.delete(ready(store).faulty[0] ?? { id: "", revision: 0 });
    expect(api.deleteItem).toHaveBeenCalledWith(vault.id, id, 1);
    expect(ready(store).faulty).toEqual([]);
  });
});
