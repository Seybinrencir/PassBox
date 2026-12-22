#!/usr/bin/env python3
"""Installs PassBox with real containers, then tests the infrastructure and the interface.

Pebble replaces Let's Encrypt, Mailpit replaces the SMTP server, and two S3 servers replace
Backblaze B2 and Cloudflare R2. The test uses its own project name, free ports and a temporary
folder; it does not touch an existing PassBox installation.

    python scripts/smoke_test.py                  runs the tests, then removes what it installed
    python scripts/smoke_test.py --part backups   runs only one part, see PARTS; can be repeated
    python scripts/smoke_test.py --keep           leaves the last installation running

The browser tests (frontend/e2e) need npm ci and npx playwright install chromium in frontend/.
They use Chromium; --browser firefox or --browser webkit picks another one and can be repeated.

The part "scan" attacks PassBox with OWASP ZAP. It takes longer than the rest and only runs if it is
asked for.
"""

from __future__ import annotations

import argparse
import base64
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import textwrap
import time
import urllib.request
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "passbox-smoke"
# docker-compose.test.yml gives nginx this address and this name.
IP = "10.213.77.10"
DOMAIN = "passbox.test"
PEBBLE_IMAGE = "ghcr.io/letsencrypt/pebble:2.10.3"
ZAP_IMAGE = (
    "ghcr.io/zaproxy/zaproxy:2.17.1"
    "@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"
)
DOM_XSS = 40026  # A rule of ZAP: scripts that get into a page through its address.
FILES = ["docker-compose.yml", "docker-compose.test.yml"]
HEALTH = "/api/v1/health/"
AUTH = "/api/v1/auth/"
SERVICES = {"nginx", "web", "worker", "beat", "db", "redis"}
BUCKET = "passbox-backups"
STORAGE_KEY_ID = "smoke-test"  # docker-compose.test.yml
# What scripts/backup.sh asks for: the number of the storage and its endpoint.
B2 = ("1", "s3.eu-central-003.backblazeb2.com")
R2 = ("2", "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com")
SECURITY_HEADERS = {
    "content-security-policy",
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
    "permissions-policy",
    "cross-origin-opener-policy",
    "cross-origin-embedder-policy",
    "cross-origin-resource-policy",
}
DAY = 24 * 60 * 60


def run(
    *command: str,
    env: dict | None = None,
    check: bool = True,
    cwd: Path = ROOT,
    answers: bytes | None = None,
) -> subprocess.CompletedProcess:
    # Not in text mode: on Windows, a \r would be added to every answer.
    result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, input=answers)
    result.stdout, result.stderr = (
        output.decode(errors="replace").replace("\r\n", "\n")
        for output in (result.stdout, result.stderr)
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"{' '.join(command)}\n{result.stdout}\n{result.stderr}")
    return result


def wait_for(condition: Callable[[], object], what: str, timeout: float = 30):
    """Returns as soon as the condition is met; a connection error counts as not being ready yet."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            if result := condition():
                return result
            error = None
        except (OSError, http.client.HTTPException) as caught:
            error = caught
        if time.monotonic() > deadline:
            raise AssertionError(f"not done in {timeout:.0f} seconds: {what} ({error})")
        time.sleep(0.2)


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def posix_shell() -> str:
    """On Windows, sh comes with Git but is usually not on the PATH."""
    if found := shutil.which("sh"):
        return found
    return str(Path(shutil.which("git") or "").parents[1] / "bin" / "sh.exe")


@dataclass
class Response:
    status: int
    headers: list[tuple[str, str]]
    body: bytes
    certificate: dict | None

    def header(self, name: str) -> str | None:
        return dict(self.headers).get(name)


class Stack:
    def __init__(self, workdir: Path, browsers: list[str]) -> None:
        self.workdir = workdir
        self.browsers = browsers
        self.files = list(FILES)
        self.https_port = free_port()
        self.proxy_port = free_port()
        # The developer's own settings must not get into the test.
        prefixes = ("PASSBOX_", "ACME_", "EMAIL_", "BACKUP_", "AWS_", "COMPOSE_")
        self.storage_key = secrets.token_hex(20)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(prefixes)} | {
            "SMOKE_DIR": workdir.as_posix(),
            "PASSBOX_SECRETS_DIR": (workdir / "secrets").as_posix(),
            # Opens the port that setup.sh wrote, but only for this computer.
            "PASSBOX_HTTPS_PORT": f"127.0.0.1:{self.https_port}",
            "PASSBOX_PROXY_PORT": str(self.proxy_port),
            "PASSBOX_HOST": IP,
            "PASSBOX_TLS": "own",
            "EMAIL_HOST": "mailpit",
            "SMOKE_STORAGE_KEY": self.storage_key,
        }
        self.cafile = workdir / "ca.pem"
        self.certificate_before: dict | None = None
        self.data_before = ""
        # Only the person who sets the backups up sees it.
        self.private_key = ""

    @property
    def host(self) -> str:
        return self.env["PASSBOX_HOST"]

    @property
    def url(self) -> str:
        return f"https://{self.host}:{self.https_port}"

    def prepare(self) -> None:
        """Follows the first step of the README with the real script, in a copied folder."""
        (self.workdir / "scripts").mkdir()
        for script in ("setup.sh", "backup.sh", "restore.sh"):
            shutil.copy(ROOT / "scripts" / script, self.workdir / "scripts")
        shutil.copy(ROOT / ".env.example", self.workdir)
        self.script("setup.sh", IP, str(self.https_port))
        # The publicly known test CA that signs Pebble's own address.
        container = run("docker", "create", PEBBLE_IMAGE).stdout.strip()
        try:
            target = self.workdir / "pebble-ca.pem"
            run("docker", "cp", f"{container}:/test/certs/pebble.minica.pem", str(target))
            target.chmod(0o644)
        finally:
            run("docker", "rm", container)

    def compose(self, *args: str, check: bool = True) -> subprocess.CompletedProcess:
        files = [part for name in self.files for part in ("-f", name)]
        env_file = str(self.workdir / ".env")
        command = ["docker", "compose", "-p", PROJECT, "--env-file", env_file, *files, *args]
        return run(*command, env=self.env, check=check)

    def script(
        self, name: str, *args: str, answers: tuple[str, ...] = (), check: bool = True
    ) -> subprocess.CompletedProcess:
        """Runs a script of the project in the copied folder, and types the answers."""
        env = self.env | {
            "COMPOSE_PROJECT_NAME": PROJECT,
            "COMPOSE_FILE": os.pathsep.join(str(ROOT / file) for file in self.files),
            "COMPOSE_ENV_FILES": str(self.workdir / ".env"),
            # Git for Windows would turn the paths inside of a container into paths of Windows.
            "MSYS_NO_PATHCONV": "1",
        }
        path = (self.workdir / "scripts" / name).as_posix()
        typed = "".join(f"{answer}\n" for answer in answers)
        return run(posix_shell(), path, *args, env=env, check=check, answers=typed.encode())

    def python(self, code: str) -> str:
        """Runs the code in worker, with the settings and the models of PassBox."""
        command = ("python", "manage.py", "shell", "--verbosity=0", "-c", code)
        result = self.execute("worker", *command)
        assert result.returncode == 0, result.stderr
        return result.stdout

    def up(self, *args: str) -> None:
        self.compose("up", "-d", "--wait", "--wait-timeout", "240", *args)

    def trust_own_ca(self) -> None:
        ca = self.execute("nginx", "cat", f"/var/lib/passbox/own/{self.host}/ca.crt")
        assert ca.returncode == 0, ca.stderr
        self.cafile.write_text(ca.stdout, encoding="ascii")

    def execute(self, service: str, *command: str) -> subprocess.CompletedProcess:
        return self.compose("exec", "-T", service, *command, check=False)

    def published(self, service: str, port: int) -> int:
        return int(self.compose("port", service, str(port)).stdout.strip().rpartition(":")[2])

    def containers(self) -> dict[str, dict]:
        lines = self.compose("ps", "--all", "--format", "json").stdout.splitlines()
        return {item["Service"]: item for item in map(json.loads, lines)}

    def request(
        self,
        path: str = "/",
        *,
        method: str = "GET",
        host: str | None = None,
        headers: dict[str, str] | None = None,
        body: bytes | None = None,
        port: int | None = None,
        tls: bool = True,
    ) -> Response:
        """The address cannot be reached from this computer: the connection goes to 127.0.0.1, and
        the certificate is checked against the real address."""
        connection = http.client.HTTPConnection("127.0.0.1", port or self.https_port, timeout=15)
        try:
            connection.connect()
            certificate = None
            if tls:
                context = ssl.create_default_context(cafile=str(self.cafile))
                connection.sock = context.wrap_socket(connection.sock, server_hostname=self.host)
                certificate = connection.sock.getpeercert()
            connection.request(method, path, body, {"Host": host or self.host} | (headers or {}))
            raw = connection.getresponse()
            names = [(name.lower(), value) for name, value in raw.getheaders()]
            return Response(raw.status, names, raw.read(), certificate)
        finally:
            connection.close()

    def post(self, path: str, data: dict, headers: dict | None = None, **target) -> Response:
        """Sends the CSRF token and the Origin header, as the interface does."""
        cookie = (self.request(f"{AUTH}csrf/", **target).header("set-cookie") or "").split(";")[0]
        own = {
            "Content-Type": "application/json",
            "Cookie": cookie,
            "X-CSRFToken": cookie.partition("=")[2],
            "Origin": self.url,
        }
        body = json.dumps(data).encode()
        return self.request(path, method="POST", headers=own | (headers or {}), body=body, **target)

    def failed_login(self, email: str, headers: dict | None = None, **target) -> int:
        body = {"email": email, "auth_key": base64.b64encode(bytes(32)).decode()}
        return self.post(f"{AUTH}login/", body, headers, **target).status

    def nginx_log(self, text: str) -> str:
        def find() -> str | None:
            lines = self.compose("logs", "--no-log-prefix", "nginx").stdout.splitlines()
            return next((line for line in lines if text in line), None)

        return wait_for(find, f"{text} in the nginx log", 10)


# Ways of installing


def install_with_own_certificate(stack: Stack) -> None:
    stack.up("--build")
    stack.trust_own_ca()


def recreate_nginx(stack: Stack) -> None:
    stack.certificate_before = stack.request().certificate
    stack.up("--force-recreate", "--no-deps", "nginx")


def lose_web_for_a_while(stack: Stack) -> None:
    """A restore stops web, and its name leads nowhere until it is back. Here, web only leaves the
    network, because the time that it needs to start would hide how long nginx needs."""
    network, container = f"{PROJECT}_app", stack.containers()["web"]["Name"]
    run("docker", "network", "disconnect", network, container)
    stack.nginx_log("web could not be resolved")
    run("docker", "network", "connect", "--alias", "web", network, container)


def switch_to_letsencrypt(stack: Stack) -> None:
    insecure = ssl.create_default_context()
    insecure.check_hostname, insecure.verify_mode = False, ssl.CERT_NONE

    def pebble(port: int, path: str) -> str:
        url = f"https://127.0.0.1:{stack.published('pebble', port)}{path}"
        with urllib.request.urlopen(url, timeout=5, context=insecure) as response:
            return response.read().decode()

    # nginx-acme waits a long time after a failed first attempt, so Pebble must be ready first.
    wait_for(lambda: pebble(14000, "/dir"), "Pebble starting")
    stack.cafile.write_text(pebble(15000, "/roots/0"), encoding="ascii")
    stack.env["PASSBOX_TLS"] = "letsencrypt"
    stack.up("--no-deps", "nginx")


def switch_to_domain(stack: Stack) -> None:
    stack.env["PASSBOX_HOST"] = DOMAIN
    stack.up()


def move_behind_a_proxy(stack: Stack) -> None:
    stack.files.append("docker-compose.proxy.yml")
    stack.up("--no-deps", "nginx")


def install_at_localhost(stack: Stack) -> None:
    """The only address of the test that a browser on this computer can reach."""
    stack.files = [*FILES, lift_login_limit(stack)]
    stack.env |= {"PASSBOX_HOST": "localhost", "PASSBOX_TLS": "own", "EMAIL_HOST": "mailpit"}
    stack.up("--build")
    stack.trust_own_ca()


def lift_login_limit(stack: Stack) -> str:
    """Returns a Compose file that gives nginx app.conf without the limit on login requests.

    The browser tests send more requests to the login endpoints from one address in a minute than
    a person does in a day. In GitHub Actions they reached the limit, and different tests failed in
    each run. The first stage "nginx container recreated" checks the limit itself.
    """
    limit = "limit_req zone=auth burst=30 nodelay;"
    snippet = (ROOT / "nginx" / "snippets" / "app.conf").read_text(encoding="utf-8")
    assert snippet.count(limit) == 1, f"nginx/snippets/app.conf no longer contains {limit}"
    without_limit = stack.workdir / "app.conf"
    without_limit.write_text(snippet.replace(limit, ""), encoding="utf-8")
    volume = {
        "type": "bind",
        "source": without_limit.as_posix(),
        "target": "/etc/nginx/snippets/app.conf",
        "read_only": True,
    }
    compose = stack.workdir / "docker-compose.browser.yml"
    # JSON is also YAML.
    compose.write_text(json.dumps({"services": {"nginx": {"volumes": [volume]}}}), encoding="utf-8")
    return compose.as_posix()


def turn_email_off(stack: Stack) -> None:
    stack.env["EMAIL_HOST"] = ""
    stack.up()


def start_again(stack: Stack) -> None:
    """Like after an update: new containers, only the volumes stay."""
    stack.data_before = data_of(stack)
    stack.compose("down")
    stack.up()


def data_of(stack: Stack) -> str:
    """Everything in the database. The list of the sessions changes with every request."""
    tables = ("--exclude-table=django_session", "--exclude-table=security_usersession")
    command = ("pg_dump", "--username", "passbox", "--data-only", *tables, "passbox")
    dump = stack.execute("db", *command)
    assert dump.returncode == 0, dump.stderr
    # The lines of a table have no fixed order, and pg_dump writes a random word into every dump.
    lines = [line for line in dump.stdout.splitlines() if not line.startswith("\\")]
    return "\n".join(sorted(lines))


def set_up_backups_at_b2(stack: Stack) -> None:
    install_at_localhost(stack)
    browser(stack, "backup.spec.ts", PASSBOX_BACKUP="before")
    # Until the end, so that they are also removed with the rest.
    stack.env["COMPOSE_PROFILES"] = "storage"
    stack.up()
    for storage in (B2, R2):
        fill_the_bucket(stack, storage)
    setup = stack.script("backup.sh", "setup", answers=("yes", *answers_about(stack, B2)))
    [stack.private_key] = re.findall(r"^ +(AGE-SECRET-KEY-1\w+)$", setup.stdout, re.MULTILINE)
    assert "It is on this server and at Backblaze B2." in setup.stdout, setup.stdout


def move_backups_to_r2(stack: Stack) -> None:
    setup = stack.script("backup.sh", "setup", answers=("", *answers_about(stack, R2)))
    assert "AGE-SECRET-KEY" not in setup.stdout, "there are new keys, although nobody wanted any"
    assert "It is on this server and at Cloudflare R2." in setup.stdout, setup.stdout


def answers_about(stack: Stack, storage: tuple[str, str]) -> tuple[str, ...]:
    number, endpoint = storage
    return (number, endpoint, BUCKET, STORAGE_KEY_ID, stack.storage_key)


def in_the_bucket(stack: Stack, storage: tuple[str, str], code: str) -> str:
    """Runs the code with the client that PassBox itself uses for the copies."""
    settings = f"""
from datetime import timedelta
from django.conf import settings
from django.utils import timezone
settings.BACKUP_STORAGE = "https://{storage[1]}/{BUCKET}"
settings.BACKUP_STORAGE_KEY_ID = "{STORAGE_KEY_ID}"
settings.BACKUP_STORAGE_KEY = "{stack.storage_key}"
from apps.instance.storage import Storage
storage = Storage()
s3, bucket = storage.client, {{"Bucket": storage.bucket}}

def name(host, days):
    time = timezone.now() - timedelta(days=days)
    return f"passbox-{{host}}-{{time:%Y-%m-%dT%H-%M-%SZ}}.dump.age"
"""
    return stack.python(settings + code)


def fill_the_bucket(stack: Stack, storage: tuple[str, str]) -> None:
    """Creates the bucket, with backups that PassBox and another installation made before."""
    create = """
at_b2 = storage.provider == "b2"
region = {"LocationConstraint": s3.meta.region_name}
# This also turns the versions on.
s3.create_bucket(**bucket, CreateBucketConfiguration=region, ObjectLockEnabledForBucket=at_b2)
names = [name("localhost", days) for days in range(1, 40)]
names += [name("198.51.100.7", 400), "passbox-notes.txt"]
for key in names:
    s3.put_object(**bucket, Key=key, Body=b"old")
# This hides the backup at B2 and deletes it at R2.
s3.delete_object(**bucket, Key=names[38])
if at_b2:
    # As docs/installation.md recommends. It holds for what comes after it.
    rule = {"DefaultRetention": {"Mode": "COMPLIANCE", "Days": 30}}
    lock = {"ObjectLockEnabled": "Enabled", "Rule": rule}
    s3.put_object_lock_configuration(**bucket, ObjectLockConfiguration=lock)
    s3.put_object(**bucket, Key=name("localhost", 100), Body=b"locked")
"""
    in_the_bucket(stack, storage, create)


def lose_the_server(stack: Stack) -> None:
    """Only the files that the admin has stored elsewhere are left: .env and secrets/. They get a
    new server with an empty PassBox, and restore the newest backup from the storage."""
    listed = stack.script("restore.sh").stdout
    newest = next(line for line in listed.splitlines() if line.startswith("passbox-localhost-"))
    name = newest.split()[0]
    wrong = stack.script("restore.sh", name, answers=("yes", other_private_key(stack)), check=False)
    assert wrong.returncode == 1, wrong.stdout
    assert "Nothing was changed. The private key does not belong" in wrong.stderr, wrong.stderr
    browser(stack, "backup.spec.ts", PASSBOX_BACKUP="kept")

    stack.compose("down")
    for volume in ("postgres", "backups"):
        run("docker", "volume", "rm", f"{PROJECT}_{volume}")
    stack.up()
    users = stack.python("print(User.objects.count())").strip()
    assert users == "0", f"the new server is not empty: {users}"
    listed = stack.script("restore.sh").stdout
    [line] = [line for line in listed.splitlines() if line.startswith(name)]
    assert line.endswith("  Cloudflare R2"), line
    restored = stack.script("restore.sh", name, answers=("yes", stack.private_key))
    assert "PassBox runs again, with the data of the backup." in restored.stdout, restored.stdout


def other_private_key(stack: Stack) -> str:
    keys = stack.execute("worker", "age-keygen").stdout
    return re.findall(r"^AGE-SECRET-KEY-1\w+$", keys, re.MULTILINE)[0]


# Checks; their name is the first line of the docstring. A text that they return is shown too.


def all_services_are_healthy(stack: Stack) -> None:
    """all six services are healthy"""
    health = {name: item["Health"] for name, item in stack.containers().items()}
    assert {name: health.get(name) for name in SERVICES} == dict.fromkeys(SERVICES, "healthy")


def only_nginx_publishes_ports(stack: Stack) -> None:
    """only ports 80 and 443 of nginx are open to the outside"""
    published = {
        (service, port["TargetPort"])
        for service, item in stack.containers().items()
        for port in item["Publishers"] or []
        if port["PublishedPort"] and service in SERVICES
    }
    assert published == {("nginx", 80), ("nginx", 443)}, published
    # The installation itself, without the test file and the free ports.
    command = ("docker", "compose", "--env-file", str(ROOT / ".env.example"))
    config = run(*command, "-f", "docker-compose.yml", "config", "--format", "json")
    ports = {
        (service, port["published"], port["target"])
        for service, item in json.loads(config.stdout)["services"].items()
        for port in item.get("ports", [])
    }
    assert ports == {("nginx", "80", 80), ("nginx", "443", 443)}, ports


def only_worker_and_nginx_reach_the_internet(stack: Stack) -> None:
    """web, beat, db and redis cannot reach the internet"""
    python = ("python", "-c", "import socket; socket.create_connection(('1.1.1.1', 443), 5)")
    bash = ("timeout", "5", "bash", "-c", "exec 3<>/dev/tcp/1.1.1.1/443")
    lookup = ("python", "-c", "import socket; socket.getaddrinfo('example.com', 443)")
    # Positive examples first: if the computer is offline, the failures below prove nothing.
    for command in (python, lookup):
        result = stack.execute("worker", *command)
        assert result.returncode == 0, f"worker cannot reach the internet: {result.stderr}"
    attempts = [("web", python), ("web", lookup), ("beat", python), ("beat", lookup)]
    for service, command in [*attempts, ("db", bash), ("redis", bash)]:
        assert stack.execute(service, *command).returncode != 0, f"{service}: {command[-1]}"


def worker_sends_the_test_email(stack: Stack) -> None:
    """worker sends the test email"""
    result = stack.execute("web", "python", "manage.py", "send_test_email", "admin@example.com")
    assert result.returncode == 0, result.stderr
    url = f"http://127.0.0.1:{stack.published('mailpit', 8025)}/api/v1/messages"
    with urllib.request.urlopen(url, timeout=10) as response:
        [mail] = json.load(response)["messages"]
    assert mail["To"][0]["Address"] == "admin@example.com", mail
    assert mail["From"]["Address"] == "passbox@example.com", mail


def only_worker_sees_the_smtp_password(stack: Stack) -> None:
    """only worker sees the SMTP password"""
    path = "/run/secrets/email_password"
    assert stack.execute("worker", "test", "-e", path).returncode == 0
    for service in ("web", "beat", "nginx"):
        assert stack.execute(service, "test", "-e", path).returncode == 1, service


def only_web_sees_the_totp_key(stack: Stack) -> None:
    """only web sees the key of the 2FA secrets"""
    path = "/run/secrets/totp_key"
    assert stack.execute("web", "test", "-s", path).returncode == 0
    for service in ("worker", "beat", "nginx"):
        assert stack.execute(service, "test", "-e", path).returncode == 1, service


def services_are_locked_down(stack: Stack) -> None:
    """no service is root, has a capability or can change its files"""
    for service in SERVICES:
        status = stack.execute(service, "cat", "/proc/1/status").stdout
        lines = dict(line.split(":\t", 1) for line in status.splitlines() if ":\t" in line)
        assert "0" not in lines["Uid"].split(), f"{service}: {lines['Uid']}"
        # What it has now, and what it could get back at the most.
        assert not int(lines["CapEff"], 16) | int(lines["CapBnd"], 16), f"{service}: {status}"
        assert lines["NoNewPrivs"] == "1", service
        write = stack.execute(service, "touch", "/etc/smoke-test")
        assert "Read-only file system" in write.stderr, f"{service}: {write.stderr}"


def nginx_cannot_read_the_key_of_the_ca(stack: Stack) -> None:
    """nginx cannot read the key of the PassBox CA, and the container that can has ended"""
    folder = f"/var/lib/passbox/own/{stack.host}"
    assert stack.execute("nginx", "cat", f"{folder}/ca.crt").returncode == 0
    key = stack.execute("nginx", "cat", f"{folder}/ca.key")
    assert "Permission denied" in key.stderr, key
    certificate = stack.containers()["certificate"]
    assert (certificate["State"], certificate["ExitCode"]) == ("exited", 0), certificate


def health_answers_over_https(stack: Stack) -> None:
    """/api/v1/health/ returns 200 with a trusted certificate"""
    response = stack.request(HEALTH)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    assert response.header("cache-control") == "no-store"


def http_leads_to_https(stack: Stack) -> None:
    """http:// is redirected to HTTPS, even if it comes to the HTTPS port by mistake"""
    for port in (stack.published("nginx", 80), stack.https_port):
        response = stack.request("/login?x=1", port=port, tls=False)
        answer = (response.status, response.header("location"))
        assert answer == (301, f"{stack.url}/login?x=1"), answer


def interface_is_served(stack: Stack) -> None:
    """the interface opens"""
    page = stack.request("/")
    assert (page.status, page.header("cache-control")) == (200, "no-cache")
    [script] = re.findall(r'src="(/assets/[^"]+\.js)"', page.body.decode())
    asset = stack.request(script)
    assert asset.status == 200
    assert "immutable" in (asset.header("cache-control") or "")
    assert stack.request("/vault/some-page").body == page.body, (
        "a page address does not lead to index.html"
    )
    assert stack.request("/assets/missing.js").status == 404
    assert stack.request("/api/v1/missing/").status == 404


def security_headers_are_present_once(stack: Stack) -> None:
    """every response has each security header once"""
    api = (HEALTH, f"{AUTH}csrf/", "/api/v1/missing/")
    for path in ("/", "/favicon.svg", "/assets/missing.js", *api):
        names = [name for name, _value in stack.request(path).headers]
        wrong = {name: names.count(name) for name in SECURITY_HEADERS if names.count(name) != 1}
        assert not wrong, f"{path}: {wrong}"
    policy = stack.request("/").header("content-security-policy") or ""
    assert "unsafe-inline" not in policy
    assert "'unsafe-eval'" not in policy
    # frontend/e2e/csp.spec.ts tries it out in the browsers.
    assert "require-trusted-types-for 'script'" in policy
    assert stack.request("/").header("server") == "nginx", "the version number is visible"


def hsts_is_sent(stack: Stack) -> None:
    """the HSTS header is sent"""
    for path in ("/", HEALTH):
        assert stack.request(path).header("strict-transport-security") == "max-age=31536000", path


def hsts_is_not_sent(stack: Stack) -> None:
    """HSTS is not sent with PassBox's own certificate"""
    assert stack.request("/").header("strict-transport-security") is None


def other_hosts_are_refused(stack: Stack) -> None:
    """a request for another address is refused"""
    for path in ("/", HEALTH):
        assert stack.request(path, host="other.test").status == 421, path


def oversized_requests_are_refused(stack: Stack) -> None:
    """a request over 128 KB is refused"""
    try:
        status = stack.request(HEALTH, method="POST", body=b"x" * (129 * 1024)).status
    except ConnectionError:
        return  # Nginx may answer and close the connection before it has read the whole body.
    assert status == 413, status


def log_hides_queries_and_forged_addresses(stack: Stack) -> None:
    """a client cannot fake its address, and the query string is not logged"""
    stack.request("/log-test?secret=1", headers={"X-Forwarded-For": "203.0.113.9"})
    line = stack.nginx_log("/log-test")
    assert "203.0.113.9" not in line, line
    assert "secret" not in line, line


def first_admin_gets_a_link(stack: Stack) -> None:
    """create_admin_invite prints a working link with the full address"""
    command = ("python", "manage.py", "create_admin_invite", "admin@example.com")
    output = stack.execute("web", *command).stdout
    [token] = re.findall(rf"^{re.escape(stack.url)}/register#(\w+)$", output, re.MULTILINE)
    response = stack.post(f"{AUTH}invite/", {"invite": token})
    assert (response.status, json.loads(response.body)) == (200, {"email": "admin@example.com"})
    assert token not in stack.compose("logs").stdout, "the token is in the logs"


def login_needs_a_csrf_token(stack: Stack) -> None:
    """a login request without a CSRF token is refused"""
    headers = {"Content-Type": "application/json", "Origin": stack.url}
    response = stack.request(f"{AUTH}login/", method="POST", headers=headers, body=b"{}")
    assert (response.status, json.loads(response.body)) == (403, {"code": "csrf_failed"})
    cookie = stack.request(f"{AUTH}csrf/").header("set-cookie") or ""
    name, *attributes = cookie.split("; ")
    assert name.startswith("__Host-csrftoken="), cookie
    assert {"Path=/", "SameSite=Strict", "Secure"} <= set(attributes), cookie


def forged_addresses_do_not_escape_the_lockout(stack: Stack) -> None:
    """a client cannot escape the lockout with a forged address"""
    forged = [dict.fromkeys(("X-Real-IP", "X-Forwarded-For"), f"203.0.113.{n}") for n in range(6)]
    answers = [stack.failed_login("forged@example.com", headers) for headers in forged]
    assert answers == [400] * 4 + [429] * 2, answers


def login_requests_are_limited(stack: Stack) -> None:
    """too many login requests from one address are refused"""
    answers = [stack.request(f"{AUTH}csrf/").status for _ in range(60)]
    assert answers[:30] == [200] * 30, answers
    assert 429 in answers, answers
    # Another spelling of the address does not help, and the rest of PassBox keeps working.
    assert stack.request("/api/v1/%61uth/csrf/").status == 429
    assert stack.request(HEALTH).status == 200


def nginx_finds_web_again(stack: Stack) -> None:
    """PassBox answers again soon after web is back"""
    wait_for(lambda: stack.request(HEALTH).status == 200, "nginx finding web", 5)


def own_certificate_fits_every_device(stack: Stack) -> None:
    """PassBox's own certificate follows the rules of Windows and Apple"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("IP Address", IP),), certificate
    # Windows takes the subject of an IP certificate for a domain name and applies the CA's limits.
    assert certificate["subject"] == (), certificate
    assert lifetime(certificate) <= 825 * DAY, certificate


def own_ca_cannot_vouch_for_other_sites(stack: Stack) -> None:
    """the PassBox CA cannot sign a certificate for another address"""
    script = """
        set -e
        passbox-certificate > /dev/null
        cd "/var/lib/passbox/own/$PASSBOX_HOST"
        openssl verify -x509_strict -CAfile ca.crt server.crt
        for name in DNS:bank.example IP:198.51.100.7 IP:2001:db8::1; do
            openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 1 \
                -CA ca.crt -CAkey ca.key -subj /CN=PassBox -addext "subjectAltName=$name" \
                -keyout other.key -out other.crt 2> /dev/null
            openssl verify -CAfile ca.crt other.crt 2>&1 | grep -q 'subtree violation' ||
                { echo "$name was accepted"; exit 1; }
        done
    """
    for host in (IP, DOMAIN):
        settings = ("-e", "PASSBOX_TLS=own", "-e", f"PASSBOX_HOST={host}", "--user", "root")
        shell = ("--entrypoint", "sh", stack.containers()["nginx"]["Image"], "-c", script)
        run("docker", "run", "--rm", *settings, *shell)


def certificate_is_kept(stack: Stack) -> None:
    """the certificate stays the same when the container is recreated"""
    before, after = stack.certificate_before, stack.request().certificate
    assert before, "the previous certificate could not be read"
    assert after, "the new certificate could not be read"
    assert before["serialNumber"] == after["serialNumber"], "a new certificate was requested"


def letsencrypt_gives_a_short_lived_ip_certificate(stack: Stack) -> None:
    """Let's Encrypt gives the IP address a short-lived certificate"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("IP Address", IP),), certificate
    assert lifetime(certificate) < 7 * DAY, certificate
    # Pebble picks a profile even if none is requested. The real Let's Encrypt refuses the IP then.
    assert "profile shortlived;" in stack.execute("nginx", "nginx", "-T").stdout


def letsencrypt_gives_a_domain_certificate(stack: Stack) -> None:
    """Let's Encrypt gives the domain name a certificate"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("DNS", DOMAIN),), certificate


def proxy_mode_listens_only_on_localhost(stack: Stack) -> None:
    """only 127.0.0.1:8080 is open in proxy mode"""
    ports = {
        (port["URL"], port["TargetPort"])
        for port in stack.containers()["nginx"]["Publishers"]
        if port["PublishedPort"]
    }
    assert ports == {("127.0.0.1", 8080)}, ports


def proxy_mode_answers(stack: Stack) -> None:
    """in proxy mode PassBox answers and refuses another address"""
    response = stack.request(HEALTH, port=stack.proxy_port, tls=False)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    assert response.header("strict-transport-security") == "max-age=31536000"
    other = stack.request(host="other.test", port=stack.proxy_port, tls=False)
    assert other.status == 421, other.status
    # A redirect that Nginx adds must not contain http and 8080, which are unreachable from outside.
    slash = stack.request("/api", port=stack.proxy_port, tls=False)
    assert slash.header("location") == "/api/", slash.headers


def proxy_mode_trusts_only_the_last_address(stack: Stack) -> None:
    """in proxy mode only the outer proxy sets the client address"""
    forged = {"X-Forwarded-For": "198.51.100.1, 203.0.113.7"}
    stack.request("/proxy-test", headers=forged, port=stack.proxy_port, tls=False)
    line = stack.nginx_log("/proxy-test")
    assert line.startswith("203.0.113.7 "), line


def proxy_mode_locks_out_only_one_address(stack: Stack) -> None:
    """in proxy mode failed logins lock out only the address they come from"""
    answers = []
    for address in ["203.0.113.7"] * 6 + ["203.0.113.8"]:
        headers = {"X-Forwarded-For": f"198.51.100.1, {address}"}
        target = {"port": stack.proxy_port, "tls": False}
        answers.append(stack.failed_login("proxy@example.com", headers, **target))
    assert answers == [400] * 4 + [429] * 2 + [400], answers


def interface_works_in_a_browser(stack: Stack) -> str:
    """registration, login and the vault work in a browser"""
    return browser(stack)


def browser(stack: Stack, *files: str, **settings: str) -> str:
    """Runs these tests of frontend/e2e, or all of them."""
    frontend = ROOT / "frontend"
    playwright = frontend / "node_modules" / "@playwright" / "test" / "cli.js"
    assert playwright.is_file(), "the browser tests need npm ci in frontend/"
    mailpit = ""
    if stack.env["EMAIL_HOST"]:
        mailpit = f"http://127.0.0.1:{stack.published('mailpit', 8025)}"
    containers = stack.containers()
    web, db = containers["web"]["Name"], containers["db"]["Name"]
    dump = ["docker", "exec", db, "pg_dump", "--username", "passbox", "passbox"]
    env = os.environ | {
        "PASSBOX_URL": stack.url,
        # -i: the vault tests write thousands of items into the database through the input.
        "PASSBOX_MANAGE": json.dumps(["docker", "exec", "-i", web, "python", "manage.py"]),
        "PASSBOX_PG_DUMP": json.dumps(dump),
        "PASSBOX_MAILPIT": mailpit,
        **settings,
    }
    projects = [f"--project={browser}" for browser in stack.browsers]
    # A folder for each installation, or the second run would delete the traces of the first.
    name = "-".join(["with-email" if mailpit else "without-email", *settings.values()])
    output = frontend / "test-results" / name
    command = ("node", str(playwright), "test", "-c", "e2e", f"--output={output}", *projects)
    try:
        return run(*command, *files, env=env, cwd=frontend).stdout
    except RuntimeError:
        # Next to the traces, so that a test that fails only in GitHub Actions can be looked into.
        # The next stage recreates the containers, and their logs with them.
        output.mkdir(parents=True, exist_ok=True)
        logs = stack.compose("logs", "--timestamps", check=False).stdout
        (output / "containers.log").write_text(logs, encoding="utf-8")
        raise


def nothing_was_lost(stack: Stack) -> str:
    """no data is lost when the containers are created again"""
    before, after = stack.data_before, data_of(stack)
    assert len(before) > 10_000, "there was hardly any data"
    assert before == after
    return f"{before.count(chr(10)):,} lines of the database are the same"


def only_worker_sees_the_key_of_the_storage(stack: Stack) -> None:
    """only worker sees the key of the storage"""
    path = "/run/secrets/backup_storage_key"
    assert stack.execute("worker", "cat", path).stdout == stack.storage_key
    for service in ("web", "beat", "nginx"):
        assert stack.execute(service, "test", "-e", path).returncode == 1, service


def private_key_is_not_on_the_server(stack: Stack) -> None:
    """the private key of the backups is nowhere on the server"""
    assert stack.private_key
    files = [stack.workdir / ".env", *(stack.workdir / "secrets").iterdir()]
    places = {str(file): file.read_text(encoding="utf-8") for file in files}
    places["the logs"] = stack.compose("logs").stdout
    places["the database"] = data_of(stack)
    names = [item["Name"] for item in stack.containers().values()]
    places["the settings of the containers"] = run("docker", "inspect", *names).stdout
    found = [place for place, text in places.items() if stack.private_key in text]
    assert not found, found
    grep = stack.execute("worker", "grep", "-r", stack.private_key, "/backups")
    assert grep.returncode == 1, grep


def backup_is_encrypted_and_copied(stack: Stack) -> str:
    """the backup is encrypted, and the copy is the same"""
    settings = (stack.workdir / ".env").read_text(encoding="utf-8")
    [chosen] = re.findall(r"^BACKUP_STORAGE=(.+)$", settings, re.MULTILINE)
    storage = B2 if B2[1] in chosen else R2
    code = """
from hashlib import sha256
run = BackupRun.objects.latest("id")
file = settings.BACKUP_FOLDER / run.name
assert file.stat().st_mode & 0o777 == 0o600
own = file.read_bytes()
copy = s3.get_object(**bucket, Key=run.name)["Body"].read()
assert own == copy and len(own) == run.size_bytes
assert own.startswith(b"age-encryption.org/v1\\n-> X25519 ")
# The email of the vault, and how a file of pg_dump starts.
assert b"backup@example.com" not in own and b"PGDMP" not in own
print(run.name, len(own), "bytes")
"""
    return in_the_bucket(stack, storage, "from apps.instance.models import BackupRun" + code)


def old_copies_are_gone(stack: Stack, storage: tuple[str, str], locked: int) -> None:
    code = """
from apps.instance.backups import host_of
import json
copies = list(storage.copies())
old = name("localhost", 90)
print(json.dumps({
    "own": [c.visible for c in copies if host_of(c.name) == "localhost" and c.name > old],
    "locked": [c.visible for c in copies if host_of(c.name) == "localhost" and c.name < old],
    "others": [c.visible for c in copies if host_of(c.name) != "localhost"],
}))
"""
    left = json.loads(in_the_bucket(stack, storage, code))
    # Seven days and up to four weeks, and nothing that is only hidden.
    assert 9 <= len(left["own"]) <= 12, left
    assert all(left["own"]), left
    assert left["locked"] == [True] * locked, left
    assert left["others"] == [True, True], left


def b2_keeps_no_old_versions(stack: Stack) -> None:
    """old backups are gone from B2, which would only hide them; locked and other files are not"""
    old_copies_are_gone(stack, B2, locked=1)


def r2_keeps_only_the_newest(stack: Stack) -> None:
    """old backups are gone from R2, and other files are still there"""
    old_copies_are_gone(stack, R2, locked=0)


def backup_says_what_is_wrong(stack: Stack) -> None:
    """a wrong key, a wrong bucket and a storage that does not answer are named"""
    compose = ("exec", "-T", "-e")
    command = ("worker", "python", "manage.py", "make_backup")
    for setting, message in {
        "BACKUP_STORAGE_KEY_ID=wrong": "The storage refuses the key.",
        f"BACKUP_STORAGE=https://{B2[1]}/missing": "The storage does not know the bucket.",
        "BACKUP_STORAGE=https://s3.nowhere.backblazeb2.com/missing": "The storage does not answer.",
        "BACKUP_STORAGE=https://example.com/bucket": "The settings of the storage are wrong.",
        "BACKUP_PUBLIC_KEY=age1wrong": "The database could not be saved.",
    }.items():
        result = stack.compose(*compose, setting, *command, check=False)
        assert result.returncode == 1, setting
        assert message in result.stderr, f"{setting}: {result.stderr}"
    # The panel shows the newest attempt.
    assert stack.script("backup.sh").returncode == 0


def vault_opens_after_the_restore(stack: Stack) -> str:
    """the vault opens with the old password after the restore, and closed sessions stay closed"""
    return browser(stack, "backup.spec.ts", PASSBOX_BACKUP="after")


def zap_finds_no_high_risk(stack: Stack) -> str:
    """OWASP ZAP attacks every endpoint, also with open sessions, and finds nothing of high risk"""
    requests, admin = requests_to_every_endpoint(stack)
    before = len(stack.compose("logs", "nginx").stdout.splitlines())
    alerts = attack_with_zap(stack, requests)
    # Otherwise ZAP has only seen how PassBox refuses strangers.
    assert stack.request("/api/v1/account/", headers=admin).status == 200, "the session ended"
    log = stack.compose("logs", "--no-log-prefix", "nginx").stdout.splitlines()[before:]
    errors = [line for line in log if re.search(r'" 5\d\d ', line)]
    assert not errors, "PassBox stumbled over a request:\n" + "\n".join(errors[:20])
    high = [alert for alert in alerts if alert["riskcode"] == "3"]
    assert not high, json.dumps(high, indent=2)[:5000]
    found = [f"{alert['riskdesc']}: {alert['name']} ({alert['count']})" for alert in alerts]
    return "\n".join([f"{len(log):,} requests", *sorted(found)])


def attack_with_zap(stack: Stack, requests: list[dict]) -> list[dict]:
    site = "https://localhost"
    pages = {"name": "pages", "urls": [site], "excludePaths": [f"{site}/(api|assets)/.*"]}
    in_browsers = {"id": DOM_XSS, "threshold": "Medium"}
    plan = {
        "env": {
            "contexts": [{"name": "everything", "urls": [site]}, pages],
            "parameters": {"failOnError": True, "progressToStdout": True},
        },
        "jobs": [
            {"type": "requestor", "requests": requests},
            {"type": "passiveScan-wait"},
            {
                "type": "activeScan",
                "parameters": {"context": "everything"},
                "policyDefinition": {"rules": [in_browsers | {"threshold": "Off"}]},
            },
            # This rule opens a browser for every thread, and only pages can have what it looks for.
            {
                "type": "activeScan",
                "parameters": {"context": "pages", "threadPerHost": 2},
                "policyDefinition": {"defaultThreshold": "Off", "rules": [in_browsers]},
            },
            {"type": "passiveScan-wait"},
            {
                "type": "report",
                "parameters": {
                    "template": "traditional-json",
                    "reportDir": "/zap/wrk",
                    "reportFile": "report.json",
                },
            },
        ],
    }
    folder = stack.workdir / "zap"
    folder.mkdir()
    # In the container, somebody else writes the report than the one who runs this.
    folder.chmod(0o777)
    # JSON is also YAML.
    (folder / "plan.yaml").write_text(json.dumps(plan), encoding="utf-8")
    # In the network of nginx, PassBox is at the address that it knows as its own.
    nginx = stack.containers()["nginx"]["Name"]
    scan = run(
        *("docker", "run", "--rm", "--network", f"container:{nginx}"),
        # ZAP takes what it gets, and the containers that it attacks need memory too.
        *("--memory", "3g", "-v", f"{folder.as_posix()}:/zap/wrk", ZAP_IMAGE),
        *("zap.sh", "-Xmx1g", "-cmd", "-silent", "-autorun", "/zap/wrk/plan.yaml"),
        check=False,
    )
    assert scan.returncode == 0, scan.stdout[-3000:] + scan.stderr[-1000:]
    report = json.loads((folder / "report.json").read_text(encoding="utf-8"))
    return [alert for site in report["site"] for alert in site["alerts"]]


def requests_to_every_endpoint(stack: Stack) -> tuple[list[dict], dict[str, str]]:
    """What ZAP starts from: a request that works, wherever the attack leaves its session open. Also
    returns the headers of the admin."""

    def random(length: int) -> str:
        return base64.b64encode(secrets.token_bytes(length)).decode()

    def headers(answer: Response) -> dict[str, str]:
        cookies = [value.split(";")[0] for name, value in answer.headers if name == "set-cookie"]
        [token] = [cookie.partition("=")[2] for cookie in cookies if "csrftoken" in cookie]
        return {
            "Cookie": "; ".join(cookies),
            "X-CSRFToken": token,
            "Origin": stack.url,
            "Content-Type": "application/json",
        }

    def log_in(name: str) -> dict[str, str]:
        answer = stack.post(f"{AUTH}login/", login_key | {"email": f"{name}@example.com"})
        assert answer.status == 204, answer
        return headers(answer)

    kdf = {"algorithm": "argon2id", "memory_kib": 65536, "iterations": 3, "parallelism": 4}
    master, recovery = (
        {"kind": kind, "version": 1, "nonce": random(12), "wrapped_key": random(48)}
        for kind in ("master", "recovery")
    )
    new_password = {"kdf_salt": random(16), "kdf_params": kdf}
    login_key, recovery_key = {"auth_key": random(32)}, {"recovery_auth_key": random(32)}
    keys = new_password | login_key | recovery_key | {"vault_keys": [master, recovery]}
    vault_id, item_id, unknown_id = (str(uuid.uuid4()) for _ in range(3))
    create = f"""
import json
from apps.accounts.models import Invite, User
from apps.accounts.registration import create_account, hash_keys
keys, vault_id = json.loads({json.dumps([keys, vault_id])!r})
for name in ("admin", "user", "new", "other"):
    invite = Invite.issue(name + "@example.com", is_admin=name == "admin")
    vault = {{"vault_id": vault_id if name == "admin" else uuid4()}}
    create_account(invite, hash_keys(keys | vault))
open_invite = Invite.issue("guest@example.com")
other = User.objects.get(email="other@example.com")
print(json.dumps([str(other.pk), str(open_invite.public_id), open_invite.token]))
"""
    user_id, invite_id, token = json.loads(stack.python("from uuid import uuid4" + create))

    stranger = headers(stack.request(f"{AUTH}csrf/"))
    nobody = {"email": "nobody@example.com"}
    code = {"code": "123456"}
    item = {"version": 1, "nonce": random(12), "ciphertext": random(256 + 16)}
    requests = [
        (stranger, "GET", "health/", None, 200),
        (stranger, "GET", "auth/csrf/", None, 200),
        (stranger, "GET", "auth/registration/", None, 200),
        (stranger, "POST", "auth/prelogin/", nobody, 200),
        (stranger, "POST", "auth/invite/", {"invite": token}, 200),
        (stranger, "POST", "auth/register/", keys | {"vault_id": unknown_id, "invite": token}, 202),
        (stranger, "POST", "auth/verify-email/", code | {"verification": unknown_id}, 400),
        (stranger, "POST", "auth/login/", nobody | login_key, 400),
        (stranger, "POST", "auth/2fa/", code, 400),
        (stranger, "POST", "auth/recovery/start/", nobody, 202),
        (stranger, "POST", "auth/recovery/verify/", nobody | recovery_key | code, 400),
        (stranger, "POST", "auth/recovery/complete/", keys, 400),
    ]
    # These would end the session of the admin or lock the account.
    password = {"auth_key": random(32), "new_auth_key": random(32), "vault_key": master}
    requests += [
        (log_in("user"), "POST", "auth/logout/", None, 204),
        (log_in("user"), "POST", "account/password/", new_password | password, 400),
    ]
    # ZAP sends many requests at once. If one of them turned 2FA off, the answers about a code would
    # change, and ZAP would believe that its attack has worked.
    new = log_in("new")
    requests += [
        (new, "POST", "account/2fa/", login_key, 200),
        (new, "POST", "account/2fa/confirm/", code, 400),
    ]
    admin = log_in("admin")
    items = f"vaults/{vault_id}/items/"
    as_admin = [
        ("GET", "account/", None, 200),
        ("POST", "account/recovery-key/", login_key | recovery_key | {"vault_key": recovery}, 204),
        ("POST", "account/2fa/disable/", login_key, 204),
        ("GET", "account/sessions/", None, 200),
        ("DELETE", "account/sessions/", None, 204),
        ("DELETE", f"account/sessions/{unknown_id}/", None, 404),
        ("GET", f"account/audit/?before={unknown_id}", None, 404),
        ("GET", "vaults/", None, 200),
        ("GET", f"{items}?after={unknown_id}", None, 200),
        ("POST", items, item | {"id": item_id, "revision": 1}, 201),
        ("PUT", f"{items}{item_id}/", item | {"revision": 2}, 204),
        ("DELETE", f"{items}{item_id}/?revision=1", None, 409),
        ("GET", f"admin/users/?after={unknown_id}", None, 200),
        ("PATCH", f"admin/users/{user_id}/", {"is_active": True, "is_admin": False}, 200),
        ("DELETE", f"admin/users/{user_id}/2fa/", None, 204),
        ("DELETE", f"admin/users/{user_id}/", None, 204),
        ("GET", "admin/invites/", None, 200),
        ("POST", "admin/invites/", nobody, 201),
        ("DELETE", f"admin/invites/{invite_id}/", None, 204),
        ("GET", "admin/settings/", None, 200),
        ("PATCH", "admin/settings/", {"registration_mode": "public", "require_2fa": False}, 200),
        ("GET", "admin/health/", None, 200),
        ("POST", "admin/test-email/", None, 204),
    ]
    requests += [(admin, *request) for request in as_admin]
    no_endpoint_is_missing(stack, [path.partition("?")[0] for _, _, path, _, _ in requests])

    page = stack.request("/").body.decode()
    files = re.findall(r'(?:src|href)="(/[^"]+)"', page)
    # The pages that open without a session.
    files += ["/", "/register", "/recover", "/status"]
    return [
        {"url": f"https://localhost{file}", "method": "GET", "responseCode": 200} for file in files
    ] + [
        {
            "url": f"https://localhost/api/v1/{path}",
            "method": method,
            "headers": [f"{name}: {value}" for name, value in who.items()],
            "data": json.dumps(data) if data else "",
            "responseCode": status,
        }
        for who, method, path, data, status in requests
    ], admin


def no_endpoint_is_missing(stack: Stack, paths: list[str]) -> None:
    code = f"""
from django.urls import URLPattern, get_resolver, resolve

def routes(patterns, prefix=""):
    for pattern in patterns:
        route = prefix + str(pattern.pattern)
        if isinstance(pattern, URLPattern):
            yield route
        else:
            yield from routes(pattern.url_patterns, route)

attacked = {{resolve("/api/v1/" + path).route for path in {paths!r}}}
print(*sorted(set(routes(get_resolver().url_patterns)) - attacked))
"""
    missing = stack.python(code).strip()
    assert not missing, f"the scan does not know {missing}"


def lifetime(certificate: dict) -> float:
    start, end = (ssl.cert_time_to_seconds(certificate[key]) for key in ("notBefore", "notAfter"))
    return end - start


Step = Callable[[Stack], str | None]
Stage = tuple[str, Step, list[Step]]
# Every part can run on its own, and GitHub Actions gives each of them its own computer. Within a
# part, the stages build on each other. Checks change nothing, so they run at the same time.
PARTS: dict[str, list[Stage]] = {
    "infrastructure": [
        (
            "IP address, PassBox's own certificate",
            install_with_own_certificate,
            [
                all_services_are_healthy,
                only_nginx_publishes_ports,
                only_worker_and_nginx_reach_the_internet,
                worker_sends_the_test_email,
                only_worker_sees_the_smtp_password,
                only_web_sees_the_totp_key,
                services_are_locked_down,
                nginx_cannot_read_the_key_of_the_ca,
                health_answers_over_https,
                http_leads_to_https,
                interface_is_served,
                security_headers_are_present_once,
                hsts_is_not_sent,
                other_hosts_are_refused,
                oversized_requests_are_refused,
                log_hides_queries_and_forged_addresses,
                first_admin_gets_a_link,
                login_needs_a_csrf_token,
                forged_addresses_do_not_escape_the_lockout,
                own_certificate_fits_every_device,
                own_ca_cannot_vouch_for_other_sites,
            ],
        ),
        (
            "nginx container recreated",
            recreate_nginx,
            # The limit stays reached for a while, so no other check here may need these endpoints.
            [certificate_is_kept, login_requests_are_limited],
        ),
        ("web gone for a while", lose_web_for_a_while, [nginx_finds_web_again]),
        (
            "IP address, Let's Encrypt",
            switch_to_letsencrypt,
            [
                letsencrypt_gives_a_short_lived_ip_certificate,
                health_answers_over_https,
                http_leads_to_https,
                hsts_is_sent,
            ],
        ),
        ("nginx container recreated", recreate_nginx, [certificate_is_kept]),
        (
            "domain name, Let's Encrypt",
            switch_to_domain,
            [
                all_services_are_healthy,
                letsencrypt_gives_a_domain_certificate,
                health_answers_over_https,
                http_leads_to_https,
                other_hosts_are_refused,
            ],
        ),
        (
            "behind another proxy",
            move_behind_a_proxy,
            [
                proxy_mode_listens_only_on_localhost,
                proxy_mode_answers,
                proxy_mode_trusts_only_the_last_address,
                proxy_mode_locks_out_only_one_address,
            ],
        ),
    ],
    "interface": [
        ("localhost, with email", install_at_localhost, [interface_works_in_a_browser]),
        ("localhost, without email", turn_email_off, [interface_works_in_a_browser]),
        ("all containers created again", start_again, [all_services_are_healthy, nothing_was_lost]),
    ],
    "backups": [
        (
            "backups at Backblaze B2",
            set_up_backups_at_b2,
            [
                backup_is_encrypted_and_copied,
                b2_keeps_no_old_versions,
                only_worker_sees_the_key_of_the_storage,
                private_key_is_not_on_the_server,
            ],
        ),
        ("a storage with wrong settings", lambda _stack: None, [backup_says_what_is_wrong]),
        (
            "backups at Cloudflare R2",
            move_backups_to_r2,
            [backup_is_encrypted_and_copied, r2_keeps_only_the_newest],
        ),
        (
            "backup restored to an empty server",
            lose_the_server,
            [all_services_are_healthy, vault_opens_after_the_restore],
        ),
    ],
    "scan": [("localhost, scanned by OWASP ZAP", install_at_localhost, [zap_finds_no_high_risk])],
}


def run_stages(stack: Stack, stages: list[Stage]) -> tuple[int, list[str]]:
    passed, failed = 0, []
    expected = (AssertionError, OSError, RuntimeError, ValueError, http.client.HTTPException)
    for title, enter, checks in stages:
        started = time.monotonic()
        enter(stack)
        print(f"\n{title} ({time.monotonic() - started:.0f} s)")
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = [(check, pool.submit(check, stack)) for check in checks]
        for check, result in results:
            name = (check.__doc__ or check.__name__).splitlines()[0]
            try:
                details = result.result()
            except expected as error:
                failed.append(f"{title}: {name}")
                print(f"  FAILED  {name}\n          {type(error).__name__}: {error}")
            else:
                passed += 1
                print(f"  PASSED  {name}")
                if details:
                    print(textwrap.indent(details.strip("\n"), " " * 10))
    return passed, failed


def main() -> int:
    parser = argparse.ArgumentParser(description="PassBox stack test")
    parser.add_argument("--keep", action="store_true", help="do not remove the stack at the end")
    browsers = ("chromium", "firefox", "webkit")
    parser.add_argument("--browser", action="append", choices=browsers, help="can be repeated")
    parser.add_argument("--part", action="append", choices=PARTS, help="can be repeated")
    options = parser.parse_args()
    parts = options.part or ["infrastructure", "interface", "backups"]
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

    workdir = Path(tempfile.mkdtemp(prefix="passbox-smoke-"))
    stack = Stack(workdir, options.browser or ["chromium"])
    passed, failed = 0, []
    try:
        stack.prepare()
        passed, failed = run_stages(stack, [stage for part in parts for stage in PARTS[part]])
    except (AssertionError, OSError, RuntimeError) as error:
        failed.append("installation")
        print(f"\nThe installation could not be completed: {error}")
    finally:
        if failed:
            print(stack.compose("ps", "--all", check=False).stdout)
            print(stack.compose("logs", "--tail", "40", check=False).stdout)
        if options.keep:
            print(f"\nLeft running: {stack.url}, project {PROJECT}, files {workdir}")
        else:
            stack.compose("down", "--volumes", "--remove-orphans", check=False)
            shutil.rmtree(workdir, ignore_errors=True)

    print(f"\nFailed: {'; '.join(failed)}" if failed else f"\nAll {passed} checks passed.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
