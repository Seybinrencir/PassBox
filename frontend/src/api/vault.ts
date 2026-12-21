import type { EncryptedItem } from "../crypto/items";
import { request } from "./client";

export interface ItemPage {
  items: EncryptedItem[];
  /** Where the next page starts, null after the last one. */
  next: string | null;
}

function itemsOf(vaultId: string): string {
  return `vaults/${vaultId}/items/`;
}

export async function listItems(vaultId: string, after: string | null): Promise<ItemPage> {
  const query = after ? `?after=${after}` : "";
  return (await request("GET", itemsOf(vaultId) + query)) as ItemPage;
}

export async function addItem(vaultId: string, item: EncryptedItem): Promise<void> {
  await request("POST", itemsOf(vaultId), item);
}

/** `item.revision` is the one that the item gets. A 409 error carries the current item. */
export async function changeItem(vaultId: string, item: EncryptedItem): Promise<void> {
  const { id, ...change } = item;
  await request("PUT", `${itemsOf(vaultId)}${id}/`, change);
}

/** Deletes the item only if it still has this revision. A 409 error carries the current item. */
export async function deleteItem(vaultId: string, id: string, revision: number): Promise<void> {
  await request("DELETE", `${itemsOf(vaultId)}${id}/?revision=${String(revision)}`);
}
