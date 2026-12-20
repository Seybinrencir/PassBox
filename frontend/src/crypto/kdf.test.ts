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

describe("sunucunun verdiği ayar", () => {
  it.each<[string, object]>([
    ["19 MiB'ın altında bellek", { ...expected.kdf_params, memory_kib: 19 * 1024 - 1 }],
    ["256 MiB'ın üstünde bellek", { ...expected.kdf_params, memory_kib: 256 * 1024 + 1 }],
    ["tek tur", { ...expected.kdf_params, iterations: 1 }],
    ["10'dan çok tur", { ...expected.kdf_params, iterations: 11 }],
    ["kesirli tur", { ...expected.kdf_params, iterations: 2.5 }],
    ["metin olarak yazılmış tur", { ...expected.kdf_params, iterations: "3" }],
    ["sıfır paralellik", { ...expected.kdf_params, parallelism: 0 }],
    ["4'ten çok paralellik", { ...expected.kdf_params, parallelism: 5 }],
    ["başka bir algoritma", { ...expected.kdf_params, algorithm: "pbkdf2" }],
    ["eksik alan", { ...expected.kdf_params, parallelism: undefined }],
    ["fazladan alan", { ...expected.kdf_params, secret: "" }],
  ])("%s ise reddedilir ve türetme başlamaz", async (_name, kdf_params) => {
    const start = vi.spyOn(globalThis, "Worker");
    const weakened = { ...settings, kdf_params: kdf_params as KdfParams };
    await expect(deriveMasterKeys(expected.nfc, weakened)).rejects.toThrow(
      new CryptoError("kdf_settings"),
    );
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ["15 baytlık", hexToBase64(expected.kdf_salt.slice(2))],
    ["17 baytlık", hexToBase64(`${expected.kdf_salt}00`)],
    ["dolgusu eksik", settings.kdf_salt.replace(/=+$/, "")],
  ])("%s salt taşıyorsa reddedilir ve türetme başlamaz", async (_name, kdf_salt) => {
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
    ["yüklenemezse", (worker) => worker.onerror?.()],
    ["yanıtı okunamazsa", (worker) => worker.onmessageerror?.()],
    ["Argon2id'yi çalıştıramazsa", (worker) => worker.onmessage?.({ data: null })],
  ])("%s hata verilir ve kapatılır", async (_name, fail) => {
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

  it("her türetme için açılır ve iş bitince kapatılır", async () => {
    const start = vi.spyOn(globalThis, "Worker");
    const terminate = vi.spyOn(Worker.prototype, "terminate");
    await deriveMasterKeys("deneme parolası", { ...settings, kdf_params: fastKdfParams });
    expect(start).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });
});

it.each([
  ["birleşik", expected.nfc],
  ["ayrık", expected.nfd],
])("%s yazılmış Türkçe parola argon2-cffi'nin verdiği anahtarı verir", async (_name, password) => {
  const { authKey } = await deriveMasterKeys(password, settings);
  expect(authKey).toBe(hexToBase64(expected.auth_key));
});

it("parolanın harf boyutu ve kenar boşlukları sonucu değiştirir", async () => {
  const fast = { ...settings, kdf_params: fastKdfParams };
  const passwords = ["deneme parolası", "Deneme parolası", " deneme parolası", "deneme parolası "];
  const keys = new Set<string>();
  // Sırayla, çünkü @vitest/web-worker aynı anda yüklenen iki Worker'dan birini çalıştırmaz.
  for (const password of passwords) keys.add((await deriveMasterKeys(password, fast)).authKey);
  expect(keys.size).toBe(passwords.length);
});

it("KEK dışa aktarılamaz ve yalnızca VEK kopyalarını şifreler", async () => {
  const fast = { ...settings, kdf_params: fastKdfParams };
  const { kek } = await deriveMasterKeys("deneme parolası", fast);
  expect(kek.kind).toBe("master");
  expect(kek.key.usages).toEqual(["wrapKey", "unwrapKey"]);
  await expect(crypto.subtle.exportKey("raw", kek.key)).rejects.toThrow();
});

it("yeni ayar belgedeki varsayılandır, salt her seferinde değişir", () => {
  const [first, second] = [newKdfSettings(), newKdfSettings()];
  expect(first.kdf_params).toEqual(expected.kdf_params);
  expect(atob(first.kdf_salt)).toHaveLength(16);
  expect(first.kdf_salt).not.toBe(second.kdf_salt);
});
