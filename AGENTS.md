# PassBox çalışma kuralları

Bu depoda çalışan herkes ve her kod ajanı için geçerlidir. Bir karar değişirse önce bu dosya ve `docs/` güncellenir, sonra kod yazılır.

- Mimari, veri modeli ve API: [docs/architecture.md](docs/architecture.md)
- Anahtarlar, akışlar ve güvenlik modelinin sınırları: [docs/security.md](docs/security.md)
- Aşamaların kapsamı ve bitiş testleri: [docs/phases.md](docs/phases.md). Bir aşamada çalışmaya başlamadan önce o bölüm okunur.

## Proje

PassBox, herkesin kendi sunucusuna Docker Compose ile kurduğu, çok kullanıcılı bir parola yöneticisidir. Kayıtlar tarayıcıda şifrelenir, sunucu yalnızca şifreli veriyi saklar. Alan adı şart değildir, PassBox sunucunun herkese açık IP adresiyle de kurulur. Lisans AGPL-3.0, arayüz Türkçe ve İngilizcedir.

## Durum

**Şu anki aşama: 1 (Altyapı).** Bitiş testleri yerelde `scripts/smoke_test.py` ile geçiyor. Gerçek bir sunucuda, gerçek Let's Encrypt sertifikası ve gerçek SMTP sunucusuyla henüz denenmedi; o deneme geçmeden aşama bitmiş sayılmaz.

Bir aşama, bitiş testlerinin hepsi geçince biter. Proje sahibi onaylamadan sonraki aşamaya geçilmez.

## Değişmez güvenlik kuralları

Bunlardan birini bozan değişiklik, bütün testleri geçse bile kabul edilmez.

1. Master Password, ana anahtar, KEK, Recovery Key ve VEK'in açık hali tarayıcıdan çıkmaz. Sunucuya yalnızca bunlardan türetilen giriş ve kurtarma doğrulama anahtarları gider.
2. Web Crypto ve hash-wasm yalnızca `frontend/src/crypto` içinden çağrılır.
3. Her şifreleme 12 baytlık yeni bir rastgele nonce kullanır.
4. Şifreli veri ait olduğu yere bağlanır (AAD). Kayıtlar kasa kimliği, kayıt kimliği, `version` ve `revision` ile; VEK kopyaları kasa kimliği, tür ve `version` ile bağlanır.
5. Master Password, Argon2id'den önce NFKC'ye çevrilir. Kırpılmaz, harf boyutu değiştirilmez.
6. Tarayıcı, 19 MiB ve 2 turun altındaki KDF ayarını reddeder.
7. Anahtarlar `localStorage`, `sessionStorage` veya IndexedDB'ye yazılmaz.
8. Üçüncü taraf script, analitik, CDN veya dış font kullanılmaz. CSP gevşetilmez.
9. Django'nun hazır admin paneli, `createsuperuser` ve `changepassword` kullanılmaz; üçü de parolayı düz haliyle sunucuya verir.
10. Başkasına ait bir kimlik her metotta 404 döner. Her yeni endpoint izolasyon testine eklenir.
11. Bir e-postanın kayıtlı olup olmadığı yanıttan, hata kodundan veya süreden anlaşılmaz.
12. Loglara, hata mesajlarına ve Celery görev argümanlarına parola, kod, token, anahtar veya istek gövdesi yazılmaz. Davet token'ı adresin `#` kısmında taşınır.
13. Gizli değerler yalnızca `secrets/` dosyalarından okunur. `.env` içine ve depoya yazılmaz.
14. E-posta ve anahtar metinlerinde yerele bağlı harf dönüşümü (`toLocaleLowerCase`, `toLocaleUpperCase`) kullanılmaz; Türkçe i/İ/ı/I sonucu bozar.

## Teknolojiler

Kurulu paketler `backend/pyproject.toml`, `frontend/package.json` ve Docker dosyalarında yazar. Sonraki aşamalar için seçilenler:

| Katman | Seçim |
| --- | --- |
| Backend güvenliği | argon2-cffi 25.1, django-axes 9.1, pyotp 2.12, cryptography 51 |
| Tarayıcıda şifreleme | Web Crypto, hash-wasm 4.13 |
| Tarayıcıda doğrulama | Zod 4.6, zxcvbn-ts 4.3 |
| Test | Playwright 1.66 |

- TypeScript 7'ye geçilmez; typescript-eslint henüz yalnızca 6.1'in altını destekliyor.
- Bir paket ilk kullanıldığı aşamada eklenir, önceden eklenmez. Kilit dosyaları (`uv.lock`, `package-lock.json`) repoda durur.
- npm kurulum betikleri kapalıdır (`frontend/.npmrc`).

## Komutlar

Geliştirme:

```bash
docker compose -f docker-compose.dev.yml up -d
cd backend && uv sync && uv run python manage.py migrate && uv run python manage.py runserver 8010
cd frontend && npm ci && npm run dev
```

Kontroller, commit'ten önce hepsi geçmeli:

```bash
cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run build
python scripts/smoke_test.py
```

## Kod kuralları

- Tanımlayıcılar İngilizce; yorumlar, belgeler ve commit mesajları Türkçedir.
- Kullanıcının gördüğü her arayüz metni `frontend/src/i18n/tr.json` ve `en.json` dosyalarındadır. API metin değil hata kodu döner, metni arayüz seçer.
- Satır sonları LF'dir; kabuk betikleri container'da çalışır.
- Yorum, kodun ne yaptığını değil neden öyle yapıldığını söyler.
- Güvenlik davranışı testle birlikte yazılır: önce reddedilmesi gereken durum, sonra çalışması gereken.

## Çalışma biçimi

- Her aşama kendi branch'inde küçük commit'lerle ilerler.
- Proje sahibi açıkça söylemeden GitHub'a gönderilmez, sürüm yayınlanmaz, sunucuya kurulmaz.
- Aşama sonunda bitiş testlerinin gerçek çıktısı gösterilir. Koşulamayan test açıkça yazılır ve aşama bitti sayılmaz.
- Yedi aşama aynı sürümde geçene ve `crypto` modülü ile giriş akışını dışarıdan bir güvenlik uzmanı inceleyene kadar README'nin başındaki "deneysel" uyarısı kalır.

## İlk sürüme girmeyenler

Takım kasaları ve paylaşım, tarayıcı eklentisi, mobil uygulama, CLI, Bitwarden içe ve dışa aktarma, kasa anahtarını yenileme.
