# PassBox

A password manager for you and the people you trust, on your own server. Logins, API keys, SSH access, databases and notes are encrypted in the browser; the server stores only encrypted data.

> **Experimental.** No security expert has reviewed PassBox yet. Do not store your real passwords in it.

<p>
  <img src="docs/images/vault.png" width="49%" alt="A vault with items of every type">
  <img src="docs/images/item.png" width="49%" alt="An item with SSH access to a server">
</p>

## Installation

You need a Linux server with Docker Engine 25 or newer and the Compose plugin. You do not need a domain name.

```bash
git clone https://github.com/Seybinrencir/PassBox.git
cd PassBox
sh scripts/setup.sh 203.0.113.10      # the IP address or domain name of your server
docker compose up -d
```

If port 443 is taken, add another one at the end: `sh scripts/setup.sh 203.0.113.10 8443`

Then create a link for the first account, which is the one of the admin:

```bash
docker compose exec web python manage.py create_admin_invite you@example.com
```

Open the link and choose a Master Password. With an IP address, your browser shows a warning first, because it does not know the certificate that PassBox has created. [This is how you get rid of it.](docs/installation.md#passboxs-own-certificate)

At the end, PassBox shows you a Recovery Key. Keep it outside of PassBox: **if you lose both the Master Password and the Recovery Key, nobody can open your vault again.**

You invite everyone else in the app, under **Admin**.

## Backups

```bash
sh scripts/backup.sh setup
```

From then on, PassBox makes an encrypted backup every day. It stays on your server, and if you want, a copy goes to [Backblaze B2](docs/installation.md#backblaze-b2) or [Cloudflare R2](docs/installation.md#cloudflare-r2). Without a copy, the backups are lost together with the server.

`setup` shows you the private key of the backups once. Keep it outside of the server: without it, nobody can open them. Store the file `.env` and the folder `secrets/` somewhere else as well, because they are not in the backup. [How to restore one](docs/installation.md#restoring-a-backup)

## Updating

```bash
sh scripts/backup.sh
git pull
sh scripts/setup.sh
docker compose up -d
```

## What you should know

Whoever runs the server cannot read your items, but can change the interface so that it steals what you type from then on. Use PassBox only on the server of someone you trust.

- [Installation and operation](docs/installation.md): certificates, email, backups, monitoring, administration
- [Security model](docs/security.md): how PassBox protects your data, and where the protection ends
- [Architecture](docs/architecture.md) and [development](AGENTS.md#commands)
- [Reporting a vulnerability](SECURITY.md)

## License

[AGPL-3.0](LICENSE)
