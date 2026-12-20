import { argon2id } from "hash-wasm";
import type { Bytes } from "./encoding";
import type { KdfRequest, KdfResponse } from "./kdf";
import { deriveKeys, hkdfSource } from "./primitives";

async function derive({ password, salt, params }: KdfRequest): Promise<KdfResponse> {
  const masterKey = await argon2id({
    password,
    salt,
    memorySize: params.memory_kib,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: 32,
    outputType: "binary",
  });
  password.fill(0);
  // The master key does not leave the Worker, the page gets only what is derived from it.
  return deriveKeys("master", await hkdfSource(masterKey as Bytes));
}

function reply(response: KdfResponse): void {
  self.postMessage(response);
}

self.onmessage = ({ data }: MessageEvent<KdfRequest>) => {
  derive(data)
    .then(reply)
    .catch(() => {
      reply(null);
    });
};
