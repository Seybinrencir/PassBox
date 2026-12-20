// @vitest-environment node
import "@vitest/web-worker";
import { expect, it, vi } from "vitest";
import * as items from "../../crypto/items";
import { checkEncryption } from "./encryptionCheck";

it("tries the whole vault and returns the time in seconds", async () => {
  const seconds = await checkEncryption();
  expect(seconds).toBeGreaterThan(0.05);
  expect(seconds).toBeLessThan(60);
});

it("does not count as working if the item decrypts differently", async () => {
  const other = { type: "folder", name: "Other" } as const;
  vi.spyOn(items, "decryptItem").mockResolvedValue(other);
  await expect(checkEncryption()).rejects.toThrow();
});
