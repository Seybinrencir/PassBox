# Encryption format

This document defines, down to the byte, the encrypted data that PassBox creates in the browser and stores on the server. `frontend/src/crypto` follows it; if the code and the document differ, the document is right. The flows that use these keys and the limits of the model are in [AGENTS.md](../AGENTS.md#security-model).

The format defined here is version 1.

```
Master Password ── NFKC, UTF-8 ──► Argon2id ──► master key
                                                 ├─ HKDF ─► login key ─────────────────► goes to the server
                                                 └─ HKDF ─► KEK ──────────────┐
                                                                              ├─ AES-GCM ─► two encrypted copies of the VEK
                                                 ┌─ HKDF ─► recovery KEK ─────┘
Recovery Key, 32 random bytes ───────────────────┤
                                                 └─ HKDF ─► recovery verification key ─► goes to the server

VEK, 32 random bytes ── AES-GCM ──► items
```

## Common rules

- All random values come from Web Crypto.
- Text is UTF-8. Labels and AAD contain only ASCII characters.
- IDs are UUID text in lowercase with dashes: `3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f`. Any other spelling is rejected.
- In the API, bytes travel as standard base64 (RFC 4648, section 4, padded with `=`). Only this one spelling of the same bytes is accepted.
- AES-GCM uses a 256-bit key and a 12-byte nonce. The 16-byte authentication tag is at the end of the ciphertext. Every encryption creates a new random nonce.

## From the Master Password to the master key

1. The password is normalized to NFKC and encoded as UTF-8. It is not trimmed, and its case is not changed.
2. Argon2id (version 0x13) creates the 32-byte master key with a random 16-byte salt.

| Setting | `kdf_params` field | Default | Accepted |
| --- | --- | --- | --- |
| Algorithm | `algorithm` | `argon2id` | only `argon2id` |
| Memory | `memory_kib` | 65536 (64 MiB) | 19456–262144 (19–256 MiB) |
| Passes | `iterations` | 3 | 2–10 |
| Parallelism | `parallelism` | 4 | 1–4 |

The lower limit stops the server from having the password derived with settings that are easy to crack. The upper limit stops a broken value from keeping the device busy for minutes. If one of these four fields is missing, if there is an extra field or if the salt is not 16 bytes, the derivation does not start.

hash-wasm computes the lanes one after another; parallelism 4 and 1 take the same time in the browser. 4 was chosen because it is the setting that RFC 9106 recommends.

Argon2id runs in a Web Worker that is opened for each derivation and then closed. The Worker does not give out the master key: it returns the login key derived from it and the KEK, which cannot be exported. When it closes, the memory that Argon2id used is released too.

The time that the default settings take, including starting the Worker. The status page shows this time on every device.

| Device | Browser | Time |
| --- | --- | --- |
| Laptop, Intel i5-1235U | Chromium 161 | 0.54 s |
| Phone, model not recorded | not recorded | under 1 s |

## Derived keys

HKDF-SHA256 (RFC 5869) is used. The salt is empty, and `info` is the label itself.

| Source | Label | Bytes | Result |
| --- | --- | --- | --- |
| Master key | `passbox/master/auth/v1` | 32 | Login key, goes to the server |
| Master key | `passbox/master/kek/v1` | 32 | KEK |
| Recovery Key | `passbox/recovery/auth/v1` | 32 | Recovery verification key, goes to the server |
| Recovery Key | `passbox/recovery/kek/v1` | 32 | Recovery KEK |
| Recovery Key | `passbox/recovery/check/v1` | 3 | Check bytes of the Recovery Key text |

HKDF needs no salt: the master key is already salted in Argon2id, and the Recovery Key is random anyway.

## Encrypted copies of the VEK

The VEK is 32 random bytes. The server keeps two encrypted copies of it, one encrypted with the KEK and the other with the recovery KEK.

- `wrapped_key`: the VEK encrypted with AES-GCM, 48 bytes
- AAD: `passbox/vault-key/v{version}/{vault_id}/{kind}`; `kind` is either `master` or `recovery`

The browser keeps the VEK as a `CryptoKey` that cannot be exported, so JavaScript can use it but cannot read its bytes. The VEK is opened as exportable only while a new copy of it is written (registration, a change of the password or of the Recovery Key).

## Items

1. The item is checked against the schema below, converted to JSON and encoded as UTF-8.
2. Spaces (0x20) are added to its end until the length is a multiple of 256. The result is at most 65,536 bytes.
3. AES-GCM is applied with the VEK. `ciphertext` is between 272 and 65,552 bytes.

AAD: `passbox/item/v{version}/{vault_id}/{item_id}/{revision}`

`revision` is the value that the item will have once it is written: 1 for a new item, one more with every change. It is written in decimal, without leading zeros. No part of the AAD can contain `/`, so two different items cannot give the same text.

Without the spaces, the server would see how many characters a password grew or shrank by whenever the size of an item changed. JSON ignores the spaces at the end, so they do not need to be removed when decrypting.

NIST SP 800-38D asks that a key with random nonces is used at most 2³² times. A vault with 5,000 items reaches this limit only if every item is changed 850 thousand times.

### Item content

Every item has a `type` and a `name` that cannot be empty. All except the folder also have `folderId` (the ID of the folder item or `null`) and `favorite` (`true` or `false`).

| Item | `type` | Other fields |
| --- | --- | --- |
| Login | `login` | `url`, `username`, `password`, `notes` |
| API key | `apiKey` | `service`, `key`, `secret`, `environment`, `expiresOn`, `notes` |
| SSH | `ssh` | `host`, `port`, `username`, `password`, `privateKey`, `passphrase`, `notes` |
| Database | `database` | `engine`, `host`, `port`, `database`, `username`, `password`, `notes` |
| Secure note | `note` | `text` |
| Folder | `folder` | none |

- `environment` is either `test` or `live`.
- `expiresOn` is a day in the form `YYYY-MM-DD` or `null`.
- `port` is an integer between 1 and 65535 or `null`. `null` means the default port.
- `engine` is free text (such as `postgresql`), so a new kind of database does not change the format.
- The rest are text; a field that is left empty is `""`.

All fields are always written, and an unknown field is rejected. The schema is applied both before encryption and after decryption.

## Recovery Key text

The text that the user sees consists of 35 bytes: the 32-byte key and 3 check bytes. In Crockford Base32 this is exactly 56 characters, written as 14 groups of four:

```
810M-4GT4-8N34-EJ29-995M-RKAE-9X85-2MJK-AHAN-CNTR-B5D5-PQ2X-BSFZ-Y9E1
```

The alphabet is `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, with the most significant bit first. `I`, `L` and `O`, which look like digits, and `U` are not used.

When the user types the text:

- Spaces and dashes are dropped, and lowercase letters are accepted.
- `I`, `i`, `ı`, `İ`, `L` and `l` are read as `1`, `O` and `o` as `0`.
- If the length, the characters or the check bytes are wrong, an error is shown and the key is not sent to the server at all. A random typo passes the check with a chance of about 1 in 17 million; the server rejects that one.

## What the browser rejects

| Case | Result |
| --- | --- |
| The KDF settings or the salt break the rules above | The derivation does not start, no key goes to the server |
| `version` is unknown | The data is not opened, reloading the page is suggested |
| An ID, `revision`, base64 text or length breaks the rules | The data is not opened |
| The GCM authentication fails | The data is not opened |
| The decrypted text is not valid UTF-8 or JSON, or breaks the schema | The data is not opened |

The GCM authentication gives the same error for a wrong password, for modified data and for data that was moved to another vault, item or `revision`; the browser cannot tell these apart. An item that cannot be opened is not skipped silently, it is shown as faulty.

## If the format changes

- If the algorithm, a label, the AAD, the padding or the item fields change, `version` goes up and the new labels become `v2`. The new interface reads the old version too.
- The definition and the test vectors of a published version are not changed, new ones are added.
- Changing the default KDF settings does not change the format. The settings of each user are kept in their own account and are renewed at the next password change.

## Limits of the format

- When the Master Password or the Recovery Key changes, the VEK stays the same. Anyone who gets hold of the old one and a database copy from that time obtains the VEK and can open every item they obtain, including those added later.
- The server can lower the KDF settings down to the accepted lower limit.
- The server sees the size of an item in steps of 256 bytes.

## Test vectors

The values were created in Python with argon2-cffi, cryptography (AES-GCM) and the standard HMAC (HKDF), and it was checked that hash-wasm and Web Crypto give the same result. Bytes are written in hexadecimal. The password is `Üç ağaç, ½ şişe ve İğde`; `nfc` and `nfd` are the composed and decomposed forms of the same password. The tests do not copy these values, they read the block below.

```json
{
  "master_password": {
    "nfc": "\u00dc\u00e7 a\u011fa\u00e7, \u00bd \u015fi\u015fe ve \u0130\u011fde",
    "nfd": "U\u0308c\u0327 ag\u0306ac\u0327, \u00bd s\u0327is\u0327e ve I\u0307g\u0306de",
    "nfkc_utf8": "c39cc3a72061c49f61c3a72c2031e281843220c59f69c59f6520766520c4b0c49f6465",
    "kdf_params": {
      "algorithm": "argon2id",
      "memory_kib": 65536,
      "iterations": 3,
      "parallelism": 4
    },
    "kdf_salt": "000102030405060708090a0b0c0d0e0f",
    "master_key": "71806c8e18cf33899468fdbc86943c94a5f2baaf83d62928e5f86aa0ac0ff8f0",
    "auth_key": "483cdc9043b69d525659c8d2be8a6924d8d0581110cea74974478a92cce61e42",
    "kek": "bb2c16e0a6e4b09b7224275a4fb9636d118d8a7164d40290aa6b40339af2b011"
  },
  "recovery_key": {
    "bytes": "404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f",
    "check": "ff25c1",
    "text": "810M-4GT4-8N34-EJ29-995M-RKAE-9X85-2MJK-AHAN-CNTR-B5D5-PQ2X-BSFZ-Y9E1",
    "auth_key": "311c63cdd22a6e9ce0a443a10ebd8c6dd4a722dde6a209bf530f8bf5938fa03d",
    "kek": "09ae8254e5a77b27f509c6a3f4e6becce56e3a5c17b5db4b99dad9d7ebcdc9e0"
  },
  "vault_key": {
    "vek": "202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f",
    "vault_id": "3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f",
    "master": {
      "aad": "passbox/vault-key/v1/3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f/master",
      "nonce": "a0a1a2a3a4a5a6a7a8a9aaab",
      "wrapped_key": "41abb3f202db8e17c1a7dca7bcf49767604c312dd1bbb843dd8fb9d3a8e6772d935633da574aa74b72d86906a0e2a341"
    },
    "recovery": {
      "aad": "passbox/vault-key/v1/3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f/recovery",
      "nonce": "b0b1b2b3b4b5b6b7b8b9babb",
      "wrapped_key": "a346631e8eb4038bf36ec7adf49b2a5f1479b005b1cb22cf24d1f725a59ace06964cd1ca100071683244fe5566877dff"
    }
  },
  "item": {
    "item_id": "b82e4d10-97c3-4f5a-a1d6-2c3e4f506172",
    "revision": 7,
    "json": "{\"type\":\"login\",\"name\":\"\u00d6rnek\",\"folderId\":null,\"favorite\":false,\"url\":\"https://example.com\",\"username\":\"ahmet\",\"password\":\"gizli-Parola-1\",\"notes\":\"\"}",
    "json_bytes": 151,
    "padded_bytes": 256,
    "aad": "passbox/item/v1/3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f/b82e4d10-97c3-4f5a-a1d6-2c3e4f506172/7",
    "nonce": "c0c1c2c3c4c5c6c7c8c9cacb",
    "ciphertext": "11b14d88f30a69d1584931dc40b3e120a322e3bd79856c4fbad972cf90da8b18a3aa3d248e1b511f9bb3049aaa93ebc4bb1f4841258805014018bc9f6765d844446797fe9031a206c55165576deb7b38568646fe2751ed31d62c2f7b083a8380b91dd0c061da6b3c88c7c74a9343266f2c7346006c99686021ed0fbf1f38a24edf66c202ccfc444cde2786f349c35a7698ca107cd64111037c6988db191fa5e0530b4eb2f2d326dc01e01f1579efbb90f18a5b7e2de6f1be3b92690973a7c72a64a2ae2863903643e2445f6cc4fd0f60bb2265bee31db8a59a12ffef74da378a7919165c46584085bad0d918c8311e5aa73223135953a021b0387aeb9447c488ddce7e4c3331830eca918e7eda7ab8da"
  }
}
```
