# Security model

What PassBox protects, how, and where the protection ends. The exact format of the encrypted data is in [crypto.md](crypto.md), the rules that every change has to follow are in [AGENTS.md](../AGENTS.md#fixed-security-rules).

> PassBox has not been reviewed by a security expert yet. Until then it is experimental, and you should not keep your real passwords in it.

## The idea

Items are encrypted in the browser before they are sent. The server stores them and gives them back, but it never gets the key.

```
Master Password ──► Argon2id ──► master key ──┬──► login key ──► server: "this is the right user"
                                              └──► KEK ──► opens the vault key ──► opens the items
                    (all of this happens in the browser)
```

Two separate keys are derived from the Master Password. The server gets only the login key. It cannot be turned back into the password, and it opens no vault.

## Who can see what

| | Items, their names and folders | Addresses, number and size of items, times, IP addresses |
| --- | --- | --- |
| The user, after unlocking | Yes | Yes, their own |
| An admin, in the app | No | Addresses, times and the number of items |
| Somebody with a copy of the database or a backup and its key | No | Yes |
| Somebody who controls the running server | Only by changing the interface, see [below](#where-the-protection-ends) | Yes |
| Somebody in the network | No | No, only that PassBox is used |

## How it works

**Keys.** The master key comes from Argon2id with 64 MiB of memory and 3 passes. Somebody with a copy of the database can try out passwords, but every attempt costs them this work as well. That is why PassBox accepts only strong Master Passwords. Every vault has a random key of its own (VEK). It is stored twice, encrypted with the KEK from the Master Password and with a key from the Recovery Key. That is why a new Master Password does not mean that all items have to be encrypted again.

**Items.** Each item is encrypted as a whole with AES-256-GCM and a new random nonce, together with its place: the vault, its ID and its revision. If the server exchanges two items or changes a single byte, the browser refuses to open them. Before that, an item is filled up to a multiple of 256 bytes, so its size says little about its content.

**Login.** The server stores only an Argon2id hash of the login key. After 5 wrong attempts from the same IP address, it cannot log in to the account for 15 minutes. No answer and no waiting time reveals whether an email address has an account.

**Two-step verification.** With 2FA, the server gives out the encrypted vault key only after a code of the authenticator app or a backup code. The secret behind the codes is encrypted with a key that only one service can read.

**Sessions.** A session is a cookie that JavaScript cannot read, and it ends after 7 days. Users see all of their sessions and can end each of them. The vault locks itself after 15 minutes without activity and whenever the page is reloaded; the keys are only in the memory of the page.

<img src="images/security.png" width="480" alt="The page Security: Master Password, two-step verification, Recovery Key, password report, sessions and security history.">

**Recovery.** The Recovery Key replaces a forgotten Master Password. With email, a code sent to the address is needed as well, and with 2FA its code too. Afterwards there are a new password and a new Recovery Key, and all old sessions are closed.

**The interface.** Everything comes from your own server: no CDN, no analytics, no external fonts. A strict Content Security Policy with Trusted Types keeps the browser from running any script that is not part of PassBox.

**The server.** The six services run without root, with a read-only file system and without privileges. The database cannot be reached from the internet and cannot reach it either.

**Backups.** They are encrypted before they reach the disk. The server has only the public key, so whoever takes over the server or the storage cannot open old backups.

## Where the protection ends

No password manager protects against everything. These are the limits of this one:

- **Whoever controls the server controls the interface.** They can change it so that it sends them what you type from then on. This is true for every web app. Use PassBox only on a server of someone you trust, and [check the images](installation.md#where-the-images-come-from). If a proxy provides HTTPS, the same is true for whoever runs the proxy.
- **An infected device sees everything** that you see on it.
- **Nobody can reset a Master Password.** If the Recovery Key is lost too, the vault can never be opened again.
- **An old password together with an old copy of the database stays dangerous.** A new Master Password does not change the vault key. If someone may have had both, move the passwords in the vault to new ones.
- **The server can hide changes.** It can delete an item or bring back an old state of it, and the browser does not notice.
- **Without email and 2FA, the Recovery Key alone is enough** to take over an account, and the user is not told. Keep it like the Master Password itself.
- **The clipboard belongs to the system.** PassBox clears a copied password after 30 seconds if it is still open, but clipboard histories can keep it.

The complete list is in [AGENTS.md](../AGENTS.md#limits-of-the-model).

## How this is tested

Every change has to pass all of these in GitHub Actions:

- **The encryption** has to give the same results as an independent implementation in Python, and to refuse wrong passwords, changed data and weakened settings.
- **Every endpoint** is tried with every method by strangers, by other users and by users without the necessary rights. A new endpoint that is missing in this test makes it fail.
- **A real installation** is opened with Chromium, Firefox and WebKit. The tests read every request that the browser sends and look for the Master Password and the keys in them.
- **OWASP ZAP** attacks that installation, also with open sessions. Nothing of high risk may turn up.
- **pip-audit, npm audit and Trivy** look for known vulnerabilities in the packages and images, also every Monday without a change.

To report a vulnerability, see [SECURITY.md](../SECURITY.md).
