// @vitest-environment node
import "@vitest/web-worker";
import { describe, expect, it, vi } from "vitest";
import { CryptoError } from "./error";
import { deriveMasterKeys, newKdfSettings, type KdfSettings } from "./kdf";
import type { KdfParams } from "./schema";
import { fastKdfParams, hexToBase64, vectors } from "./testing";

const expected = vectors.master_password;
const settings: KdfSettings = {
  kdf_salt: hexToBase64(expected.kdf_salt),
  kdf_params: expected.kdf_params,
};

describe("settings from the server", () => {
  it.each<[string, object]>([
    ["less than 19 MiB of memory", { ...expected.kdf_params, memory_kib: 19 * 1024 - 1 }],
    ["more than 256 MiB of memory", { ...expected.kdf_params, memory_kib: 256 * 1024 + 1 }],
    ["a single pass", { ...expected.kdf_params, iterations: 1 }],
    ["more than 10 passes", { ...expected.kdf_params, iterations: 11 }],
    ["a fractional number of passes", { ...expected.kdf_params, iterations: 2.5 }],
    ["a number of passes written as text", { ...expected.kdf_params, iterations: "3" }],
    ["zero parallelism", { ...expected.kdf_params, parallelism: 0 }],
    ["a parallelism above 4", { ...expected.kdf_params, parallelism: 5 }],
    ["another algorithm", { ...expected.kdf_params, algorithm: "pbkdf2" }],
    ["a missing field", { ...expected.kdf_params, parallelism: undefined }],
    ["an extra field", { ...expected.kdf_params, secret: "" }],
  ])("with %s are rejected and the derivation does not start", async (_name, kdf_params) => {
    const start = vi.spyOn(globalThis, "Worker");
    const weakened = { ...settings, kdf_params: kdf_params as KdfParams };
    await expect(deriveMasterKeys(expected.nfc, weakened)).rejects.toThrow(
      new CryptoError("kdf_settings"),
    );
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ["a 15-byte", hexToBase64(expected.kdf_salt.slice(2))],
    ["a 17-byte", hexToBase64(`${expected.kdf_salt}00`)],
    ["an unpadded", settings.kdf_salt.replace(/=+$/, "")],
  ])("with %s salt are rejected and the derivation does not start", async (_name, kdf_salt) => {
    const start = vi.spyOn(globalThis, "Worker");
    await expect(deriveMasterKeys(expected.nfc, { ...settings, kdf_salt })).rejects.toThrow(
      new CryptoError("format"),
    );
    expect(start).not.toHaveBeenCalled();
  });
});

describe("Worker", () => {
  class BrokenWorker {
    static terminated = 0;
    onmessage?: (event: { data: null }) => void;
    onerror?: () => void;
    onmessageerror?: () => void;
    terminate() {
      BrokenWorker.terminated += 1;
    }
  }

  it.each<[string, (worker: BrokenWorker) => void]>([
    ["cannot be loaded", (worker) => worker.onerror?.()],
    ["gives an unreadable answer", (worker) => worker.onmessageerror?.()],
    ["cannot run Argon2id", (worker) => worker.onmessage?.({ data: null })],
  ])("is closed and gives an error if it %s", async (_name, fail) => {
    BrokenWorker.terminated = 0;
    vi.stubGlobal(
      "Worker",
      class extends BrokenWorker {
        postMessage() {
          fail(this);
        }
      },
    );
    await expect(deriveMasterKeys(expected.nfc, settings)).rejects.toThrow(
      new CryptoError("kdf_failed"),
    );
    expect(BrokenWorker.terminated).toBe(1);
  });

  it("is opened for every derivation and closed when the work is done", async () => {
    const start = vi.spyOn(globalThis, "Worker");
    const terminate = vi.spyOn(Worker.prototype, "terminate");
    await deriveMasterKeys("test password", { ...settings, kdf_params: fastKdfParams });
    expect(start).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });
});

it.each([
  ["composed", expected.nfc],
  ["decomposed", expected.nfd],
])("a Turkish password in %s form gives the same key as argon2-cffi", async (_name, password) => {
  const { authKey } = await deriveMasterKeys(password, settings);
  expect(authKey).toBe(hexToBase64(expected.auth_key));
});

it("the case and the outer spaces of the password change the result", async () => {
  const fast = { ...settings, kdf_params: fastKdfParams };
  const passwords = ["test password", "Test password", " test password", "test password "];
  const keys = new Set<string>();
  // One by one, because @vitest/web-worker runs only one of two Workers that load at the same time.
  for (const password of passwords) keys.add((await deriveMasterKeys(password, fast)).authKey);
  expect(keys.size).toBe(passwords.length);
});

it("the KEK cannot be exported and encrypts only VEK copies", async () => {
  const fast = { ...settings, kdf_params: fastKdfParams };
  const { kek } = await deriveMasterKeys("test password", fast);
  expect(kek.kind).toBe("master");
  expect(kek.key.usages).toEqual(["wrapKey", "unwrapKey"]);
  await expect(crypto.subtle.exportKey("raw", kek.key)).rejects.toThrow();
});

it("new settings are the default from the document, with a new salt every time", () => {
  const [first, second] = [newKdfSettings(), newKdfSettings()];
  expect(first.kdf_params).toEqual(expected.kdf_params);
  expect(atob(first.kdf_salt)).toHaveLength(16);
  expect(first.kdf_salt).not.toBe(second.kdf_salt);
});
