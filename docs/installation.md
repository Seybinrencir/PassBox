# Installation and operation

The [README](../README.md) shows the shortest way to a running PassBox. This document explains the rest: certificates, email, backups, updates, and what to do when something is lost.

- [Before you start](#before-you-start)
- [Installation](#installation)
- [The first account](#the-first-account)
- [HTTPS](#https)
- [Email](#email)
- [Backups](#backups)
- [Updating](#updating)
- [Monitoring](#monitoring)
- [Administration](#administration)
- [Where the images come from](#where-the-images-come-from)
- [When something does not work](#when-something-does-not-work)
- [Removing PassBox](#removing-passbox)

## Before you start

You need:

- a Linux server with an amd64 or arm64 processor,
- Docker Engine 25 or newer with the Compose plugin,
- about 500 MB of free memory.

You do not need a domain name. The IP address of the server is enough, also in a home network.

## Installation

```bash
git clone https://github.com/Seybinrencir/PassBox.git
cd PassBox
sh scripts/setup.sh 203.0.113.10      # the IP address or domain name of your server
docker compose up -d
```

`setup.sh` creates two things and never changes them again:

- the file `.env` with the settings. Every line in it is explained.
- the folder `secrets/` with the passwords and keys of this installation.

If port 443 is taken, add another port at the end: `sh scripts/setup.sh 203.0.113.10 8443`. Open that port in the firewall of the server too. PassBox is then at `https://203.0.113.10:8443`.

The first start takes a few minutes. If Docker answers `denied` for the images, this version is not published yet, and Docker builds it from the source.

`docker compose ps` shows when all six services are `healthy`. After a change in `.env`, run `docker compose up -d` again.

## The first account

```bash
docker compose exec web python manage.py create_admin_invite you@example.com
```

Open the link that this prints and choose a Master Password. PassBox then shows your Recovery Key, once. Keep it outside of PassBox, for example on paper: **if you lose both the Master Password and the Recovery Key, nobody can open your vault again.** Not even the admin of the server can.

Everyone else gets an invite from you, in the app under **Admin > Manage invites**. A link works once and is valid for 72 hours.

## HTTPS

PassBox works only over HTTPS, because browsers allow encryption only on secure connections. `PASSBOX_TLS` in `.env` decides where the certificate comes from. `setup.sh` chooses `letsencrypt` for a domain name and `own` for everything else.

### PassBox's own certificate

`PASSBOX_TLS=own` works with every address and every port, but browsers do not know the certificate and show a warning. Add the certificate authority (CA) of your PassBox to your devices once. Do not get used to skipping the warning: someone who does cannot notice an attacker in between.

1. Get the file on the server:

   ```bash
   docker compose exec -T nginx sh -c 'cat "/var/lib/passbox/own/$PASSBOX_HOST/ca.crt"' > passbox-ca.crt
   ```

2. Copy it to your device over SSH, for example `scp user@203.0.113.10:PassBox/passbox-ca.crt .` Do not send it over a way that others could change it on.
3. Add it to the device:
   - **Windows:** open the file, "Install Certificate", "Trusted Root Certification Authorities".
   - **macOS:** add it to Keychain Access and choose "Always Trust".
   - **Android:** search for "CA certificate" in Settings and install the file.
   - **iOS:** open the file, install the profile, then turn it on in Settings > General > About > Certificate Trust Settings.
   - **Firefox:** Settings > Privacy & Security > View Certificates > Authorities > Import.

This CA is valid only for the address of your PassBox. Windows, Chromium and Firefox reject a certificate that it signs for another site; this was tested. It has not been tested on phones yet.

### Let's Encrypt

`PASSBOX_TLS=letsencrypt` gets a certificate without a warning, for a domain name and also for a public IP address. The address must be reachable from the internet, and requests to port 80 must reach PassBox. PassBox renews the certificate by itself.

### Behind another proxy

If an Nginx or Caddy on the same server already provides HTTPS, enable the `COMPOSE_FILE` line in `.env`. PassBox then listens only on `127.0.0.1:8080`. An example for Nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Whoever runs that proxy could change the interface of PassBox and see what people type. Use only a proxy of your own.

## Email

Email is optional. Without it, you pass on the invite links yourself, and alerts appear only in the app. With email, PassBox

- asks new users for a code that it sends to their address,
- asks for such a code during a recovery as well,
- sends the invite links,
- tells users about a login from a new device, a password change, a recovery and two-step verification being turned off,
- can open registration to everyone.

Fill in the `EMAIL_` lines in `.env` and write the SMTP password to the file `secrets/email_password`. Then:

```bash
docker compose up -d --force-recreate web worker
docker compose exec web python manage.py send_test_email you@example.com
```

The command says why, if the email could not be sent. **Admin > System status** does the same.

## Backups

```bash
sh scripts/backup.sh setup
```

From then on, PassBox saves its database once a day. The backup is encrypted before it is written to the disk, and the server cannot open it: only the **private key** can, which `setup` shows you once. Keep it outside of the server and outside of this PassBox, for example on paper next to your Recovery Key.

The backups stay on the server. If you choose Backblaze B2 or Cloudflare R2 during the setup, a copy of each goes there too. Do that: without a copy, the backups are lost together with the server.

PassBox keeps the newest backup of each of the last 7 days and of each of the last 4 weeks, in both places. **Admin > System status** shows when the last backup was made, and what went wrong if one failed:

<img src="images/system.png" width="480" alt="The system status: all services are running, and the last backup is on this server and at Backblaze B2.">

To make a backup right now, for example before an update: `sh scripts/backup.sh`

### Backblaze B2

1. **Buckets > Create a Bucket**, with the privacy "Private". Use it only for backups.
2. **Application Keys > Add a New Application Key**, with access to this bucket only and the type "Read and Write". The master application key does not work.
3. `setup` asks for the value in the field "Endpoint" of the bucket, for example `s3.eu-central-003.backblazeb2.com`, the name of the bucket, the `keyID` and the `applicationKey`.

### Cloudflare R2

1. **R2 object storage > Create bucket**, with the location "Automatic" and the storage class "Standard". Use it only for backups. In its settings, leave the public access off, and do not add a lifecycle rule that deletes files: PassBox deletes the old backups itself.
2. **R2 object storage > Overview > API Tokens > Manage > Create Account API token**, with the permission "Object Read & Write" for this bucket only and the TTL "Forever". When a token expires, the copies stop.
3. `setup` asks for the endpoint `<account ID>.r2.cloudflarestorage.com`, the name of the bucket, the "Access Key ID" and the "Secret Access Key". For a bucket with the jurisdiction "European Union", the endpoint is `<account ID>.eu.r2.cloudflarestorage.com`.

### What is not in a backup

The file `.env` and the folder `secrets/` are not in it, because one stolen file would then be enough for everything. **Store both somewhere else as well**, once after the installation and again when you change them. Without `secrets/totp_key`, users with two-step verification need one of their backup codes to log in after a restore.

Open sessions are not in it either. After a restore, everyone has to log in again.

### Restoring a backup

```bash
sh scripts/restore.sh            # shows the backups on the server and in the storage
sh scripts/restore.sh <name>     # restores one of them
```

It asks for the private key and replaces everything that is in PassBox now. If the key is wrong or the file is damaged, nothing changes. Instead of a name, you can also give it a file that you downloaded yourself.

If the server is lost:

1. Get PassBox on the new server with `git clone`, the same version or a newer one.
2. Put the saved `.env` and `secrets/` into the folder. If the address has changed, write the new one to `PASSBOX_HOST`; PassBox then leaves the backups of the old address in the bucket, and you delete them yourself some day.
3. `docker compose up -d`
4. `sh scripts/restore.sh`, then again with the name of the newest backup.

Try this once before you need it, on another computer. In the `.env` there, write the address of that computer to `PASSBOX_HOST` and `own` to `PASSBOX_TLS`. PassBox deletes only the backups of its own address, so the trial does no harm to the real ones.

### Protecting the copies

PassBox deletes old copies with the key that you gave it. Someone who breaks into the server could use it to delete all of them. Both providers can lock the files in a bucket for some time, so that nobody can delete or change them:

- **Backblaze B2:** under **Buckets**, click "Object Lock: Disabled" and turn it on. Then click "Object Lock: Enabled" and enter 30 days. This cannot be turned off again, and even you cannot delete a locked file.
- **Cloudflare R2:** in the settings of the bucket, add a rule under "Bucket lock rules", with the prefix `passbox-` and 30 days.

Then run `sh scripts/backup.sh` to see that a backup still gets through. PassBox deletes a file as soon as its lock has expired. Until then, it notes in its log how many it could not delete.

## Updating

```bash
sh scripts/backup.sh
git pull
sh scripts/setup.sh
docker compose up -d
```

`setup.sh` only adds what a new version needs and leaves everything else alone. PassBox brings the database up to date when it starts, so an old version cannot simply take over again: to go back, check it out with `git checkout` and restore the backup from before the update.

If you run a state of the source that is not published as a version, add `--build` to the last command. Otherwise Docker keeps using the images that it has built before.

New versions are announced under [Releases](https://github.com/Seybinrencir/PassBox/releases). On GitHub, **Watch > Custom > Releases** sends you an email about each of them.

## Monitoring

`/api/v1/health/` answers with the status 200 as long as PassBox, its database and its queue work, and with 503 if not. It needs no login. Let a program on another machine ask it every minute, for example [PulseWatch](https://github.com/Seybinrencir/PulseWatch) or Uptime Kuma.

If PassBox has its own certificate, that program has to trust the CA from [above](#passboxs-own-certificate). For PulseWatch, put the file `passbox-ca.crt` into its folder and add it to the list of the CAs that it trusts already:

```bash
docker compose exec -T worker python -c 'import certifi; print(certifi.contents())' > ca.pem
cat passbox-ca.crt >> ca.pem
```

Then create the file `compose.override.yaml` there, and run `docker compose up -d`:

```yaml
services:
  worker:
    environment:
      SSL_CERT_FILE: /ca.pem
    volumes:
      - ./ca.pem:/ca.pem:ro
```

## Administration

**Admin** at the top of the vault leads to:

- **Users:** disable or delete an account, make someone else an admin, or turn off the two-step verification of a user who has lost their phone and their backup codes. You see addresses and the number of items, never what is in a vault.
- **Invites:** create links, and cancel the ones that nobody has used yet.
- **Settings:** choose who can register. At first, only people with an invite can. You can open registration to everyone, which needs email, or close it. Open it only if you trust the people who can reach the server: every account can store about 300 MB. You can also make two-step verification mandatory for everyone.
- **System status:** see whether the services answer, how full the disk is and when the last backup was made, and send yourself a test email.

There is always at least one admin. **If no admin can log in any more**, run `create_admin_invite` again with another address. It works even if registration is closed, and the new admin can turn off the two-step verification of the old one. Nobody can reset a Master Password; only the Recovery Key of the user helps.

## Where the images come from

GitHub Actions builds the images of every version from the source in this repository and signs them. With [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) you can check that nobody has replaced them:

```bash
cosign verify ghcr.io/seybinrencir/passbox-backend:0.1.0 \
  --certificate-identity https://github.com/Seybinrencir/PassBox/.github/workflows/release.yml@refs/tags/v0.1.0 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The second image is `passbox-nginx`. If you do not want to rely on images from somewhere else, build them yourself: `docker compose up -d --build`

## When something does not work

```bash
docker compose ps                  # which service is not healthy?
docker compose logs --tail 50 web  # what does it say?
```

- **The page says `421 Misdirected Request`:** you opened PassBox with another address than the one in `PASSBOX_HOST`. It answers only to that one.
- **No Let's Encrypt certificate arrives:** requests to port 80 of the address must reach PassBox from the internet. `docker compose logs nginx` shows what Let's Encrypt answered.
- **You are locked out:** after 5 wrong passwords, PassBox refuses the address for 15 minutes, also with the right one.
- **The disk is full:** `docker system df` shows what Docker uses. `docker image prune` deletes images that no container needs any more.

The logs contain no passwords, codes or tokens. They do contain IP addresses and, in the ones of `worker`, the answers of your mail server and your storage. Look through them before you publish them.

## Removing PassBox

```bash
docker compose down --volumes
```

**This deletes all accounts, vaults and certificates, and the backups on the server.** Without `--volumes`, only the containers are removed and the data stays.
