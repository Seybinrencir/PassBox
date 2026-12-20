// @vitest-environment node
import "@vitest/web-worker";
import { expect, it, vi } from "vitest";
import * as items from "../../crypto/items";
import { checkEncryption } from "./encryptionCheck";

it("kasayı baştan sona dener ve süreyi saniye olarak verir", async () => {
  const seconds = await checkEncryption();
  expect(seconds).toBeGreaterThan(0.05);
  expect(seconds).toBeLessThan(60);
});

it("kayıt farklı çözülürse başarılı saymaz", async () => {
  const other = { type: "folder", name: "Başka" } as const;
  vi.spyOn(items, "decryptItem").mockResolvedValue(other);
  await expect(checkEncryption()).rejects.toThrow();
});
