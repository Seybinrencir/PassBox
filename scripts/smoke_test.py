#!/usr/bin/env python3
"""Bütün yığını yerelde kurar ve altyapının bitiş testlerini koşar.

Let's Encrypt'in yerinde Pebble, SMTP sunucusunun yerinde Mailpit çalışır. Kendi proje adını,
boş portları ve geçici gizli değerleri kullanır; var olan bir PassBox kurulumuna dokunmaz.

    python scripts/smoke_test.py          testleri koşar, sonra kurduğu her şeyi siler
    python scripts/smoke_test.py --keep   yığını incelemek için açık bırakır
"""

import argparse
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
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "passbox-smoke"
DOMAIN = "passbox.test"
SERVICES = {"nginx", "web", "worker", "beat", "db", "redis"}
PEBBLE_IMAGE = "ghcr.io/letsencrypt/pebble:2.10.3"
OUTER = "passbox-smoke-outer"
HEALTH = "/api/v1/health/"
SECURITY_HEADERS = {
    "content-security-policy",
    "strict-transport-security",
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
    "permissions-policy",
    "cross-origin-opener-policy",
    "cross-origin-embedder-policy",
    "cross-origin-resource-policy",
}


# 80'i tutan öteki Nginx, README'deki iki örnekle. PassBox kapalıyken de açılabilmeli.
OUTER_NGINX = """
resolver 127.0.0.11 valid=10s;

# HTTPS'i o sağlıyor, PassBox arkasında.
server {
    listen 80 default_server;
    location / {
        set $passbox http://passbox:8080;
        proxy_pass $passbox;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}

# Alan adı yok: yalnızca IP adresine 80'den gelen istekleri iletiyor.
server {
    listen 80;
    server_name ~^[0-9.]+$;
    location / {
        set $passbox http://passbox;
        proxy_pass $passbox;
        proxy_set_header Host $host;
    }
}
"""


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class Response:
    def __init__(self, raw: http.client.HTTPResponse, certificate: dict | None) -> None:
        self.status = raw.status
        self.headers = [(name.lower(), value) for name, value in raw.getheaders()]
        self.body = raw.read()
        self.certificate = certificate

    def header(self, name: str) -> str | None:
        return dict(self.headers).get(name)


def send(port, path, method, body, headers, context, server_name) -> Response:
    """Adres bu bilgisayardan çözülemediği için bağlantı doğrudan 127.0.0.1'e kurulur."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    connection.connect()
    if context:
        connection.sock = context.wrap_socket(connection.sock, server_hostname=server_name)
    certificate = connection.sock.getpeercert() if context else None
    try:
        connection.request(method, path, body=body, headers=headers)
        return Response(connection.getresponse(), certificate)
    finally:
        connection.close()


def run(*command: str, env=None, check=True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        command, cwd=ROOT, env=env, capture_output=True, encoding="utf-8", errors="replace"
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"{' '.join(command)}\n{result.stdout}\n{result.stderr}")
    return result


class Stack:
    def __init__(self, workdir: Path) -> None:
        self.workdir = workdir
        self.address = DOMAIN
        self.http_port, self.https_port = free_port(), free_port()
        self.proxy_port, self.outer_port = free_port(), free_port()
        self.root_ca = workdir / "pebble-root.pem"
        self.files = ["docker-compose.yml", "docker-compose.test.yml"]
        # Kullanıcının kendi ayarları teste karışmasın.
        prefixes = ("PASSBOX_", "ACME_", "EMAIL_", "COMPOSE_")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(prefixes)} | {
            "PASSBOX_DOMAIN": DOMAIN,
            "PASSBOX_SECRETS_DIR": workdir.as_posix(),
            "PASSBOX_HTTP_PORT": f"127.0.0.1:{self.http_port}",
            "PASSBOX_HTTPS_PORT": f"127.0.0.1:{self.https_port}",
            "PASSBOX_PROXY_PORT": str(self.proxy_port),
            "PASSBOX_PROXY_NETWORK": OUTER,
        }

    def prepare(self) -> None:
        for name in ("django_secret_key", "postgres_password", "email_password"):
            (self.workdir / name).write_text(secrets.token_hex(32), encoding="ascii")
        (self.workdir / "empty.env").touch()
        # Pebble'ın kendi adresinin sertifikasını imzalayan, herkesin bildiği test CA'sı.
        container = run("docker", "create", PEBBLE_IMAGE).stdout.strip()
        try:
            target = self.workdir / "pebble-ca.pem"
            run("docker", "cp", f"{container}:/test/certs/pebble.minica.pem", str(target))
        finally:
            run("docker", "rm", container)
        for path in self.workdir.iterdir():
            path.chmod(0o644)

    def compose(self, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
        files = [part for name in self.files for part in ("-f", name)]
        env_file = str(self.workdir / "empty.env")
        command = ["docker", "compose", "-p", PROJECT, "--env-file", env_file, *files, *args]
        return run(*command, env=self.env, check=check)

    def up(self, *args: str) -> None:
        self.compose("up", "-d", "--wait", "--wait-timeout", "300", *args)

    def execute(self, service: str, *command: str) -> subprocess.CompletedProcess[str]:
        return self.compose("exec", "-T", service, *command, check=False)

    def containers(self) -> dict[str, dict]:
        lines = self.compose("ps", "--all", "--format", "json").stdout.splitlines()
        return {item["Service"]: item for item in map(json.loads, lines)}

    def published_ports(self) -> dict[str, set[tuple[str, int]]]:
        """Servis başına bilgisayara açılan portlar: (dinlenen adres, container portu)."""
        return {
            service: {
                (port["URL"], port["TargetPort"])
                for port in item["Publishers"] or []
                if port["PublishedPort"]
            }
            for service, item in self.containers().items()
        }

    def request(
        self,
        path: str,
        *,
        method="GET",
        body=None,
        headers=None,
        server_name: str | None = None,
        port: int | None = None,
        tls=True,
    ) -> Response:
        port = port or (self.https_port if tls else self.http_port)
        headers = {"Host": self.address} | (headers or {})
        context = self.tls_context() if tls else None
        return send(port, path, method, body, headers, context, server_name or self.address)

    def tls_context(self) -> ssl.SSLContext:
        return ssl.create_default_context(cafile=str(self.root_ca))

    def wait_for_certificate(self) -> Response:
        """Sertifika ilk açılışta birkaç saniye sonra gelir."""
        if not self.root_ca.exists():
            code = (
                "import ssl, urllib.request as r;"
                "print(r.urlopen('https://pebble:15000/roots/0',"
                " context=ssl._create_unverified_context()).read().decode())"
            )
            result = self.execute("worker", "python", "-c", code)
            assert result.returncode == 0, result.stderr
            self.root_ca.write_text(result.stdout, encoding="ascii")
        deadline = time.monotonic() + 90
        while True:
            try:
                return self.request(HEALTH)
            except OSError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(1)


def six_services_are_healthy(stack: Stack) -> None:
    health = {name: item["Health"] for name, item in stack.containers().items()}
    assert {name: health.get(name) for name in SERVICES} == dict.fromkeys(SERVICES, "healthy")


def production_publishes_only_80_and_443(stack: Stack) -> None:
    files = ("-f", "docker-compose.yml", "--env-file", str(stack.workdir / "empty.env"))
    env = {
        k: v for k, v in stack.env.items() if k not in ("PASSBOX_HTTP_PORT", "PASSBOX_HTTPS_PORT")
    }
    config = run("docker", "compose", *files, "config", "--format", "json", env=env)
    services = json.loads(config.stdout)["services"]
    ports = {
        (name, port["published"], port["target"])
        for name, service in services.items()
        for port in service.get("ports", [])
    }
    assert ports == {("nginx", "80", 80), ("nginx", "443", 443)}, ports


def running_containers_publish_nothing_else(stack: Stack) -> None:
    published = {name: ports for name, ports in stack.published_ports().items() if ports}
    assert published == {"nginx": {("127.0.0.1", 80), ("127.0.0.1", 443)}}, published


def only_worker_reaches_the_internet(stack: Stack) -> None:
    python = ("python", "-c", "import socket; socket.create_connection(('1.1.1.1', 443), 5)")
    bash = ("timeout", "5", "bash", "-c", "exec 3<>/dev/tcp/1.1.1.1/443")
    # Önce olumlu örnek: bilgisayarın kendisi çevrimdışıysa aşağıdaki retler bir şey kanıtlamaz.
    result = stack.execute("worker", *python)
    assert result.returncode == 0, f"worker internete çıkamıyor: {result.stderr}"
    for service, command in {"web": python, "beat": python, "db": bash, "redis": bash}.items():
        assert stack.execute(service, *command).returncode != 0, f"{service} internete çıkabiliyor"


def isolated_services_cannot_resolve_public_names(stack: Stack) -> None:
    lookup = ("python", "-c", "import socket; socket.getaddrinfo('example.com', 443)")
    assert stack.execute("worker", *lookup).returncode == 0
    for service in ("web", "beat"):
        assert stack.execute(service, *lookup).returncode != 0, f"{service} dış DNS'e ulaşıyor"


def worker_sends_the_test_email(stack: Stack) -> None:
    result = stack.execute("web", "python", "manage.py", "send_test_email", "admin@example.com")
    assert result.returncode == 0, result.stderr
    fetch = (
        "import urllib.request as r;"
        "print(r.urlopen('http://mailpit:8025/api/v1/messages').read().decode())"
    )
    deadline = time.monotonic() + 30
    while True:
        messages = json.loads(stack.execute("worker", "python", "-c", fetch).stdout)["messages"]
        if messages:
            break
        assert time.monotonic() < deadline, "e-posta 30 saniyede gelmedi"
        time.sleep(0.5)
    [mail] = messages
    assert mail["Subject"] == "PassBox test e-postası", mail
    assert mail["To"][0]["Address"] == "admin@example.com", mail
    assert mail["From"]["Address"] == f"passbox@{DOMAIN}", mail


def only_worker_has_the_smtp_password(stack: Stack) -> None:
    for service in ("web", "beat"):
        result = stack.execute(service, "test", "-e", "/run/secrets/email_password")
        assert result.returncode == 1, f"{service} SMTP parolasını görüyor"


def backend_does_not_run_as_root(stack: Stack) -> None:
    for service in ("web", "worker", "beat"):
        assert stack.execute(service, "id", "-u").stdout.strip() == "10001", service


def health_answers_over_https(stack: Stack) -> None:
    response = stack.request(HEALTH)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    assert response.header("cache-control") == "no-store"


def http_redirects_to_https(stack: Stack) -> None:
    response = stack.request("/giris?x=1", tls=False)
    target = f"https://{DOMAIN}:{stack.https_port}/giris?x=1"
    assert (response.status, response.header("location")) == (301, target)


def interface_is_served(stack: Stack) -> None:
    page = stack.request("/")
    assert (page.status, page.header("cache-control")) == (200, "no-cache")
    scripts = re.findall(r'src="(/assets/[^"]+\.js)"', page.body.decode())
    assert scripts, "index.html içinde derlenmiş betik yok"
    script = stack.request(scripts[0])
    assert script.status == 200
    assert "immutable" in (script.header("cache-control") or "")
    assert stack.request("/kasa/bir-sayfa").body == page.body, (
        "sayfa adresleri index.html'e gitmiyor"
    )
    assert stack.request("/assets/yok.js").status == 404
    assert stack.request("/api/v1/yok/").status == 404


def security_headers_appear_exactly_once(stack: Stack) -> None:
    for path in ("/", "/kasa", "/favicon.svg", "/assets/yok.js", HEALTH, "/api/v1/yok/"):
        names = [name for name, _value in stack.request(path).headers]
        wrong = {name: names.count(name) for name in SECURITY_HEADERS if names.count(name) != 1}
        assert not wrong, f"{path}: {wrong}"
    policy = stack.request("/").header("content-security-policy") or ""
    assert "unsafe-inline" not in policy
    assert "'unsafe-eval'" not in policy
    assert stack.request("/").header("server") == "nginx", "sürüm numarası görünüyor"


def unknown_hosts_are_refused(stack: Stack) -> None:
    # İkincisi bir IP: istemci IP'ye bağlanırken ad bildirmez, sertifika alan adını ele vermemeli.
    for name in ("baska.test", "203.0.113.10"):
        assert_no_certificate_for(stack, name)
    assert_closed_without_answer(stack, {"Host": "baska.test"}, tls=False)


def assert_no_certificate_for(stack: Stack, server_name: str) -> None:
    """Kendi sertifikasını yollayıp istemcinin reddetmesine bırakması da başarısızlıktır."""
    try:
        stack.request("/", server_name=server_name)
    except ssl.SSLCertVerificationError as error:
        raise AssertionError(f"{server_name} isteyene sertifika gösterildi") from error
    except ssl.SSLError:
        return
    raise AssertionError(f"{server_name} isteyen yanıt aldı")


def assert_closed_without_answer(stack: Stack, headers: dict[str, str], **options) -> None:
    try:
        stack.request("/", headers=headers, **options)
    except http.client.RemoteDisconnected:
        return
    raise AssertionError(f"{headers} yanıt aldı")


def oversized_requests_are_refused(stack: Stack) -> None:
    body = b"x" * (129 * 1024)
    try:
        status = stack.request(HEALTH, method="POST", body=body).status
    except ConnectionError:
        return  # Nginx yanıtı, gövdenin tamamını okumadan yollayıp bağlantıyı kapatabilir.
    assert status == 413, status


def client_cannot_forge_its_address(stack: Stack) -> None:
    stack.request("/sahte-adres?gizli=1", headers={"X-Forwarded-For": "203.0.113.9"})
    line = wait_for_log(stack, "/sahte-adres")
    assert "203.0.113.9" not in line, line
    assert "gizli" not in line, f"sorgu dizesi günlüğe yazıldı: {line}"


def certificate_survives_a_new_container(stack: Stack) -> None:
    before = stack.request(HEALTH).certificate
    stack.up("--force-recreate", "--no-deps", "nginx")
    after = stack.wait_for_certificate().certificate
    assert before and after
    assert before["serialNumber"] == after["serialNumber"], "yeni sertifika istendi"


def works_behind_another_proxy(stack: Stack) -> None:
    stack.files.append("docker-compose.proxy.yml")
    stack.up("--no-deps", "nginx")
    assert stack.published_ports()["nginx"] == {("127.0.0.1", 8080)}, stack.published_ports()

    def get(path, headers=None):
        return stack.request(path, headers=headers, port=stack.proxy_port, tls=False)

    response = get(HEALTH)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    # İlk adresi istemci uydurmuş, sonuncusunu dıştaki proxy eklemiş.
    get("/proxy-arkasi", {"X-Forwarded-For": "198.51.100.1, 203.0.113.7"})
    line = wait_for_log(stack, "/proxy-arkasi")
    assert line.split("| ", 1)[-1].startswith("203.0.113.7 "), line
    # Yönlendirme, dışarıdan ulaşılamayan http ve 8080'i adrese yazmamalı.
    assert get("/api").header("location") == "/api/", get("/api").headers
    assert_closed_without_answer(stack, {"Host": "baska.test"}, port=stack.proxy_port, tls=False)


def works_behind_a_proxy_container(stack: Stack) -> None:
    """Dıştaki proxy kendi ağında başka bir uygulamaya da hizmet ediyor olabilir."""
    config = stack.workdir / "outer.conf"
    config.write_text(OUTER_NGINX, encoding="utf-8")
    config.chmod(0o644)
    run("docker", "network", "create", OUTER)
    # Öteki uygulamanın servisi de web adında ve 8000 portunda. PassBox'un istekleri ona gitmemeli.
    decoy = ("--network-alias", "web", "passbox-backend", "python", "-m", "http.server", "8000")
    run("docker", "run", "-d", "--name", f"{OUTER}-web", "--network", OUTER, *decoy)
    volume = f"{config}:/etc/nginx/conf.d/default.conf:ro"
    publish = f"127.0.0.1:{stack.outer_port}:80"
    outer = ("-p", publish, "-v", volume, "nginx:1.30-alpine")
    run("docker", "run", "-d", "--name", f"{OUTER}-nginx", "--network", OUTER, *outer)

    def get(path):
        return stack.request(path, port=stack.outer_port, tls=False)

    assert get("/").status == 502, "PassBox yokken dıştaki Nginx ayakta kalmalı"
    stack.files.append("docker-compose.proxy-network.yml")
    stack.up("--no-deps", "nginx")
    deadline = time.monotonic() + 30
    while get("/").status != 200:
        assert time.monotonic() < deadline, "dıştaki Nginx PassBox'u bulamadı"
        time.sleep(1)
    answers = [get(HEALTH).status for _ in range(40)]
    assert answers == [200] * 40, f"{answers.count(200)}/40 istek PassBox'a gitti"


def works_without_a_domain(stack: Stack) -> None:
    """Adres bir IP, 80 başka bir Nginx'te: HTTPS'i PassBox kendi portunda sağlar."""
    outer = f"{OUTER}-nginx"
    public = f"{PROJECT}_public"
    run("docker", "network", "connect", public, outer)
    address = f'{{{{(index .NetworkSettings.Networks "{public}").IPAddress}}}}'
    stack.address = run("docker", "inspect", "-f", address, outer).stdout.strip()
    stack.env["PASSBOX_DOMAIN"] = stack.address
    stack.files.remove("docker-compose.proxy.yml")
    stack.up()

    # Pebble doğrulamayı IP'nin 80 portuna, yani öteki Nginx'e yollar. Sertifikayı Python denetler.
    response = stack.wait_for_certificate()
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    certificate = response.certificate
    assert certificate and certificate["subjectAltName"] == (("IP Address", stack.address),)
    start, end = (ssl.cert_time_to_seconds(certificate[key]) for key in ("notBefore", "notAfter"))
    assert end - start < 7 * 24 * 60 * 60, "kısa ömürlü sertifika gelmedi"
    # Pebble, profil istemeyene rastgele bir profil verir. Let's Encrypt ise IP'yi reddeder.
    config = stack.execute("nginx", "nginx", "-T").stdout
    assert "profile shortlived;" in config, "kısa ömürlü profil istenmiyor"

    redirect = stack.request("/giris?x=1", port=stack.outer_port, tls=False)
    target = f"https://{stack.address}:{stack.https_port}/giris?x=1"
    assert (redirect.status, redirect.header("location")) == (301, target)

    assert_no_certificate_for(stack, "baska.test")
    assert_closed_without_answer(stack, {"Host": "baska.test"})


def wait_for_log(stack: Stack, text: str) -> str:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        for line in stack.compose("logs", "nginx").stdout.splitlines():
            if text in line:
                return line
        time.sleep(0.3)
    raise AssertionError(f"nginx günlüğünde {text} yok")


CHECKS = {
    "altı servis de healthy": six_services_are_healthy,
    "asıl kurulum yalnızca 80 ve 443'ü açar": production_publishes_only_80_and_443,
    "çalışan container'lar başka port açmaz": running_containers_publish_nothing_else,
    "internete yalnızca worker çıkar": only_worker_reaches_the_internet,
    "web ve beat dış alan adlarını çözemez": isolated_services_cannot_resolve_public_names,
    "worker test e-postasını yollar": worker_sends_the_test_email,
    "SMTP parolasını yalnızca worker görür": only_worker_has_the_smtp_password,
    "backend root olarak çalışmaz": backend_does_not_run_as_root,
    "health HTTPS üzerinden 200 döner": health_answers_over_https,
    "HTTP, HTTPS'e yönlenir": http_redirects_to_https,
    "arayüz açılır": interface_is_served,
    "güvenlik başlıkları her yanıtta bir kez geçer": security_headers_appear_exactly_once,
    "bilinmeyen alan adları reddedilir": unknown_hosts_are_refused,
    "128 KB'ı aşan istek reddedilir": oversized_requests_are_refused,
    "istemci IP adresini uyduramaz, sorgu dizesi günlüğe yazılmaz": client_cannot_forge_its_address,
    "sertifika container yenilenince de kalır": certificate_survives_a_new_container,
    "başka bir proxy'nin arkasında çalışır": works_behind_another_proxy,
    "container olan bir proxy'nin arkasında çalışır": works_behind_a_proxy_container,
    "alan adı olmadan, IP adresiyle çalışır": works_without_a_domain,
}


def main() -> int:
    parser = argparse.ArgumentParser(description="PassBox yığın testi")
    parser.add_argument("--keep", action="store_true", help="yığını sonunda silme")
    keep = parser.parse_args().keep
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

    workdir = Path(tempfile.mkdtemp(prefix="passbox-smoke-"))
    stack = Stack(workdir)
    failed = []
    try:
        stack.prepare()
        print("Yığın kuruluyor...")
        started = time.monotonic()
        stack.up("--build")
        stack.wait_for_certificate()
        print(f"Hazır ({time.monotonic() - started:.0f} sn).\n")
        for name, check in CHECKS.items():
            try:
                check(stack)
            except (AssertionError, OSError, RuntimeError, http.client.HTTPException) as error:
                failed.append(name)
                print(f"KALDI  {name}\n       {type(error).__name__}: {error}")
            else:
                print(f"GEÇTİ  {name}")
    except (OSError, RuntimeError, AssertionError) as error:
        failed.append("kurulum")
        print(error)
    finally:
        if failed:
            print(stack.compose("ps", "--all", check=False).stdout)
            print(stack.compose("logs", "--tail", "40", check=False).stdout)
        if keep:
            print(f"Yığın açık: {PROJECT}, https portu {stack.https_port}, dosyalar {workdir}")
        else:
            run("docker", "rm", "-f", f"{OUTER}-nginx", f"{OUTER}-web", check=False)
            stack.compose("down", "--volumes", "--remove-orphans", check=False)
            run("docker", "network", "rm", OUTER, check=False)
            shutil.rmtree(workdir, ignore_errors=True)

    print()
    print(f"Kalan: {', '.join(failed)}" if failed else f"{len(CHECKS)} testin hepsi geçti.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
