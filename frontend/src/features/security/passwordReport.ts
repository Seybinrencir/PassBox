import type { Item } from "../../crypto/schema";
import { wordsIn } from "../auth/passwordCheck";
import type { Entry } from "../vault/vaultStore";

/** A password that someone chose for an item. Keys are left out: they are not chosen by people. */
export interface StoredPassword {
  entry: Entry;
  field: "password" | "passphrase";
  value: string;
}

export interface PasswordReport {
  weak: StoredPassword[];
  /** Groups of passwords that are the same in more than one item. */
  reused: StoredPassword[][];
}

/** Takes the zxcvbn score of a password, with the words that an attacker would try first. */
export type Score = (password: string, knownWords: string[]) => Promise<number>;

// zxcvbn's 3 is the first score that stands up to more than an online attack.
const minimumScore = 3;

export function passwordsIn(entries: readonly Entry[]): StoredPassword[] {
  const found: StoredPassword[] = [];
  for (const entry of entries) {
    const { item } = entry;
    if (item.type === "login" || item.type === "ssh" || item.type === "database") {
      if (item.password) found.push({ entry, field: "password", value: item.password });
    }
    if (item.type === "ssh" && item.passphrase) {
      found.push({ entry, field: "passphrase", value: item.passphrase });
    }
  }
  return found;
}

/** The name of the item, its username and its address. */
function knownWordsOf(item: Item): string[] {
  const parts = [item.name];
  if (item.type === "login") parts.push(item.username, item.url);
  if (item.type === "ssh" || item.type === "database") parts.push(item.username, item.host);
  return parts.flatMap(wordsIn);
}

/** Made in the browser, over the decrypted items. Nothing of it goes to the server. */
export async function makeReport(entries: readonly Entry[], score: Score): Promise<PasswordReport> {
  const passwords = passwordsIn(entries);
  const scores = await Promise.all(
    passwords.map(({ entry, value }) => score(value, knownWordsOf(entry.item))),
  );
  const weak = passwords.filter((_password, index) => (scores[index] ?? 0) < minimumScore);
  const byValue = new Map<string, StoredPassword[]>();
  for (const password of passwords) {
    byValue.set(password.value, [...(byValue.get(password.value) ?? []), password]);
  }
  const reused = [...byValue.values()].filter(
    (same) => new Set(same.map(({ entry }) => entry.id)).size > 1,
  );
  return { weak, reused };
}
