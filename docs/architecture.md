# Architecture

A tour for people who want to read or change the code. The decisions behind it, the data model and the list of all endpoints are in [AGENTS.md](../AGENTS.md); the format of the encrypted data is in [crypto.md](crypto.md).

## Services

PassBox runs as six containers. A seventh one, `certificate`, creates the certificate of the `own` mode and ends before `nginx` starts.

```mermaid
flowchart LR
    browser["Browser<br>interface and encryption"] -- HTTPS --> nginx
    subgraph app [network app, no internet]
        nginx -- /api/ --> web["web<br>Django"]
    end
    subgraph data [network data, no internet]
        web --> db[(PostgreSQL)]
        web --> redis[(Redis)]
        beat --> redis
        worker --> redis
        worker --> db
    end
    worker --> outside["mail server,<br>Backblaze B2 or Cloudflare R2"]
```

| Service | What it does | What it can reach |
| --- | --- | --- |
| `nginx` | Serves the interface, passes `/api/` on to `web`, limits login attempts, sets the security headers, renews Let's Encrypt certificates | The internet, `web` |
| `web` | The API: accounts, sessions, permissions, encrypted items. It also updates the database when it starts | `db`, `redis` |
| `worker` | Everything that takes time or needs the internet: email, backups, cleaning up | The internet, `db`, `redis` |
| `beat` | Tells `worker` when it is time for the cleanup and the backup | `redis` |
| `db` | PostgreSQL. All data is here | Nothing |
| `redis` | The queue of `worker`, and counters such as failed logins. It writes nothing to the disk | Nothing |

Only `nginx` has open ports. No service runs as root or can change its own files; what they write goes to one of three volumes: `postgres`, `certificates` and `backups`. Each secret from `secrets/` is visible only in the services that need it. For example, only `web` sees the key of the 2FA secrets, and only `worker` sees the SMTP password.

## A request

1. `nginx` refuses requests that are too large or for another address, and passes on the real IP address of the client.
2. Django checks the session cookie and the CSRF token. Both are needed by default, an endpoint has to ask for an exception.
3. The view checks what was sent with a serializer. Queries start from the logged-in user, for example with the vaults that belong to them, so the ID of somebody else leads to a 404 like one that does not exist.
4. The answer is JSON. Errors are codes such as `{"code": "invite_invalid"}`; the interface has the texts for them in both languages.

## Unlocking a vault

1. The interface asks for the salt and the settings of Argon2id, and derives the keys in a Web Worker of its own.
2. It logs in with the login key. Only after that, and after the 2FA code, does the server give out the encrypted vault key.
3. The interface opens the vault key, loads the encrypted items 200 at a time and decrypts them in the memory of the page. The search runs there as well.
4. Reloading the page, 15 minutes without activity or locking in another tab forgets all of it.

## Where to find what

| Folder | Content |
| --- | --- |
| `backend/config/` | Settings for development and for production, the addresses, Celery, what all endpoints share |
| `backend/apps/accounts/` | Users, invites, registration, login |
| `backend/apps/security/` | Sessions, 2FA, password change, recovery, lockout |
| `backend/apps/vault/` | Vaults and encrypted items |
| `backend/apps/audit/` | The security history and its emails |
| `backend/apps/instance/` | The admin panel, the system status, backups and restores |
| `frontend/src/crypto/` | All of the encryption. No other code may call Web Crypto, and ESLint checks that |
| `frontend/src/api/` | The requests to the API |
| `frontend/src/features/` | The screens |
| `frontend/src/components/` | Parts that several screens use |
| `frontend/src/i18n/` | All texts, in English and in Turkish |
| `frontend/e2e/` | Tests in real browsers |
| `nginx/` | One template for each way to get a certificate, and what they share |
| `scripts/` | Installation, backups, restore, and the test of the whole stack |

## Tests

| What | Where | Command |
| --- | --- | --- |
| API, permissions, backups | `backend/tests/` | `uv run pytest` |
| Encryption and screens | `frontend/src/**/*.test.ts(x)` | `npm test` |
| Flows in a browser | `frontend/e2e/` | `npm run e2e` |
| The whole installation | `scripts/smoke_test.py` | `python scripts/smoke_test.py` |

The last one installs PassBox with real containers under another name, tests it and removes it again. It has four parts, `--part` picks one:

- `infrastructure`: the services, their isolation, and every way to get a certificate. Pebble takes the place of Let's Encrypt.
- `interface`: the browser tests, with and without email.
- `backups`: daily backups to stand-ins for B2 and R2, and a restore to an empty server.
- `scan`: OWASP ZAP attacks every endpoint. It only runs if it is asked for.

How to set up the development environment is in [AGENTS.md](../AGENTS.md#commands).

## Releases

A version is published by pushing its tag, for example `v0.1.0`. GitHub Actions then runs all tests again, builds the images for amd64 and arm64, signs them and creates the release. `docker-compose.yml` names the images of the version that it belongs to. If they are not published yet, Docker builds them from the source.
