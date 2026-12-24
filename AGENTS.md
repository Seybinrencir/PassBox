# PassBox development plan and working rules

This file is the project's only plan. It applies to everyone who works in this repository, including every coding agent. If a decision changes, this file is updated first and the code is written after that.

## Status

Phase 7 (Release) was completed on 2026-12-23, and with it all seven phases. The project owner decided that the copies of the backups go to Backblaze B2 or Cloudflare R2, whichever the admin of an installation chooses, and accepted the other changes to the plan by merging the phase. The first version, `v0.1.0`, was published the same day. Three of the exit tests pass with `scripts/smoke_test.py`. The project owner reported the last one: somebody who did not know the project completed the installation with the README. They also reported that PulseWatch monitors the real server. On 2026-12-24 they set the copies of the backups up with a real R2 bucket and reported that the backup arrived there. B2, and restoring a copy from either of the two, were tried only with S3 servers in their place. The exit tests have not been run on a real phone yet. PassBox stays experimental until a security expert has reviewed it.

Phase 6 (Admin panel) was completed on 2026-12-22. The project owner accepted the changes to the plan by merging the phase. The exit tests pass with `scripts/smoke_test.py`, in Chromium, Firefox and WebKit, with and without email; they have not been run on a real phone yet. An update from Phase 5 was tried out with a real installation: open sessions, accounts and invite links go on working.

Phase 5 (Account security) was completed on 2026-12-21. The project owner accepted the changes to the plan by merging the phase. The exit tests pass with `scripts/smoke_test.py`, in Chromium, Firefox and WebKit, with and without email; they have not been run on a real phone yet. An installation that is updated needs `sh scripts/setup.sh` once more, which creates `secrets/totp_key`.

Phase 4 (Vault) was completed on 2026-12-21. The project owner accepted the changes to the plan by merging the phase. The exit tests pass with `scripts/smoke_test.py`, in Chromium, Firefox and WebKit, with and without email; they have not been run on a real phone yet. On a laptop, a real installation unlocks a vault of 2,000 items and lists them in 2.1 to 3.4 seconds, depending on the browser, and a search answers in less than 0.4 seconds.

Phase 3 (Account and session) was completed on 2026-12-20. The project owner accepted the changes to the plan the same day. The exit tests pass locally and in GitHub Actions with `scripts/smoke_test.py`, in Chromium, Firefox and WebKit, with and without email. They have not been run on a real phone yet.

Phase 2 (Encryption engine) was completed on 2026-12-20. The project owner approved the data format ([docs/crypto.md](docs/crypto.md)) the same day. The exit tests pass locally and in GitHub Actions. Unlocking takes 0.54 seconds on a laptop and less than 1 second on the project owner's phone, so the default Argon2id settings stay as they are.

Phase 1 (Infrastructure) was completed on 2026-12-19. Its exit tests were run locally and in GitHub Actions with `scripts/smoke_test.py`, and checked by hand on the real server. On 2026-12-20 the project owner reported that all services on the server are `healthy`.

A phase is complete when all of its exit tests pass. The next phase does not start until the project owner approves it.

| Phase | Result | Status |
| --- | --- | --- |
| 1. Infrastructure | An empty app opens on the server over HTTPS | Done (2026-12-19) |
| 2. Encryption engine | Key derivation, item encryption and recovery pass their tests | Done (2026-12-20) |
| 3. Account and session | A user registers with an invite, logs in and unlocks their vault | Done (2026-12-20) |
| 4. Vault | Items of five types can be added, edited and searched | Done (2026-12-21) |
| 5. Account security | 2FA, password change, recovery and session management work | Done (2026-12-21) |
| 6. Admin panel | The admin manages users, invites and the system status | Done (2026-12-22) |
| 7. Release | Backups, hardening, documents and security tests are complete | Done (2026-12-23) |

The encryption engine comes before the account system, because registration and login also use the keys derived from the Master Password.

## Summary

PassBox is a multi-user password manager that people install on their own server with Docker Compose. Items are encrypted in the browser, and the server stores only encrypted data.

| Topic | Decision | What it means |
| --- | --- | --- |
| Distribution | Self-hosted only | Every installation has its own database, users and admin |
| Address | No domain name needed | PassBox can also be installed with the server's IP address |
| Password | A single Master Password, as in Bitwarden | The server receives a login key derived from the password instead of the password. A forgotten password cannot be reset by email, only the Recovery Key helps |
| Session | Django session and HttpOnly cookie | JavaScript cannot read the session, and the server can end any session at once |
| Item types | Login, API key, SSH, database, secure note | All five are open to everyone in the first release |
| License | AGPL-3.0 | Anyone who changes PassBox and offers it to others must publish their code too |
| Email | Optional | Without it, the admin passes on the invite link, addresses are not verified, recovery needs only the Recovery Key, and alerts appear only in the app. Public registration cannot be turned on without email |
| Interface languages | Turkish and English | The texts have been in translation files since Phase 1 |

## Fixed security rules

A change that breaks one of these is not accepted, even if it passes every test.

1. The Master Password, the master key, the KEK, the Recovery Key and the unencrypted VEK never leave the browser. The server receives only the login key and the recovery verification key, which are derived from them.
2. Only `frontend/src/crypto` calls Web Crypto and hash-wasm.
3. Every encryption uses a new random 12-byte nonce.
4. Encrypted data is bound to its place (AAD). Items are bound to the vault ID, the item ID, `version` and `revision`; VEK copies are bound to the vault ID, the kind and `version`. If the server puts one item in place of another, the browser refuses to open it.
5. The Master Password is normalized to NFKC before Argon2id. It is not trimmed, and its case is not changed.
6. The browser rejects KDF settings below 19 MiB and 2 passes. This is one of the minimum settings that OWASP gives.
7. Keys are never written to `localStorage`, `sessionStorage` or IndexedDB.
8. Third-party scripts, analytics, CDNs and external fonts are not used. The CSP is not relaxed.
9. Django's built-in admin, `createsuperuser` and `changepassword` are not used; all three give the server the plain password.
10. An ID that belongs to someone else returns 404 for every method. Every new endpoint is added to the isolation test.
11. Neither the response, the error code nor the timing reveals whether an email is registered.
12. Passwords, codes, tokens, keys and request bodies are never written to logs, error messages or Celery task arguments. The invite token travels in the `#` part of the address, so it never reaches the server logs.
13. Secret values are read only from the files in `secrets/`. They are not written to `.env` or to the repository.
14. Locale-dependent case conversion (`toLocaleLowerCase`, `toLocaleUpperCase`) is not used on email or key text; the Turkish i/İ/ı/I breaks the result.

## Architecture

Six containers run on the server, and only Nginx is open to the outside. PostgreSQL and Redis are on a network without internet access. The worker is the only background service that can reach the internet, because it sends the email and the backups.

```
Browser (React interface and encryption module; the password and the unencrypted VEK stay here)
   │ HTTPS, items are sent encrypted
   ▼
 nginx ──/api/──► web ──► db (PostgreSQL)
                   │
                   └────► redis ◄── beat
                            │
                            ▼
                          worker ──► SMTP server, external backup storage
```

| Service | Job | Networks | Reaches the internet |
| --- | --- | --- | --- |
| `nginx` | Interface files, `/api/` routing, certificate, security headers, rate limits | `public`, `app` | Yes, for Let's Encrypt |
| `web` | Django and Gunicorn: sessions, permissions, API; migrations at startup | `app`, `data` | No |
| `worker` | Celery: email, backups, cleanup | `public`, `data` | Yes, for SMTP and the backup storage |
| `beat` | Celery Beat: scheduled tasks | `data` | No |
| `db` | PostgreSQL: accounts and encrypted items | `data` | No |
| `redis` | Task queue and cache; writes nothing to disk | `data` | No |
| `certificate` | Creates the certificate of the `own` mode and ends before `nginx` starts | None | No |

The `app` and `data` networks are defined as `internal`.

The six services run as a non-root user, with a read-only file system, without capabilities and without a way to get new ones. What they write goes to a volume or stays in memory. `certificate` is the only container that starts as root: nobody else can read the key of the CA then, not even `nginx`, which is the one that talks to the internet. It has no network, and the only capability it keeps is changing the owner of a file.

### Address and HTTPS

PassBox works only over HTTPS, because browsers disable Web Crypto on insecure connections. `PASSBOX_TLS` in `.env` selects where the certificate comes from:

| Value | When | Requirement |
| --- | --- | --- |
| `own` | IP address, home network, a server where 80 and 443 are taken | None. PassBox creates its own certificate authority (CA). The browser shows a warning until the CA is added to the device |
| `letsencrypt` | Domain name or public IP | Requests to port 80 must reach PassBox |
| `proxy` | Another proxy provides HTTPS | Selected with `docker-compose.proxy.yml`; PassBox listens only on `127.0.0.1:8080` |

- The CA of the `own` mode is valid only for the address of PassBox (name constraints). Windows, Chromium and Firefox reject a certificate that it signs for another site, even if the key of the CA is stolen; this was tested in comparison with a CA without constraints. It has not been tested on phones yet.
- Let's Encrypt gives IP addresses only six-day certificates, through the `shortlived` profile. Nginx's ACME module renews them by itself.
- The certificates and the ACME account are in the `certificates` volume. If it is deleted, a Let's Encrypt limit can be hit, and in `own` mode the CA must be added to the devices again.

## Technologies

| Layer | Choice | Note |
| --- | --- | --- |
| Backend | Python 3.14, Django 5.2 LTS, DRF 3.18, Gunicorn 27 | Gets security updates until April 2028; moves to 6.2 LTS once that is released |
| Data | PostgreSQL 17, psycopg 3.3, Redis 7.4 | Vault data is kept only in PostgreSQL |
| Background | Celery 5.7, Celery Beat | Email, daily backup, cleanup of expired records |
| Backend security | argon2-cffi 25.1, django-axes 9.1, pyotp 2.12, cryptography 51 | Hashing, login lockout, TOTP, encryption of the 2FA secret |
| Interface | React 19.3, TypeScript 6.0, Vite 8.4, Tailwind CSS 4.3, React Router 8.5 | No move to TypeScript 7, because typescript-eslint does not support it yet. Node 26 is used only for the build |
| Encryption in the browser | Web Crypto, hash-wasm 4.13 | AES-GCM and HKDF come from the browser, Argon2id from hash-wasm |
| Validation in the browser | Zod 4.6, zxcvbn-ts 4.3 | Item schemas and password strength |
| QR code | uqr 0.1 | Turns the 2FA setup address into a QR code, which React draws as SVG elements without `innerHTML`; it has no dependencies |
| Proxy | Nginx 1.30 and the official ACME module | No separate certbot needed |
| Backups | pg_dump 17, age, boto3 1.45 | `pg_dump` and `age` come with Debian. B2 and R2 both speak the S3 protocol, so boto3 is enough for the two |
| Tests | pytest, Vitest 5.1, Playwright 1.66 | Backend, encryption module, end-to-end flows |
| Packages and build | uv, npm, Docker Compose, GitHub Actions | The lock files are in the repository |
| Release | cosign 3, pip-audit 2.10, Trivy 0.77, OWASP ZAP 2.17 | Run only in GitHub Actions, no installation needs them |

A package is added in the phase that first uses it, not before. npm install scripts are off (`frontend/.npmrc`).

### Folder structure

```
PassBox/
├── backend/
│   ├── config/settings/        base, dev, prod
│   ├── apps/                   accounts, security, vault, audit, instance
│   ├── tests/
│   └── pyproject.toml
├── frontend/
│   ├── src/crypto/             the only place that calls Web Crypto
│   ├── src/features/           auth, vault, security, admin, status
│   ├── src/components/         parts that several screens use
│   ├── src/i18n/               tr.json, en.json
│   ├── src/api/
│   └── e2e/
├── nginx/
├── scripts/                    setup.sh, backup.sh, restore.sh, smoke_test.py
├── docs/                       architecture, security, crypto, installation
├── docker-compose.yml
├── docker-compose.dev.yml
├── docker-compose.proxy.yml
└── docker-compose.test.yml
```

## Security model

Two separate keys are derived from the same password: one goes to the server for login, the other opens the vault and stays in the browser.

### Keys

| Key | How it is created | Where it is kept |
| --- | --- | --- |
| Master Password | Chosen by the user, at least 12 characters | Only with the user |
| Master key | Argon2id: 64 MiB, 3 passes, parallelism 4, random 16-byte salt | In browser memory while unlocking, wiped afterwards |
| Login key | HKDF-SHA256 from the master key, label `passbox/master/auth/v1` | Goes to the server; the database keeps only its Argon2id hash |
| KEK | HKDF-SHA256 from the master key, label `passbox/master/kek/v1` | In browser memory while unlocking, wiped afterwards |
| VEK (vault key) | 32 random bytes | Unencrypted in browser memory while the vault is unlocked, two encrypted copies on the server |
| Recovery Key | 32 random bytes, shown once at registration | Only with the user |
| Recovery verification key | HKDF-SHA256 from the Recovery Key, label `passbox/recovery/auth/v1` | Goes to the server; the database keeps only its hash |
| Recovery KEK | HKDF-SHA256 from the Recovery Key, label `passbox/recovery/kek/v1` | In browser memory during recovery |

The Argon2id settings are the option that RFC 9106 recommends for environments with limited memory. Web Crypto has no Argon2id; it runs through hash-wasm in a Web Worker.

### Who can register

The admin chooses one of three modes:

| Mode | Who can register |
| --- | --- |
| Invite only (default) | The address that an invite was created for |
| Public | Also everyone who confirms their address with the code sent to it. Without email it works like invite only, so it can be selected only if email is set up |
| Closed | Nobody. No invites can be created, and the open ones do not work until the mode changes again |

An invite from the `create_admin_invite` command works in every mode, so the person who runs the server can always create an admin. Everyone can ask the server for the mode, because the login page says how to get an account.

### Registration

1. The user opens the invite link. The server says which address the invite belongs to, or that it is no longer valid, so nobody prepares an account for nothing. In public mode, the user can open the registration page without a link and types their address there. The user then chooses a Master Password.
2. The browser creates the vault ID, the salt, the VEK and the Recovery Key, and derives the other keys. The vault ID is created by the browser because the VEK copies are bound to it.
3. The Recovery Key is shown on the screen once. The user cannot continue without confirming that they saved it.
4. The login key, the recovery verification key, the salt, the KDF settings and the two encrypted copies of the VEK go to the server.
5. Without email, the account is created at once. If email is set up, the data waits as a pending registration, and the account is created when the code sent to the address is entered. Until then the invite stays valid, and neither login nor `prelogin` shows a trace of the attempt.

An attempt with an email that is already registered gets the same response. The request does not even look the address up; the worker does, and only the email it sends to that address says so. If email is not set up, registration works only by invite. In public mode, at most 3 registrations of the same address can wait for their code, and one client address can start 30 in an hour, so that PassBox cannot be used to flood mailboxes. A completed registration goes on counting until its code would have expired: a place that becomes free earlier would tell a stranger that the address has just got an account.

An invite cannot be created for a registered address. A new invite replaces the open one of the same address, and registering ends the rest. The link of an invite is shown once, and if email is set up it is also sent to the address. Its token is derived from the random ID of the invite with `SECRET_KEY`, so the worker can write it into the email although it is neither stored nor given to a task.

### Login and unlocking

1. The browser sends the email and receives the salt and the KDF settings. An unregistered email always gets the same fake salt.
2. The browser derives the login key and sends it. If 2FA is on, the server then asks for a code: the six digits of the authenticator app or one of the backup codes. This step is valid for 5 minutes; after 5 wrong codes the login starts over, and the wrong codes count toward the lockout of the login. The browser keeps the KEK in memory only until the code is accepted, and drops it when the 5 minutes are over or the user goes back.
3. The server opens the session and gives out the encrypted VEK only after that.
4. The browser opens the VEK with the KEK and decrypts the items in memory.
5. The VEK is wiped when the page is reloaded or left, or after 15 minutes without activity. The Master Password is then asked for again, even if the session continues. Locking or logging out in one tab locks the other tabs too.

### Two-step verification

1. The server creates the TOTP secret, encrypts it with the key in `secrets/totp_key`, and the browser shows it as a QR code and as text.
2. 2FA is on only after the first code of the authenticator app is confirmed. The server then gives 10 backup codes, which are shown once and work once each. A TOTP code that was accepted once is not accepted again.
3. The backup codes do not depend on `secrets/totp_key`: if the key is lost, the user logs in with a backup code and sets 2FA up again.
4. `web` does not start without a valid `secrets/totp_key`. `worker` and `beat` do not get the key.

The admin can make 2FA mandatory. The session of a user without 2FA then gets only what the setup needs, not even the encrypted VEK: the interface asks them to set 2FA up, and opens the vault after that. This holds for sessions that are already open as well. The admin has to turn on their own 2FA first. Users can still turn 2FA off, for example to move to a new phone, but then have to set it up again before the vault opens.

Since the browser has no VEK to check the Master Password with during that setup, only the server checks it. The browser keeps the KEK until the backup codes are saved, so that the vault opens right after that, and drops it together with what the setup shows after 15 minutes without activity. Recovery is the one exception: it gives out the recovery copy of the VEK also without 2FA, because the user needs a new Master Password before they can set 2FA up. The session that it opens is limited like any other.

### Confirming with the Master Password

Turning 2FA on or off and renewing the Recovery Key need the Master Password again, besides the open session. The browser first checks it by opening the VEK, then sends the login key derived from it; the server verifies it like a login, so wrong ones count toward the lockout. A session left open on an unlocked device is then not enough to lock the owner out with someone else's authenticator, to turn 2FA off or to get a Recovery Key of one's own.

### Changing the Master Password

1. The browser opens the VEK with the old password and encrypts it again with the KEK derived from the new password. A wrong old password does not open the VEK, so nothing is sent.
2. The server verifies the old login key and writes the new values in a single database transaction.
3. All other sessions are closed, and the other tabs of the same browser lock, because they would unlock with the old settings. The items are not encrypted again, and the Recovery Key stays valid. The new password gets a new salt and the current default KDF settings.

### Recovery

1. The user enters their email and the Recovery Key. If email is set up, the code sent to their address is asked for as well, and if 2FA is on, its code too. The request that sends the code answers the same for every address; only the worker looks the address up, and it sends a code only to a registered one. A code is valid for 15 minutes and 5 attempts, and an address has at most 3 at a time. A used code goes on counting until it would have expired, because only an address with an account can use one.
2. The server checks the emailed code, the verification key and the 2FA code, and gives out the recovery copy of the VEK only when all of them are right. Wrong Recovery Keys and wrong 2FA codes count toward the lockout of the login. Whoever was logged in in that browser is logged out.
3. Within 15 minutes, the user chooses a new Master Password and gets a new Recovery Key; nothing changes on the server until they confirm that they saved it. Then the old ones become invalid, 2FA stays as it was, all sessions are closed, and the browser that completed the recovery is logged in with the new password.

The admin can reset the 2FA of a user who has lost both the 2FA device and the backup codes. This is written to the user's security history, and the user is also notified if email is set up. The admin cannot open the vault this way; login still needs the Master Password.

### What the admin can do

- The admin sees the address of every user, when they registered and last logged in, whether 2FA is on, and the number of their items. Folders are counted too, because the server cannot tell them apart. No answer to the admin contains encrypted data, a wrapped key or a KDF setting.
- The admin can disable an account, which closes its sessions and keeps its data, or delete it, which deletes the vault for good. The admin can also give and take away admin rights.
- There is always at least one active admin: the last one cannot be disabled, deleted or lose the admin rights, whoever tries it.
- Admins cannot reset their own 2FA here, because an open session would then be enough to turn it off without the Master Password.
- What an admin does is written to their own security history, together with the account that it was done to. The history of that user shows it too, without the address and the browser of the admin.
- The admin sees whether PostgreSQL, Redis and `worker` answer, how much space is left on the disk, and when the last backup was made. A test email goes only to the admin's own address. If it cannot be sent, the panel names the settings that are probably wrong and shows what the mail server answered.

### Sessions and security history

Every login adds a session to the user's list, with the browser, the operating system, the IP address and the time it was last used. The user can close any of them, or all the others at once. A session that is not on the list is not accepted.

The security history keeps logins and changes to the account for 180 days, without content. A login counts as a new device if no earlier event of the account came from the same browser and operating system family; the version number is ignored. If email is set up, the user also gets an email about a new device, a password change, a recovery and 2FA being turned off, also when an admin reset it.

### Backups

1. Once a day after 02:00 UTC, `worker` saves the database with `pg_dump` and encrypts it with `age` before anything reaches the disk. `beat` asks every hour whether the backup of the day is still missing, so a server that was switched off or a storage that did not answer catches up. As long as there is no account, there is nothing to back up; an empty installation that waits for a restore then adds nothing to the bucket.
2. A backup stays on the server, in the `backups` volume, and is copied to a bucket at Backblaze B2 or Cloudflare R2. The admin chooses one of the two. The copy is optional, but without it the panel says that the backups are lost together with the server.
3. In both places, the newest backup of each of the last 7 days and of each of the last 4 weeks is kept; days and weeks without a backup do not count. Of the last 2 days every backup is kept, so that the one from before an update survives the next one. The others are deleted, but never before a new one is complete. B2 only hides a deleted file and keeps its old versions, so PassBox deletes those as well.
4. The name of a backup contains the address of the installation. In the bucket, PassBox deletes only the backups of its own address, so a second installation that uses the same bucket, for example to try out a restore, loses nothing. If the storage refuses to delete a file, for example because the bucket locks it, the old copy stays and the backup still counts as complete.
5. The server has only the public key. `scripts/backup.sh setup` creates the key pair and shows the private key once. It is needed only to restore a backup, and is neither stored nor logged then.
6. Sessions are not in a backup. A session that was closed later would come back to life with it, and the file would contain cookies that still work.
7. `scripts/restore.sh` replaces the whole database in a single transaction. If the key is wrong or the file is damaged, the old data stays.

The `.env` file and the `secrets/` folder are not in the backup, because one stolen file would then be enough for everything. The documents say that they must be stored separately: without `secrets/totp_key`, users with 2FA need a backup code after the restore.

### Limits of the model

- The person who runs the server can change the interface code and steal passwords that are typed from then on. The README says this plainly, and releases are signed.
- If a proxy terminates HTTPS instead of PassBox, the person who runs that proxy is in the same position.
- The server sees the emails, the number of items, their approximate sizes and the times of operations.
- The server can delete an item, or bring back old content together with its old `revision`; the browser does not notice this.
- When the Master Password or the Recovery Key changes, the VEK stays the same. Anyone who gets hold of the old one and a database copy from that time can open every item they obtain, including those added later.
- Browsers do not apply HSTS to IP addresses. A PassBox installed with an IP must always be opened with `https://`.
- Cookies are not separated by port. An HTTPS app on another port of the same address can receive PassBox's session cookie.
- JavaScript memory cannot be wiped with certainty. Key bytes are zeroed, but copies of the password text can stay in memory for a while.
- If email is not set up and 2FA is off, anyone who gets hold of the Recovery Key can take over the account with that alone, and the user is not notified.
- If the Master Password and the Recovery Key are both lost, the vault can never be opened again.
- If `secrets/totp_key` is lost, the codes of the authenticator apps stop working; users need a backup code, or the admin resets their 2FA.
- After a 2FA reset, and as long as a user has not set up a mandatory 2FA, the Master Password alone is enough to log in and to set 2FA up.
- In public mode, everyone with a mailbox can store 5,000 items of 64 KB, about 300 MB. A few hundred accounts are enough to fill the disk of a small server. The system status warns when less than a tenth of it is free.
- Whoever controls the server can also delete the copies of the backups, because PassBox deletes the old ones with the same key. If the admin turns it on, a lock at B2 or R2 prevents this: nobody can delete a file for 30 days then.
- A restored backup brings back the state of its day. A Master Password, a Recovery Key or a 2FA backup code that was replaced or used later is valid again, and a deleted account is back.
- If the private key of the backups is lost, nobody can open them. New ones can be made with a new key.
- The browser and the operating system come from the User-Agent header, which anyone can change. The new device alert does not catch someone who imitates the owner's browser.
- PassBox clears a copied secret from the clipboard only while its page is open. Firefox and Safari let a page write to the clipboard only right after a click or a key press, so there the secret is cleared at the first one after the 30 seconds. The clipboard history of the system, such as Windows' Win+V or a phone keyboard, can keep a copy.

## Item types

All five types are open to every user; everyone picks what they need from the "New item" menu. The whole item, including its type and name, is encrypted in the browser as a single JSON. The folder and the favorite mark are in this JSON too, so the server does not see them.

| Type | Fields | Extra function |
| --- | --- | --- |
| Login | Name, site address, username, password, notes | Password generator |
| API key | Name, service, key, secret key, environment (test or live), expiry date, notes | Marks keys that expire soon in the list |
| SSH | Name, host, port, user, password or private key, key passphrase, notes | Copies a ready `ssh` command |
| Database | Name, database type, host, port, database name, user, password, notes | Copies the connection address |
| Secure note | Name, text | Secrets that do not fit the other types |

A folder is an item too, with only a name. Deleting a folder does not delete the items in it; they are shown without a folder.

## Data model

Fourteen tables are spread over five Django apps. The name, type and folder of an item are never readable in any column; the vault content is only in the `VaultItem.ciphertext` field.

| App | Model | Main fields | Note |
| --- | --- | --- | --- |
| accounts | `User` | id (UUID), email, password, kdf_salt, kdf_params, email_verified_at, is_staff, is_active | `password` is the Argon2id hash of the login key; `is_staff` marks the admin |
| accounts | `Invite` | public_id (UUID), email, token_hash, is_admin, created_by, expires_at, used_at | Single use, valid for 72 hours. The token is derived from `public_id` with `SECRET_KEY`; its hash finds the invite |
| accounts | `PendingRegistration` | id (UUID), invite or email, data, attempts, expires_at | Waits for the code sent to the address, at most one hour; only if email is set up. In public mode it has an address instead of an invite. The two authentication keys are in it only as hashes |
| accounts | `EmailCode` | id (UUID), email, attempts, expires_at | Recovery; only if email is set up. It holds the address and not the user, so the request that creates it does not look the address up. The code is derived from the ID with `SECRET_KEY`, so it is neither stored nor given to a task |
| security | `UserSession` | id (UUID), user, session, user_agent, ip, created_at, last_seen_at | List of sessions and devices; deleted together with the Django session that it belongs to |
| security | `TotpDevice` | user, secret_encrypted, last_used_step, confirmed_at | The secret is encrypted with AES-GCM and the key in `secrets/totp_key`, which only `web` sees |
| security | `BackupCode` | user, code_hash, used_at | 10 backup codes for 2FA, 80 bits each; only their SHA-256 hash is kept |
| security | `RecoveryKit` | user, auth_key_hash, created_at | Verification of the Recovery Key |
| vault | `Vault` | id (UUID), owner, created_at | One vault per user in the first release; the browser creates its ID |
| vault | `VaultKey` | vault, kind, wrapped_key, nonce, version | Two rows per vault: `master` and `recovery` |
| vault | `VaultItem` | id (UUID), vault, ciphertext, nonce, version, revision, updated_at | Folders are encrypted items here too. The browser creates the ID, which is unique only within its vault: the primary key is the vault and the ID |
| audit | `AuditLog` | id (UUID), user, event, target_id, ip, user_agent, created_at | No content is written; deleted after 180 days |
| instance | `InstanceSettings` | registration_mode, require_2fa | A single row; without it, the defaults apply |
| instance | `BackupRun` | started_at, finished_at, status, name, size_bytes, copied_to, problem, detail | What the panel says about the last backup; `problem` is a code, `detail` is the answer of the storage. Deleted after 180 days |

- `revision` increases by one with every change and keeps two devices from overwriting each other's changes.
- `version` holds the encryption format; if the algorithm changes, old items can still be read.
- A table or field is added in the phase that uses it. Phase 1 has only `User`.

## API

All endpoints are under `/api/v1/`. Those outside `auth/` and `health/` need an open session. An ID that belongs to someone else always returns 404, whatever the method, so that not even its existence is revealed.

| Area | Endpoint | Method | Job |
| --- | --- | --- | --- |
| Login | `auth/csrf/` | GET | Gives the CSRF cookie, and the token in the answer as well |
| Login | `auth/registration/` | GET | Says who can register |
| Login | `auth/prelogin/` | POST | Gives the salt and the KDF settings |
| Login | `auth/invite/` | POST | Gives the address that a valid invite belongs to |
| Login | `auth/register/` | POST | Creates an account by invite or public registration |
| Login | `auth/verify-email/` | POST | Verifies the address with a code and creates the account, if email is set up |
| Login | `auth/login/` | POST | Verifies the login key; says if a 2FA code is needed |
| Login | `auth/2fa/` | POST | Verifies the TOTP code or a backup code |
| Login | `auth/logout/` | POST | Closes the session |
| Login | `auth/recovery/start/` | POST | Sends the recovery code, if email is set up |
| Login | `auth/recovery/verify/` | POST | Verifies the Recovery Key, and the code if email is set up; gives the recovery copy of the VEK |
| Login | `auth/recovery/complete/` | POST | Writes the new password values and the new Recovery Key, and logs the browser in |
| Account | `account/` | GET | Profile, KDF settings, the state of 2FA and whether it is mandatory |
| Account | `account/password/` | POST | Changes the Master Password; needs the old login key |
| Account | `account/recovery-key/` | POST | Renews the Recovery Key; needs the login key |
| Account | `account/2fa/` | POST | Starts the 2FA setup; needs the login key |
| Account | `account/2fa/confirm/` | POST | Verifies the first code, gives the backup codes |
| Account | `account/2fa/disable/` | POST | Turns 2FA off; needs the login key |
| Account | `account/sessions/` | GET, DELETE | Lists the sessions or closes the others |
| Account | `account/sessions/{id}/` | DELETE | Closes a single session |
| Account | `account/audit/` | GET | The user's security history, 50 events at a time |
| Vault | `vaults/` | GET | Gives the vault and the `master` copy of the encrypted VEK |
| Vault | `vaults/{id}/items/` | GET, POST | Lists the encrypted items, 200 at a time, or adds one |
| Vault | `vaults/{id}/items/{item_id}/` | PUT, DELETE | Changes or deletes the item; 409 and the current item if the `revision` does not match |
| Admin | `admin/users/` | GET | Lists the users, 200 at a time |
| Admin | `admin/users/{id}/` | PATCH, DELETE | Disables or enables the account, gives or takes away admin rights, or deletes it; 409 for the last admin |
| Admin | `admin/users/{id}/2fa/` | DELETE | Resets the user's 2FA |
| Admin | `admin/invites/` | GET, POST | Lists the open invites or creates one |
| Admin | `admin/invites/{id}/` | DELETE | Cancels the invite |
| Admin | `admin/settings/` | GET, PATCH | Registration mode and mandatory 2FA |
| Admin | `admin/health/` | GET | Status of the services, the disk and the last backup |
| Admin | `admin/test-email/` | POST | Sends a test email to the admin's own address and says what went wrong |
| System | `health/` | GET | Docker health check and external monitoring |

If 2FA is mandatory, a user without it gets 403 everywhere except at `account/`, `account/2fa/`, `account/2fa/confirm/` and `auth/logout/`.

Every request that changes data carries the CSRF token. Admin responses contain no encrypted data, wrapped key or KDF field. A request body can be at most 128 KB.

A request that needs the login key sends it in its body, never in the address, because an outer proxy can log addresses. That is why turning 2FA off is a POST and not a DELETE.

## Phases

### Phase 1: Infrastructure

Result: an empty app opens over HTTPS at the server's IP address or domain name.

- [x] Repository skeleton; Python packages pinned with the uv lock file, interface packages with the npm lock file
- [x] Django settings split into `base`, `dev` and `prod`
- [x] A custom `User` model that logs in with email, before the first migration
- [x] React, TypeScript, Vite and Tailwind skeleton; texts in translation files from the start
- [x] Six services with health checks in `docker-compose.yml`; separate `public`, `app` and `data` networks
- [x] Nginx: built interface, `/api/` routing, certificate, CSP and security headers on from the start
- [x] Three HTTPS modes: `own`, `letsencrypt`, `proxy`; certificates in a persistent volume
- [x] Secret values from Docker secrets files; `.env.example` and `scripts/setup.sh` as a single command
- [x] GitHub Actions: ruff, pytest, tsc, ESLint, Vitest, image builds and the stack test

Files: `docker-compose*.yml`, `nginx/`, `backend/config/settings/`, `backend/apps/accounts/models.py`, `frontend/vite.config.ts`, `scripts/`, `.github/workflows/ci.yml`

Exit tests:

- [x] After `docker compose up -d`, all six services are `healthy`.
- [x] PassBox opens only 80 and 443 to the outside (or the ports chosen in `.env` instead of them); 5432 and 6379 are closed.
- [x] The worker sends a test email; `web`, `db` and `redis` cannot reach the internet.
- [x] `/api/v1/health/` returns 200 over HTTPS.
- [x] All of the above also pass on the real server. The test email was not sent there, because email is optional.

### Phase 2: Encryption engine

Result: a `crypto` module with tests, independent of the interface.

- [x] First `docs/crypto.md`: byte-level data format, labels, AAD, test vectors
- [x] Argon2id in a Web Worker; lower and upper KDF limits, NFKC
- [x] Login key and KEK separated with HKDF
- [x] VEK creation; encrypted separately with the KEK and the recovery key
- [x] Item encryption and decryption; vault, item, `version` and `revision` as AAD
- [x] Recovery Key: groups that are easy to read, check characters that catch typos
- [x] Zod schemas for the five item types and the folder
- [x] Argon2id time measured on a desktop and on a real phone; the status page shows it
- [x] An ESLint rule that stops Web Crypto from being called outside the module

Files: under `frontend/src/crypto/`: `kdf.worker.ts`, `kdf.ts`, `keys.ts`, `items.ts`, `recovery.ts`, `schema.ts`, the shared `primitives.ts`, `encoding.ts`, `error.ts` and their tests; `backend/tests/test_crypto_vectors.py`; `docs/crypto.md`

Exit tests:

- [x] The Argon2id result is the same as argon2-cffi's, and the HKDF result is the same as the RFC 5869 examples.
- [x] A wrong password, modified data, data moved to another item and weakened KDF settings are rejected.
- [x] The same Turkish password gives the same key in composed and decomposed form.
- [x] Old items open after the Master Password changes; the Recovery Key opens the vault too.

### Phase 3: Account and session

Result: a user registers with an invite, logs in and unlocks their empty vault.

- [x] The `create_admin_invite` command creates a single-use registration link for the first admin; `createsuperuser` and `changepassword` are disabled
- [x] Invites and registration; registration creates the `Vault`, two `VaultKey` rows and the `RecoveryKit` together. If email is set up, the address is verified with a code
- [x] The admin creates an invite link for someone else in the app; the rest of the invite management comes in Phase 6
- [x] The `prelogin`, `login` and `register` responses are the same whether the email is registered or not
- [x] The invite link and the links in emails carry the full address of PassBox: domain name or IP, and the port if it is not 443
- [x] The session cookie has the `__Host-` prefix and is Secure, HttpOnly and SameSite=Strict; a session is valid for 7 days
- [x] The CSRF token is checked on every endpoint by default, also without a session; DRF alone skips requests without a session, such as login
- [x] django-axes: a 15-minute lockout after 5 failures per email and IP; rate limits for the login endpoints in Nginx too
- [x] The real client IP comes from Nginx; in `proxy` mode only the last address, added by the outer proxy, is trusted
- [x] 19 MiB of Argon2 memory on the server; the Django default uses 100 MiB for every login
- [x] Master Password: at least 12 characters and the highest zxcvbn score (4), with a Turkish dictionary as well. With 3, `Ankara2024!!` would be accepted. The server does not see the password, so only the browser can check this
- [x] Registration, login and lock screens; the vault locks after 15 minutes without activity
- [x] Expired sessions and pending registrations are deleted every day

Files: `backend/apps/accounts/`, `backend/apps/security/`, `backend/apps/vault/`, `backend/config/api.py`, `backend/tests/test_isolation.py`, `nginx/snippets/app.conf`, `frontend/src/api/`, `frontend/src/features/auth/`, `frontend/e2e/auth.spec.ts`

Exit tests:

- [x] Playwright records all network requests; none of them contains the Master Password, the KEK or the unencrypted VEK.
- [x] A login request without a CSRF token returns 403.
- [x] After five failed attempts, the correct password is also rejected for 15 minutes.
- [x] A used or expired invite link does not work.
- [x] A registration attempt with a registered email cannot be told apart from one with a new email.
- [x] Registration by invite and login work on an installation where email is not set up.

### Phase 4: Vault

Result: the user adds, finds, edits and copies items of five types.

- [x] The `VaultItem` model and its API; every query is filtered by the owner of the vault, and the list comes 200 items at a time
- [x] The item ID is created in the browser; 409 if the `revision` does not match. The answer carries the current item; the form keeps what the user typed, names the fields that the other version changed, and lets them choose which version stays
- [x] Limits: 64 KB per item, 5,000 items per user
- [x] Form, list and detail screens for the five types; folders and favorites. The list draws 100 rows at a time and the next ones when the user scrolls to them
- [x] Search runs in the browser, over the items decrypted after unlocking. It ignores case and accents, so `isik` finds `Işık`, and it looks at every field except passwords, keys and passphrases
- [x] Password generator for the passwords of logins, SSH and databases: length, character types, uniform randomness; each chosen character type appears at least once
- [x] A copied secret is cleared from the clipboard after 30 seconds

Files: `backend/apps/vault/`, `backend/tests/test_isolation.py`, `frontend/src/api/vault.ts`, `frontend/src/crypto/generator.ts`, `frontend/src/components/clipboard.ts`, `frontend/src/features/vault/`, `frontend/e2e/vault.spec.ts`

Exit tests:

- [x] Ahmet gets 404 for Mehmet's vault on every endpoint with every method. If a new endpoint is missing from this test, CI fails.
- [x] No item name, username or password appears as plain text in a database dump.
- [x] Changing the same item in two tabs loses no data; the second tab shows a warning.
- [x] Unlocking and searching run smoothly with 2,000 items.

### Phase 5: Account security

Result: the user turns on 2FA, changes their password, recovers their account and manages their sessions.

- [x] TOTP 2FA: QR code, confirmation of the first code, 10 backup codes. Turning it on and off needs the Master Password
- [x] The TOTP secret is encrypted with the key in `secrets/totp_key`, which `setup.sh` creates and only `web` sees; a used code is not accepted a second time
- [x] After 5 failures in the TOTP step, login starts over; these failures count toward the login lockout too
- [x] The Master Password changes in a single transaction; other sessions are closed
- [x] Recovery with the Recovery Key, then a new Recovery Key; with an additional code if email is set up. The Recovery Key can also be renewed from the account, with the Master Password
- [x] Session list, closing sessions one by one and all at once
- [x] Security history: logins, new devices, password change, Recovery Key renewal, recovery, 2FA turned on and off, closed sessions. If email is set up, the user is also notified of a new device, a password change, a recovery and 2FA being turned off
- [x] The report on weak and reused passwords is computed only in the browser: the passwords of logins, SSH and databases and the passphrases of SSH keys; a zxcvbn score under 3 is weak

Files: `backend/apps/security/`, `backend/apps/audit/`, `backend/apps/accounts/`, `backend/tests/test_isolation.py`, `frontend/src/api/`, `frontend/src/features/security/`, `frontend/src/features/auth/`, `frontend/e2e/security.spec.ts`, `frontend/e2e/recovery.spec.ts`, `frontend/e2e/totp.ts`, `scripts/setup.sh`, `scripts/smoke_test.py`, `docker-compose.yml`

Exit tests:

- [x] With 2FA on, the encrypted VEK is not given out before the code is verified.
- [x] If a password change is cut off halfway, the old password keeps working.
- [x] After the password changes, requests from other devices are rejected.
- [x] After recovery, the old password and the old Recovery Key do not work; recovery does not bypass 2FA, whether email is set up or not.

### Phase 6: Admin panel

Result: the admin manages the users and the server, and cannot reach the vault content.

- [x] User list with a search in the browser: status, last login, 2FA, number of items; disabling and deleting accounts, giving and taking away admin rights
- [x] Listing and cancelling invites; the link is shown once when it is created, and is also sent if email is set up
- [x] Registration mode: invite only (default), public, closed. Public registration can be selected only if email is set up. The login page says how to get an account
- [x] An option that makes 2FA mandatory for all users. The server enforces it, and the interface asks for the setup before the vault opens
- [x] Resetting the 2FA of a user who lost the 2FA device and the backup codes
- [x] System status: PostgreSQL, Redis, worker, disk, last backup. Until Phase 7 it shows "no backup"
- [x] A test email button that says what went wrong; the SMTP settings are not moved to the panel, they stay in `.env` and the `secrets/` files
- [x] Admin actions are written to the security history too

Files: `backend/apps/instance/`, `backend/apps/accounts/`, `backend/apps/security/permissions.py`, `backend/apps/audit/`, `backend/tests/test_isolation.py`, `frontend/src/api/admin.ts`, `frontend/src/components/`, `frontend/src/features/admin/`, `frontend/src/features/auth/`, `frontend/src/features/security/`, `frontend/e2e/admin.spec.ts`

Exit tests:

- [x] A normal user gets 403 on every admin endpoint.
- [x] Admin responses contain no encrypted data, wrapped key or KDF field.
- [x] The last admin cannot remove their own admin rights and cannot delete their account.
- [x] If 2FA is mandatory, no session of a user without 2FA gets the encrypted VEK, not even one that was already open.
- [x] In closed mode nobody can register, except with an invite from `create_admin_invite`, and in public mode the answer does not tell whether an address is registered.

### Phase 7: Release

Result: someone else can install PassBox just by following the README.

- [x] Containers run as a non-root user, with a read-only file system and without extra privileges. Only `certificate` starts as root
- [x] Trusted Types in the CSP: the browser refuses every text that would become HTML or code. The only policy lets the addresses of PassBox's own workers through
- [x] Daily `pg_dump`, encryption with `age`, a copy at Backblaze B2 or Cloudflare R2; 7 daily and 4 weekly backups. The panel shows the last one, and what went wrong if one failed
- [x] The private key that opens the backup is not kept on the server; the documents say that the `secrets/` files must be stored separately
- [x] `backup.sh`, which sets the backups up and makes one at any time; `restore.sh` and the update steps
- [x] pip-audit, npm audit, Trivy and OWASP ZAP in CI, also once a week without a change
- [x] Tagged releases: images for amd64 and arm64, signed with cosign and published only after every test has passed for that version
- [x] README, installation, security and architecture documents with screenshots. The README has only what somebody needs to install PassBox and to use it
- [x] The `/api/v1/health/` address in PulseWatch, to monitor our own installation

Files: `docker-compose.yml`, `nginx/`, `backend/apps/instance/`, `frontend/src/trustedTypes.ts`, `frontend/src/features/admin/`, `frontend/e2e/backup.spec.ts`, `scripts/backup.sh`, `scripts/restore.sh`, `scripts/smoke_test.py`, `SECURITY.md`, `docs/`, `.github/workflows/`

Exit tests:

- [x] The backup is restored to an empty server, and a user opens their vault with their old password.
- [x] No data is lost when the containers are restarted.
- [x] An OWASP ZAP scan has no high-severity findings.
- [x] Someone who does not know the project completes the installation with the README.

## Before storing other people's passwords

The "experimental" warning stays at the top of the README until both conditions are met:

1. All exit tests of the seven phases pass in the same version.
2. A security expert who has not worked on the project reviews the `crypto` module and the login flow.

## Not in the first release

Team vaults and sharing, browser extension, mobile app, CLI, Bitwarden import and export, renewing the vault key.

## Commands

Development (Django runs on 8010; 8000 is often used by other projects):

```bash
docker compose -f docker-compose.dev.yml up -d --wait
cd backend && uv sync && uv run python manage.py migrate && uv run python manage.py runserver 8010
cd frontend && npm ci && npm run dev
cd frontend && npx playwright install chromium && npm run e2e -- --project=chromium
```

The last line runs the browser tests (`frontend/e2e`) against the development servers. They start the servers themselves if needed.

Checks, all of them must pass before a commit:

```bash
cd backend && uv run ruff check . ../scripts && uv run ruff format --check . ../scripts && uv run python manage.py makemigrations --check --dry-run && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run build
python scripts/smoke_test.py
```

`smoke_test.py` installs PassBox temporarily with real containers, tries every HTTPS mode, runs the browser tests with and without email, restores a backup to an empty server, and removes everything it installed. `--part` runs only one of its parts. The part `scan` attacks PassBox with OWASP ZAP; it runs only if it is asked for, and always in GitHub Actions.

### Releases

The version is in `docker-compose.yml`, `backend/pyproject.toml` and `frontend/package.json`. A change to the code after a release gets a new version in the same pull request. As long as a version is not published, `docker compose up` does not find its images and builds them from the source.

The project owner publishes a version by pushing its tag, for example `v0.1.0`, on `main`. `release.yml` then runs all tests once more, builds the images for amd64 and arm64, pushes them to the GitHub registry, signs them and creates the release.

Versions stay below 1.0.0 until a security expert has reviewed PassBox (see "Before storing other people's passwords").

## Code rules

- Everything in the repository is in English: identifiers, comments, documents, script output, test names, branch names, commit messages and pull requests. Turkish appears only in text for Turkish-speaking users, such as `frontend/src/i18n/tr.json`, and in test data. Commits and pull requests from before this rule (2026-12-20) stay in Turkish.
- Every interface text that the user sees is in `frontend/src/i18n/tr.json` and `en.json`. The API returns error codes, not text; the interface picks the text.
- Line endings are LF; shell scripts run in containers.
- A comment says why the code is the way it is, not what it does.
- Security behavior is written together with its test: first the case that must be rejected, then the case that must work.

## Way of working

- Each phase proceeds in its own branch with small commits.
- Nothing is pushed to GitHub, released or installed on the server unless the project owner explicitly says so.
- At the end of a phase, the real output of the exit tests is shown. A test that could not be run is stated openly, and the phase does not count as complete.

## Added to the original plan

The following were not in the first text of the plan; they were worked into the sections above after the project owner approved them.

- NFKC for the Master Password, the CSP being on since Phase 1, AAD for the VEK copies and `revision` in the AAD
- The invite token travelling in the `#` part of the address, the limit on TOTP attempts, not revealing the email at registration either
- Trusting only the last proxy address in `proxy` mode, the paginated item list, showing "no backup" until backups are written
- The admin being able to reset 2FA, AGPL-3.0, the interface in Turkish and English, installation with an IP and without a domain name
- Email being optional: sending email without a domain name is a struggle on most installations, while encryption and login do not depend on email
- The `own` HTTPS mode: on a server without a domain name and with port 80 taken, a Let's Encrypt certificate cannot be obtained without touching the site that uses that port
- English as the language of the repository
- With email, the account being created only after the code: an unverified account would have shown through `prelogin` and login whether an address is registered
- Item IDs that are unique only within their vault, so an ID that another vault uses is neither refused nor revealed; the current item in the 409 answer; a search that ignores accents
- The QR code drawn in the browser with uqr; the TOTP key in its own `secrets/totp_key` file; the Master Password asked for again to turn 2FA on or off and to renew the Recovery Key; a new device being a browser and operating system family that the account has not used before
- The browser keeping the KEK only while the server waits for the 2FA code; `web` refusing to start without `secrets/totp_key`; the other tabs locking after a password change; the limits of the emailed recovery code; the recovery copy of the VEK given out only after every check; a zxcvbn score under 3 counting as weak in the password report
- The last active admin protected from every admin, not only from themselves; the token of an invite derived from its ID, so that the worker can send the link; closed mode also stopping open invites, except those of `create_admin_invite`; the limits of public registration; mandatory 2FA enforced by the server, also in open sessions but not during a recovery, and only by an admin who uses 2FA themselves; admins not resetting their own 2FA; both histories showing what an admin did; used registrations and recovery codes that count toward the limits of their address until they would have expired; the answer of the mail server shown to the admin after a failed test email
- Backblaze B2 and Cloudflare R2 for the copies of the backups, chosen by the admin; the backup of the day made up for within the hour if the server was off; sessions left out of the backups; the old versions that B2 keeps deleted as well; a lock of the bucket, which the documents recommend, against somebody who breaks into the server; the reason of a failed backup shown in the panel; `certificate`, which keeps the key of the CA away from `nginx`; images for amd64 and arm64; versions below 1.0.0 until the review by a security expert
