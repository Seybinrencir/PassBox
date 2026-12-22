# PassBox

A multi-user password manager that you run on your own server. Items are encrypted in your browser, and the server stores only encrypted data.

> **Experimental.** PassBox is still in development and has not been reviewed by a security expert. Do not store your real passwords in it.

## Status

So far you can install PassBox, register with an invite, log in and unlock your vault, and keep logins, API keys, SSH access, databases and secure notes in it, in folders and with favorites. You can also turn on two-step verification, change your Master Password, recover your account with the Recovery Key, close your sessions on other devices, read your security history and find weak and reused passwords. As an admin, you manage the accounts and the invites, choose who can register and whether everyone has to use two-step verification, and see whether the server is all right. Automatic backups come in the next phase. The whole plan is in [AGENTS.md](AGENTS.md), the format of the encrypted data in [docs/crypto.md](docs/crypto.md).

## Installation

You need Docker Engine 25 or newer with the Compose plugin. You do not need a domain name. The six services use about 450 MB of memory together.

```bash
git clone https://github.com/Seybinrencir/PassBox.git
cd PassBox
sh scripts/setup.sh 203.0.113.10      # the IP address or domain name of your server
docker compose up -d --build
```

If port 443 is taken, add another port at the end, for example `sh scripts/setup.sh 203.0.113.10 8443`. Open that port in the firewall of the server too.

When `docker compose ps` shows all six services as `healthy`, open PassBox with `https://`. If the port is not 443, add it as well: `https://203.0.113.10:8443`.

### The first account

Create a registration link for yourself, the admin:

```bash
docker compose exec web python manage.py create_admin_invite you@example.com
```

Open the link in your browser and choose a Master Password. PassBox then shows your Recovery Key once. Keep it in a safe place outside PassBox: if you lose both the Master Password and the Recovery Key, nobody can open your vault again.

You invite everyone else in the app, under "Admin" and "Manage invites". A link works once and is valid for 72 hours. If email is set up, PassBox also sends it to the address.

### Admin

"Admin" at the top of the vault leads to:

- **Users:** disable or delete an account, make someone else an admin, or turn off the two-step verification of a user who has lost their phone and their backup codes. You see addresses and the number of items, never what is in a vault.
- **Invites:** create links, and cancel the ones that nobody has used yet.
- **Settings:** choose who can register. At first, only people with an invite can. You can open registration to everyone, which needs email, or close it. Open it only if you trust the people who can reach the server: every account can store about 300 MB. You can also make two-step verification mandatory for everyone.
- **System status:** see whether the services answer and how full the disk is, and send yourself a test email.

There is always at least one admin. If you cannot log in with the admin account any more, run `create_admin_invite` again with another address. It works in every mode, and the new admin can turn off the two-step verification of the old one.

### Browser warning

When installed with an IP address, PassBox creates its own certificate. Your browser does not know it and shows a warning. Instead of skipping the warning every time, add PassBox's certificate authority (CA) to your device once, because someone who is used to skipping the warning cannot notice an attacker in between.

1. Get the CA file on the server:
   ```bash
   docker compose exec -T nginx sh -c 'cat "/var/lib/passbox/own/$PASSBOX_HOST/ca.crt"' > passbox-ca.crt
   ```
2. Copy the file to your device over SSH, for example `scp user@203.0.113.10:PassBox/passbox-ca.crt .`
3. Add it to your device:
   - **Windows:** open the file, "Install Certificate", "Trusted Root Certification Authorities".
   - **macOS:** add it to Keychain Access and choose "Always Trust".
   - **Android:** search for "CA certificate" in Settings and install the file.
   - **iOS:** open the file, install the profile, then turn it on in Settings > General > About > Certificate Trust Settings.
   - **Firefox:** Settings > Privacy & Security > View Certificates > Authorities > Import.

This CA is valid only for the address of PassBox. It was tested on Windows, in Chromium and in Firefox: all three reject a certificate that the same CA signed for another site. It has not been tested on phones yet.

### Let's Encrypt

If your address is reachable from the internet and requests to port 80 reach PassBox, you can get a certificate without a warning. When you install with a domain name, `setup.sh` selects this by itself. It also works with an IP address: set `PASSBOX_TLS=letsencrypt` in `.env` and run `docker compose up -d`.

### Behind another proxy

If an Nginx or Caddy on the same server provides HTTPS, enable the `COMPOSE_FILE` line in `.env`. PassBox then listens only on `127.0.0.1:8080`. An example for Nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

### Email

Email is optional, PassBox works without it too. With email, a new user has to enter a code that PassBox sends to their address. If you want to use it, fill in the `EMAIL_` lines in `.env` and write the SMTP password to the file `secrets/email_password`. Then:

```bash
docker compose up -d --force-recreate web worker
docker compose exec web python manage.py send_test_email you@example.com
```

The command tells you that the email was sent, or why it could not be sent. "System status" in the admin panel does the same.

### Updating

```bash
git pull
sh scripts/setup.sh
docker compose up -d --build
```

`setup.sh` changes no file that exists; it only adds the ones that a new version needs, such as `secrets/totp_key`.

### Backups

PassBox does not make backups by itself yet. Until it does, save the database yourself, also before every update:

```bash
docker compose exec -T db pg_dump -U passbox passbox > passbox.sql
```

The items in this file are encrypted, but the addresses of the users are not. Back up the `.env` file and the `secrets/` folder as well, separately from it. If `secrets/postgres_password` is lost, PassBox cannot connect to the database. If `secrets/totp_key` is lost, the codes of authenticator apps stop working, and users with two-step verification need one of their backup codes to log in.

## The limit of the security model

The person who runs the server cannot read your passwords from the database, but can change the interface code and steal passwords that are typed from then on. Use PassBox only on the server of someone you trust. The other limits are in [AGENTS.md](AGENTS.md#limits-of-the-model).

## Development

The commands and rules are in [AGENTS.md](AGENTS.md#commands).

## License

[AGPL-3.0](LICENSE)
