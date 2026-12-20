# Şifreleme biçimi

Bu belge, PassBox'un tarayıcıda ürettiği ve sunucuda sakladığı şifreli verinin bayt düzeyindeki tanımıdır. `frontend/src/crypto` buna uyar; kod ile belge ayrışırsa belge geçerlidir. Anahtarların hangi akışta kullanıldığı ve modelin sınırları [AGENTS.md](../AGENTS.md#güvenlik-modeli) dosyasındadır.

Burada tanımlanan biçimin sürümü 1'dir.

```
Master Password ── NFKC, UTF-8 ──► Argon2id ──► ana anahtar
                                                 ├─ HKDF ─► giriş anahtarı ──────────────► sunucuya gider
                                                 └─ HKDF ─► KEK ──────────────┐
                                                                              ├─ AES-GCM ─► VEK'in iki şifreli kopyası
                                                 ┌─ HKDF ─► kurtarma KEK'i ───┘
Recovery Key, 32 rastgele bayt ──────────────────┤
                                                 └─ HKDF ─► kurtarma doğrulama anahtarı ─► sunucuya gider

VEK, 32 rastgele bayt ── AES-GCM ──► kayıtlar
```

## Ortak kurallar

- Rastgele değerlerin hepsi Web Crypto'dan gelir.
- Metinler UTF-8'dir. Etiketler ve AAD yalnızca ASCII karakter içerir.
- Kimlikler küçük harfli ve tireli UUID metnidir: `3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f`. Başka yazılışı reddedilir.
- API'de baytlar standart base64 ile taşınır (RFC 4648, bölüm 4, `=` ile tamamlanmış). Aynı baytların yalnızca bu tek yazılışı kabul edilir.
- AES-GCM'de anahtar 256 bit, nonce 12 bayttır. 16 baytlık doğrulama etiketi şifreli metnin sonundadır. Her şifreleme yeni bir rastgele nonce üretir.

## Master Password'den ana anahtara

1. Parola NFKC'ye çevrilir ve UTF-8 olarak kodlanır. Kırpılmaz, harf boyutu değiştirilmez.
2. Argon2id (sürüm 0x13), 16 baytlık rastgele salt ile 32 baytlık ana anahtarı üretir.

| Ayar | `kdf_params` alanı | Varsayılan | Kabul edilen |
| --- | --- | --- | --- |
| Algoritma | `algorithm` | `argon2id` | yalnızca `argon2id` |
| Bellek | `memory_kib` | 65536 (64 MiB) | 19456–262144 (19–256 MiB) |
| Tur | `iterations` | 3 | 2–10 |
| Paralellik | `parallelism` | 4 | 1–4 |

Alt sınır, sunucunun parolayı kolay kırılacak bir ayarla türettirmesini önler. Üst sınır, bozuk bir değerin cihazı dakikalarca meşgul etmesini önler. Bu dört alandan biri eksikse, fazladan alan varsa ya da salt 16 bayt değilse türetme başlamaz.

hash-wasm şeritleri sırayla hesaplar; paralellik 4 ile 1 tarayıcıda aynı süreyi alır. 4, RFC 9106'nın önerdiği ayar olduğu için seçildi.

Argon2id, her türetme için açılıp sonra kapatılan bir Web Worker'da çalışır. Worker ana anahtarı dışarı vermez: ondan türettiği giriş anahtarını ve dışa aktarılamayan KEK'i döndürür. Kapanınca Argon2id'nin kullandığı bellek de bırakılır.

Varsayılan ayarın süresi, Worker'ın açılması dahil. Durum sayfası bu süreyi her cihazda gösterir.

| Cihaz | Tarayıcı | Süre |
| --- | --- | --- |
| Dizüstü, Intel i5-1235U | Chromium 161 | 0,54 sn |
| Telefon | | henüz ölçülmedi |

## Türetilen anahtarlar

HKDF-SHA256 (RFC 5869) kullanılır. Salt boştur, `info` etiketin kendisidir.

| Kaynak | Etiket | Bayt | Sonuç |
| --- | --- | --- | --- |
| Ana anahtar | `passbox/master/auth/v1` | 32 | Giriş anahtarı, sunucuya gider |
| Ana anahtar | `passbox/master/kek/v1` | 32 | KEK |
| Recovery Key | `passbox/recovery/auth/v1` | 32 | Kurtarma doğrulama anahtarı, sunucuya gider |
| Recovery Key | `passbox/recovery/kek/v1` | 32 | Kurtarma KEK'i |
| Recovery Key | `passbox/recovery/check/v1` | 3 | Recovery Key metninin denetim baytları |

HKDF'de salt gerekmez: ana anahtar Argon2id'de salt'lanmıştır, Recovery Key ise zaten rastgeledir.

## VEK'in şifreli kopyaları

VEK 32 rastgele bayttır. Biri KEK, öteki kurtarma KEK'i ile şifrelenen iki kopyası sunucuda durur.

- `wrapped_key`: VEK'in AES-GCM ile şifreli hali, 48 bayt
- AAD: `passbox/vault-key/v{version}/{vault_id}/{kind}`; `kind` ya `master` ya `recovery`

Tarayıcı VEK'i dışa aktarılamayan bir `CryptoKey` olarak tutar, yani JavaScript onu kullanabilir ama baytlarını okuyamaz. VEK yalnızca yeni bir kopyası yazılırken (kayıt, parola ya da Recovery Key değişikliği) dışa aktarılabilir olarak açılır.

## Kayıtlar

1. Kayıt aşağıdaki şemaya göre denetlenir, JSON'a çevrilir ve UTF-8 olarak kodlanır.
2. Uzunluğu 256'nın katı olana kadar sonuna boşluk (0x20) eklenir. Sonuç en fazla 65.536 bayttır.
3. VEK ile AES-GCM uygulanır. `ciphertext` 272 ile 65.552 bayt arasındadır.

AAD: `passbox/item/v{version}/{vault_id}/{item_id}/{revision}`

`revision`, kaydın yazılınca alacağı değerdir: yeni kayıtta 1, her değişiklikte bir fazlası. Başında sıfır olmadan, onluk yazılır. AAD'nin hiçbir parçası `/` içeremez, bu yüzden iki farklı kayıt aynı metni veremez.

Boşluk eklenmeseydi sunucu, bir kaydın boyu değiştikçe parolanın kaç karakter uzayıp kısaldığını görürdü. JSON sondaki boşluğu yok saydığı için çözerken ayrıca silmek gerekmez.

NIST SP 800-38D, rastgele nonce ile bir anahtarın en fazla 2³² kez kullanılmasını ister. 5.000 kayıtlık bir kasa bu sınıra ancak her kayıt 850 bin kez değiştirilirse ulaşır.

### Kayıt içeriği

Her kayıtta `type` ve boş olamayan `name` bulunur. Klasör dışındakilerde `folderId` (klasör kaydının kimliği ya da `null`) ve `favorite` (`true` ya da `false`) da vardır.

| Kayıt | `type` | Öteki alanlar |
| --- | --- | --- |
| Giriş bilgisi | `login` | `url`, `username`, `password`, `notes` |
| API anahtarı | `apiKey` | `service`, `key`, `secret`, `environment`, `expiresOn`, `notes` |
| SSH | `ssh` | `host`, `port`, `username`, `password`, `privateKey`, `passphrase`, `notes` |
| Veritabanı | `database` | `engine`, `host`, `port`, `database`, `username`, `password`, `notes` |
| Güvenli not | `note` | `text` |
| Klasör | `folder` | yok |

- `environment` ya `test` ya `live` olur.
- `expiresOn` `YYYY-MM-DD` biçiminde bir gün ya da `null`dır.
- `port` 1 ile 65535 arasında bir tam sayı ya da `null`dır. `null`, varsayılan port demektir.
- `engine` serbest metindir (`postgresql` gibi), böylece yeni bir veritabanı türü biçimi değiştirmez.
- Geri kalanlar metindir; boş bırakılan alan `""` olur.

Bütün alanlar her zaman yazılır, tanınmayan alan reddedilir. Şema hem şifrelemeden önce hem çözdükten sonra uygulanır.

## Recovery Key metni

Kullanıcının gördüğü metin 35 bayttan oluşur: 32 baytlık anahtar ve 3 denetim baytı. Crockford Base32 ile tam 56 karakter eder ve dörtlü 14 grup halinde yazılır:

```
810M-4GT4-8N34-EJ29-995M-RKAE-9X85-2MJK-AHAN-CNTR-B5D5-PQ2X-BSFZ-Y9E1
```

Alfabe `0123456789ABCDEFGHJKMNPQRSTVWXYZ`dir, en anlamlı bit önce gelir. Rakamlarla karışan `I`, `L`, `O` ile `U` kullanılmaz.

Kullanıcı metni girerken:

- Boşluklar ve tireler atılır, küçük harfler kabul edilir.
- `I`, `i`, `ı`, `İ`, `L` ve `l` yerine `1`, `O` ve `o` yerine `0` okunur.
- Uzunluk, karakterler ve denetim baytları tutmuyorsa anahtar sunucuya hiç gönderilmeden hata gösterilir. Rastgele bir yazım hatasının denetimden geçme olasılığı yaklaşık 17 milyonda birdir; onu da sunucu reddeder.

## Tarayıcının reddettikleri

| Durum | Sonuç |
| --- | --- |
| KDF ayarı ya da salt yukarıdaki kurallara uymuyor | Türetme başlamaz, sunucuya anahtar gitmez |
| `version` tanınmıyor | Veri açılmaz, sayfayı yenilemek önerilir |
| Kimlik, `revision`, base64 ya da uzunluk kurala uymuyor | Veri açılmaz |
| GCM doğrulaması tutmuyor | Veri açılmaz |
| Çözülen metin UTF-8, JSON ya da şemaya uymuyor | Veri açılmaz |

GCM doğrulaması yanlış parolada, değiştirilmiş veride ve başka bir kasaya, kayda ya da `revision`'a taşınmış veride aynı hatayı verir; tarayıcı bunları birbirinden ayıramaz. Açılamayan kayıt sessizce atlanmaz, hatalı olarak gösterilir.

## Biçim değişirse

- Algoritma, etiket, AAD, boşlukla tamamlama ya da kayıt alanları değişirse `version` artar ve yeni etiketler `v2` olur. Yeni arayüz eski sürümü de okur.
- Yayınlanmış bir sürümün tanımı ve test vektörleri değiştirilmez, yenileri eklenir.
- Varsayılan KDF ayarını değiştirmek biçimi değiştirmez. Her kullanıcının ayarı kendi hesabında durur ve bir sonraki parola değişikliğinde yenilenir.

## Biçimin sınırları

- Master Password ya da Recovery Key değişince VEK aynı kalır. Eskisini ve o günden kalma bir veritabanı kopyasını ele geçiren kişi VEK'i elde eder, sonradan eklenenler dahil eline geçen her kaydı açar.
- Sunucu, KDF ayarını izin verilen alt sınıra kadar düşürebilir.
- Sunucu, bir kaydın boyunu 256 baytlık basamaklarla görür.

## Test vektörleri

Değerler Python'da argon2-cffi, cryptography (AES-GCM) ve standart HMAC (HKDF) ile üretildi; hash-wasm ve Web Crypto'nun aynı sonucu verdiği denetlendi. Baytlar onaltılık yazılmıştır. Parola `Üç ağaç, ½ şişe ve İğde`dir; `nfc` ve `nfd` aynı parolanın birleşik ve ayrık yazılışıdır. Testler bu değerleri kopyalamaz, aşağıdaki bloğu okur.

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
