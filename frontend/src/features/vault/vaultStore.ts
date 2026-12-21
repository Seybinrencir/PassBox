import { ApiError } from "../../api/client";
import * as api from "../../api/vault";
import { CryptoError, type CryptoErrorCode } from "../../crypto/error";
import { decryptItem, encryptItem, newItemId, type EncryptedItem } from "../../crypto/items";
import type { UnlockedVault } from "../../crypto/keys";
import type { Item } from "../../crypto/schema";
import { searchText } from "./itemTypes";

/** A decrypted item. */
export interface Entry {
  id: string;
  revision: number;
  item: Item;
  /** What the search looks through, already folded. */
  search: string;
}

/** An item that could not be opened. It is shown, so that it does not disappear silently. */
export interface Faulty {
  id: string;
  revision: number;
  error: CryptoErrorCode;
}

export type VaultState =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | { status: "ready"; entries: readonly Entry[]; faulty: readonly Faulty[] };

/** The item was changed or deleted elsewhere after it was opened here. */
export class ItemConflict extends Error {
  /** The item as it is now, null if it was deleted. */
  readonly current: Entry | null;

  constructor(current: Entry | null) {
    super("conflict");
    this.name = "ItemConflict";
    this.current = current;
  }
}

/**
 * The items of an unlocked vault, decrypted. It lives only as long as the vault page, so the items
 * are dropped together with the key when the vault is locked.
 */
export class VaultStore {
  #state: VaultState = { status: "loading" };
  // Goes up with every load, so that only the newest one writes its result.
  #loads = 0;
  readonly #vault: UnlockedVault;
  readonly #listeners = new Set<() => void>();

  constructor(vault: UnlockedVault) {
    this.#vault = vault;
  }

  readonly getState = (): VaultState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Fetches every page and decrypts each one while the next one is on its way. */
  async load(): Promise<void> {
    const load = ++this.#loads;
    this.#set({ status: "loading" });
    const found = new Map<string, Entry | Faulty>();
    let state: VaultState;
    try {
      const decrypting: Promise<void>[] = [];
      let after: string | null = null;
      do {
        const page: api.ItemPage = await api.listItems(this.#vault.id, after);
        decrypting.push(this.#openAll(page.items, found));
        // IDs only grow from page to page, so a server cannot keep the browser busy forever.
        if (page.next !== null && after !== null && page.next <= after) {
          throw new CryptoError("format");
        }
        after = page.next;
      } while (after !== null);
      await Promise.all(decrypting);
      state = { status: "ready", ...split(found.values()) };
    } catch (error) {
      state = { status: "failed", error };
    }
    if (load === this.#loads) this.#set(state);
  }

  /**
   * Encrypts the item and writes it. `base` is the version that the change started from, null for
   * a new item. Throws ItemConflict if the item was changed or deleted elsewhere meanwhile.
   */
  async save(item: Item, base: Entry | null): Promise<Entry> {
    const id = base?.id ?? newItemId();
    const revision = (base?.revision ?? 0) + 1;
    const encrypted = await encryptItem(this.#vault, id, revision, item);
    try {
      if (base) await api.changeItem(this.#vault.id, encrypted);
      else await api.addItem(this.#vault.id, encrypted);
    } catch (error) {
      // Not found: it was deleted elsewhere. A new item has no other version, it is never missing.
      if (base && error instanceof ApiError && error.status === 404) {
        this.#remove(id);
        throw new ItemConflict(null);
      }
      throw await this.#explain(error);
    }
    const entry = toEntry(id, revision, item);
    this.#keep(entry);
    return entry;
  }

  /** Deletes the item only if nobody has changed it since it was opened here. */
  async delete(target: { id: string; revision: number }): Promise<void> {
    try {
      await api.deleteItem(this.#vault.id, target.id, target.revision);
    } catch (error) {
      // Already deleted elsewhere, which is what the user wanted.
      if (!(error instanceof ApiError && error.status === 404)) throw await this.#explain(error);
    }
    this.#remove(target.id);
  }

  /** Turns a conflict into ItemConflict with the current item, which the server sent along. */
  async #explain(error: unknown): Promise<unknown> {
    if (!(error instanceof ApiError && error.status === 409)) return error;
    const current = (error.answer as { item?: EncryptedItem } | null)?.item;
    if (!current) return error;
    const opened = await this.#open(current);
    this.#keep(opened);
    return "item" in opened ? new ItemConflict(opened) : new CryptoError(opened.error);
  }

  async #openAll(items: EncryptedItem[], found: Map<string, Entry | Faulty>): Promise<void> {
    const opened = await Promise.all(items.map((item) => this.#open(item)));
    for (const item of opened) found.set(item.id, item);
  }

  async #open(encrypted: EncryptedItem): Promise<Entry | Faulty> {
    const { id, revision } = encrypted;
    try {
      return toEntry(id, revision, await decryptItem(this.#vault, encrypted));
    } catch (error) {
      if (error instanceof CryptoError) return { id, revision, error: error.code };
      throw error;
    }
  }

  #keep(item: Entry | Faulty): void {
    this.#change((found) => found.set(item.id, item));
  }

  #remove(id: string): void {
    this.#change((found) => found.delete(id));
  }

  #change(apply: (found: Map<string, Entry | Faulty>) => void): void {
    if (this.#state.status !== "ready") return;
    const { entries, faulty } = this.#state;
    const found = new Map<string, Entry | Faulty>();
    for (const item of [...entries, ...faulty]) found.set(item.id, item);
    apply(found);
    this.#set({ status: "ready", ...split(found.values()) });
  }

  #set(state: VaultState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

function toEntry(id: string, revision: number, item: Item): Entry {
  return { id, revision, item, search: searchText(item) };
}

function split(items: Iterable<Entry | Faulty>): { entries: Entry[]; faulty: Faulty[] } {
  const entries: Entry[] = [];
  const faulty: Faulty[] = [];
  for (const item of items) {
    if ("item" in item) entries.push(item);
    else faulty.push(item);
  }
  return { entries, faulty };
}
