#!/usr/bin/env python3
"""PassBox'u gerçek container'larla kurar ve altyapının bitiş testlerini koşar.

Let's Encrypt'in yerinde Pebble, SMTP sunucusunun yerinde Mailpit çalışır. Kendi proje adını, boş
portları ve geçici bir klasörü kullanır; var olan bir PassBox kurulumuna dokunmaz.

    python scripts/smoke_test.py          testleri koşar, sonunda kurduğu her şeyi siler
    python scripts/smoke_test.py --keep   incelemek için açık bırakır
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.request
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "passbox-smoke"
# docker-compose.test.yml, nginx'e bu adresi ve adı verir.
IP = "10.213.77.10"
DOMAIN = "passbox.test"
PEBBLE_IMAGE = "ghcr.io/letsencrypt/pebble:2.10.3"
HEALTH = "/api/v1/health/"
SERVICES = {"nginx", "web", "worker", "beat", "db", "redis"}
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


def run(*command: str, env: dict | None = None, check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(
        command, cwd=ROOT, env=env, capture_output=True, encoding="utf-8", errors="replace"
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"{' '.join(command)}\n{result.stdout}\n{result.stderr}")
    return result


def wait_for(condition: Callable[[], object], what: str, timeout: float = 30):
    """Koşul sağlanınca hemen döner; bağlantı hatasını henüz hazır olmamak sayar."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            if result := condition():
                return result
            error = None
        except (OSError, http.client.HTTPException) as caught:
            error = caught
        if time.monotonic() > deadline:
            raise AssertionError(f"{timeout:.0f} saniyede olmadı: {what} ({error})")
        time.sleep(0.2)


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def posix_shell() -> str:
    """Windows'ta sh, Git ile birlikte gelir ama çoğu zaman PATH'te değildir."""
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
    def __init__(self, workdir: Path) -> None:
        self.workdir = workdir
        self.files = ["docker-compose.yml", "docker-compose.test.yml"]
        self.https_port = free_port()
        self.proxy_port = free_port()
        # Geliştiricinin kendi ayarları teste karışmasın.
        prefixes = ("PASSBOX_", "ACME_", "EMAIL_", "COMPOSE_")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(prefixes)} | {
            "SMOKE_DIR": workdir.as_posix(),
            "PASSBOX_SECRETS_DIR": (workdir / "secrets").as_posix(),
            # setup.sh'nin yazdığı portu yalnızca bu bilgisayara açar.
            "PASSBOX_HTTPS_PORT": f"127.0.0.1:{self.https_port}",
            "PASSBOX_PROXY_PORT": str(self.proxy_port),
            "PASSBOX_HOST": IP,
            "PASSBOX_TLS": "own",
        }
        self.cafile = workdir / "ca.pem"
        self.certificate_before: dict | None = None

    @property
    def host(self) -> str:
        return self.env["PASSBOX_HOST"]

    @property
    def url(self) -> str:
        return f"https://{self.host}:{self.https_port}"

    def prepare(self) -> None:
        """README'deki ilk adımı, kopyalanmış bir klasörde gerçek betikle uygular."""
        (self.workdir / "scripts").mkdir()
        shutil.copy(ROOT / "scripts" / "setup.sh", self.workdir / "scripts")
        shutil.copy(ROOT / ".env.example", self.workdir)
        setup = (self.workdir / "scripts" / "setup.sh").as_posix()
        run(posix_shell(), setup, IP, str(self.https_port))
        # Pebble'ın kendi adresini imzalayan, herkesin bildiği test CA'sı.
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

    def up(self, *args: str) -> None:
        self.compose("up", "-d", "--wait", "--wait-timeout", "240", *args)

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
        """Adres bu bilgisayardan ulaşılır değildir; bağlantı 127.0.0.1'e kurulur, sertifika asıl
        adrese göre denetlenir."""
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

    def nginx_log(self, text: str) -> str:
        def find() -> str | None:
            lines = self.compose("logs", "--no-log-prefix", "nginx").stdout.splitlines()
            return next((line for line in lines if text in line), None)

        return wait_for(find, f"nginx günlüğünde {text}", 10)


# Kurulum biçimleri


def install_with_own_certificate(stack: Stack) -> None:
    stack.up("--build")
    ca = stack.execute("nginx", "cat", f"/var/lib/passbox/own/{IP}/ca.crt")
    assert ca.returncode == 0, ca.stderr
    stack.cafile.write_text(ca.stdout, encoding="ascii")


def recreate_nginx(stack: Stack) -> None:
    stack.certificate_before = stack.request().certificate
    stack.up("--force-recreate", "--no-deps", "nginx")


def switch_to_letsencrypt(stack: Stack) -> None:
    insecure = ssl.create_default_context()
    insecure.check_hostname, insecure.verify_mode = False, ssl.CERT_NONE

    def pebble(port: int, path: str) -> str:
        url = f"https://127.0.0.1:{stack.published('pebble', port)}{path}"
        with urllib.request.urlopen(url, timeout=5, context=insecure) as response:
            return response.read().decode()

    # nginx-acme başarısız ilk denemeden sonra uzun süre bekler, önce Pebble hazır olmalı.
    wait_for(lambda: pebble(14000, "/dir"), "Pebble'ın açılması")
    stack.cafile.write_text(pebble(15000, "/roots/0"), encoding="ascii")
    stack.env["PASSBOX_TLS"] = "letsencrypt"
    stack.up("--no-deps", "nginx")


def switch_to_domain(stack: Stack) -> None:
    stack.env["PASSBOX_HOST"] = DOMAIN
    stack.up()


def move_behind_a_proxy(stack: Stack) -> None:
    stack.files.append("docker-compose.proxy.yml")
    stack.up("--no-deps", "nginx")


# Denetimler; adları docstring'lerinin ilk satırıdır


def all_services_are_healthy(stack: Stack) -> None:
    """altı servis de healthy"""
    health = {name: item["Health"] for name, item in stack.containers().items()}
    assert {name: health.get(name) for name in SERVICES} == dict.fromkeys(SERVICES, "healthy")


def only_nginx_publishes_ports(stack: Stack) -> None:
    """dışarıya yalnızca nginx'in 80 ve 443'ü açılır"""
    published = {
        (service, port["TargetPort"])
        for service, item in stack.containers().items()
        for port in item["Publishers"] or []
        if port["PublishedPort"] and service in SERVICES
    }
    assert published == {("nginx", 80), ("nginx", 443)}, published
    # Test dosyası ve boş portlar olmadan, kurulumun kendisi.
    command = ("docker", "compose", "--env-file", str(ROOT / ".env.example"))
    config = run(*command, "-f", "docker-compose.yml", "config", "--format", "json")
    ports = {
        (service, port["published"], port["target"])
        for service, item in json.loads(config.stdout)["services"].items()
        for port in item.get("ports", [])
    }
    assert ports == {("nginx", "80", 80), ("nginx", "443", 443)}, ports


def only_worker_and_nginx_reach_the_internet(stack: Stack) -> None:
    """web, beat, db ve redis internete çıkamaz"""
    python = ("python", "-c", "import socket; socket.create_connection(('1.1.1.1', 443), 5)")
    bash = ("timeout", "5", "bash", "-c", "exec 3<>/dev/tcp/1.1.1.1/443")
    lookup = ("python", "-c", "import socket; socket.getaddrinfo('example.com', 443)")
    # Önce olumlu örnekler: bilgisayar çevrimdışıysa aşağıdaki retler bir şey kanıtlamaz.
    for command in (python, lookup):
        result = stack.execute("worker", *command)
        assert result.returncode == 0, f"worker internete çıkamıyor: {result.stderr}"
    attempts = [("web", python), ("web", lookup), ("beat", python), ("beat", lookup)]
    for service, command in [*attempts, ("db", bash), ("redis", bash)]:
        assert stack.execute(service, *command).returncode != 0, f"{service}: {command[-1]}"


def worker_sends_the_test_email(stack: Stack) -> None:
    """worker test e-postasını yollar"""
    result = stack.execute("web", "python", "manage.py", "send_test_email", "admin@example.com")
    assert result.returncode == 0, result.stderr
    url = f"http://127.0.0.1:{stack.published('mailpit', 8025)}/api/v1/messages"
    with urllib.request.urlopen(url, timeout=10) as response:
        [mail] = json.load(response)["messages"]
    assert mail["To"][0]["Address"] == "admin@example.com", mail
    assert mail["From"]["Address"] == "passbox@example.com", mail


def only_worker_sees_the_smtp_password(stack: Stack) -> None:
    """SMTP parolasını yalnızca worker görür"""
    path = "/run/secrets/email_password"
    assert stack.execute("worker", "test", "-e", path).returncode == 0
    for service in ("web", "beat", "nginx"):
        assert stack.execute(service, "test", "-e", path).returncode == 1, service


def backend_does_not_run_as_root(stack: Stack) -> None:
    """backend root olarak çalışmaz"""
    for service in ("web", "worker", "beat"):
        assert stack.execute(service, "id", "-u").stdout.strip() == "10001", service


def health_answers_over_https(stack: Stack) -> None:
    """/api/v1/health/ güvenilen bir sertifikayla 200 döner"""
    response = stack.request(HEALTH)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    assert response.header("cache-control") == "no-store"


def http_leads_to_https(stack: Stack) -> None:
    """http:// ile gelen HTTPS'e yönlenir, yanlışlıkla HTTPS portuna gelse de"""
    for port in (stack.published("nginx", 80), stack.https_port):
        response = stack.request("/giris?x=1", port=port, tls=False)
        answer = (response.status, response.header("location"))
        assert answer == (301, f"{stack.url}/giris?x=1"), answer


def interface_is_served(stack: Stack) -> None:
    """arayüz açılır"""
    page = stack.request("/")
    assert (page.status, page.header("cache-control")) == (200, "no-cache")
    [script] = re.findall(r'src="(/assets/[^"]+\.js)"', page.body.decode())
    asset = stack.request(script)
    assert asset.status == 200
    assert "immutable" in (asset.header("cache-control") or "")
    assert stack.request("/kasa/bir-sayfa").body == page.body, "sayfa adresi index.html'e gitmiyor"
    assert stack.request("/assets/yok.js").status == 404
    assert stack.request("/api/v1/yok/").status == 404


def security_headers_are_present_once(stack: Stack) -> None:
    """güvenlik başlıkları her yanıtta bir kez geçer"""
    for path in ("/", "/favicon.svg", "/assets/yok.js", HEALTH, "/api/v1/yok/"):
        names = [name for name, _value in stack.request(path).headers]
        wrong = {name: names.count(name) for name in SECURITY_HEADERS if names.count(name) != 1}
        assert not wrong, f"{path}: {wrong}"
    policy = stack.request("/").header("content-security-policy") or ""
    assert "unsafe-inline" not in policy
    assert "'unsafe-eval'" not in policy
    assert stack.request("/").header("server") == "nginx", "sürüm numarası görünüyor"


def hsts_is_sent(stack: Stack) -> None:
    """HSTS başlığı gönderilir"""
    for path in ("/", HEALTH):
        assert stack.request(path).header("strict-transport-security") == "max-age=31536000", path


def hsts_is_not_sent(stack: Stack) -> None:
    """kendi sertifikasında HSTS gönderilmez"""
    assert stack.request("/").header("strict-transport-security") is None


def other_hosts_are_refused(stack: Stack) -> None:
    """başka bir adres için gelen istek reddedilir"""
    for path in ("/", HEALTH):
        assert stack.request(path, host="baska.test").status == 421, path


def oversized_requests_are_refused(stack: Stack) -> None:
    """128 KB'ı aşan istek reddedilir"""
    try:
        status = stack.request(HEALTH, method="POST", body=b"x" * (129 * 1024)).status
    except ConnectionError:
        return  # Nginx yanıtı, gövdenin tamamını okumadan yollayıp bağlantıyı kapatabilir.
    assert status == 413, status


def log_hides_queries_and_forged_addresses(stack: Stack) -> None:
    """istemci adresini uyduramaz, sorgu dizesi günlüğe yazılmaz"""
    stack.request("/gunluk-denemesi?gizli=1", headers={"X-Forwarded-For": "203.0.113.9"})
    line = stack.nginx_log("/gunluk-denemesi")
    assert "203.0.113.9" not in line, line
    assert "gizli" not in line, line


def own_certificate_fits_every_device(stack: Stack) -> None:
    """kendi sertifikası Windows ve Apple'ın kurallarına uyar"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("IP Address", IP),), certificate
    # Windows, IP sertifikasının konu alanındaki metni alan adı sayıp CA'nın kısıtına takar.
    assert certificate["subject"] == (), certificate
    assert lifetime(certificate) <= 825 * DAY, certificate


def own_ca_cannot_vouch_for_other_sites(_stack: Stack) -> None:
    """PassBox'un CA'sı başka bir adres için sertifika imzalayamaz"""
    script = """
        set -e
        /docker-entrypoint.d/17-own-certificate.sh > /dev/null
        cd "/var/lib/passbox/own/$PASSBOX_HOST"
        openssl verify -x509_strict -CAfile ca.crt server.crt
        for name in DNS:bank.example IP:198.51.100.7 IP:2001:db8::1; do
            openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 1 \
                -CA ca.crt -CAkey ca.key -subj /CN=PassBox -addext "subjectAltName=$name" \
                -keyout other.key -out other.crt 2> /dev/null
            openssl verify -CAfile ca.crt other.crt 2>&1 | grep -q 'subtree violation' ||
                { echo "$name kabul edildi"; exit 1; }
        done
    """
    for host in (IP, DOMAIN):
        settings = ("-e", "PASSBOX_TLS=own", "-e", f"PASSBOX_HOST={host}")
        shell = ("--entrypoint", "sh", "passbox-nginx", "-c", script)
        run("docker", "run", "--rm", *settings, *shell)


def certificate_is_kept(stack: Stack) -> None:
    """container yenilenince sertifika aynı kalır"""
    before, after = stack.certificate_before, stack.request().certificate
    assert before, "önceki sertifika okunamadı"
    assert after, "yeni sertifika okunamadı"
    assert before["serialNumber"] == after["serialNumber"], "yeni sertifika istendi"


def letsencrypt_gives_a_short_lived_ip_certificate(stack: Stack) -> None:
    """Let's Encrypt, IP adresine kısa ömürlü sertifika verir"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("IP Address", IP),), certificate
    assert lifetime(certificate) < 7 * DAY, certificate
    # Pebble, profil istemeyene de bir profil seçer. Gerçek Let's Encrypt ise IP'yi reddeder.
    assert "profile shortlived;" in stack.execute("nginx", "nginx", "-T").stdout


def letsencrypt_gives_a_domain_certificate(stack: Stack) -> None:
    """Let's Encrypt, alan adına sertifika verir"""
    certificate = stack.request().certificate
    assert certificate
    assert certificate["subjectAltName"] == (("DNS", DOMAIN),), certificate


def proxy_mode_listens_only_on_localhost(stack: Stack) -> None:
    """proxy kipinde yalnızca 127.0.0.1:8080 açılır"""
    ports = {
        (port["URL"], port["TargetPort"])
        for port in stack.containers()["nginx"]["Publishers"]
        if port["PublishedPort"]
    }
    assert ports == {("127.0.0.1", 8080)}, ports


def proxy_mode_answers(stack: Stack) -> None:
    """proxy kipinde PassBox yanıt verir, başka adresi reddeder"""
    response = stack.request(HEALTH, port=stack.proxy_port, tls=False)
    assert (response.status, json.loads(response.body)) == (200, {"status": "ok"})
    assert response.header("strict-transport-security") == "max-age=31536000"
    other = stack.request(host="baska.test", port=stack.proxy_port, tls=False)
    assert other.status == 421, other.status
    # Nginx'in eklediği yönlendirme, dışarıdan ulaşılamayan http ve 8080'i adrese yazmamalı.
    slash = stack.request("/api", port=stack.proxy_port, tls=False)
    assert slash.header("location") == "/api/", slash.headers


def proxy_mode_trusts_only_the_last_address(stack: Stack) -> None:
    """proxy kipinde istemci adresini yalnızca dıştaki proxy belirler"""
    forged = {"X-Forwarded-For": "198.51.100.1, 203.0.113.7"}
    stack.request("/proxy-denemesi", headers=forged, port=stack.proxy_port, tls=False)
    line = stack.nginx_log("/proxy-denemesi")
    assert line.startswith("203.0.113.7 "), line


def lifetime(certificate: dict) -> float:
    start, end = (ssl.cert_time_to_seconds(certificate[key]) for key in ("notBefore", "notAfter"))
    return end - start


Step = Callable[[Stack], None]
# Her kurulum biçimine sırayla geçilir. Denetimler bir şeyi değiştirmediği için aynı anda koşar.
STAGES: list[tuple[str, Step, list[Step]]] = [
    (
        "IP adresi, PassBox'un kendi sertifikası",
        install_with_own_certificate,
        [
            all_services_are_healthy,
            only_nginx_publishes_ports,
            only_worker_and_nginx_reach_the_internet,
            worker_sends_the_test_email,
            only_worker_sees_the_smtp_password,
            backend_does_not_run_as_root,
            health_answers_over_https,
            http_leads_to_https,
            interface_is_served,
            security_headers_are_present_once,
            hsts_is_not_sent,
            other_hosts_are_refused,
            oversized_requests_are_refused,
            log_hides_queries_and_forged_addresses,
            own_certificate_fits_every_device,
            own_ca_cannot_vouch_for_other_sites,
        ],
    ),
    ("nginx container'ı yenilendi", recreate_nginx, [certificate_is_kept]),
    (
        "IP adresi, Let's Encrypt",
        switch_to_letsencrypt,
        [
            letsencrypt_gives_a_short_lived_ip_certificate,
            health_answers_over_https,
            http_leads_to_https,
            hsts_is_sent,
        ],
    ),
    ("nginx container'ı yenilendi", recreate_nginx, [certificate_is_kept]),
    (
        "alan adı, Let's Encrypt",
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
        "başka bir proxy'nin arkasında",
        move_behind_a_proxy,
        [
            proxy_mode_listens_only_on_localhost,
            proxy_mode_answers,
            proxy_mode_trusts_only_the_last_address,
        ],
    ),
]


def run_stages(stack: Stack) -> tuple[int, list[str]]:
    passed, failed = 0, []
    expected = (AssertionError, OSError, RuntimeError, ValueError, http.client.HTTPException)
    for title, enter, checks in STAGES:
        started = time.monotonic()
        enter(stack)
        print(f"\n{title} ({time.monotonic() - started:.0f} sn)")
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = [(check, pool.submit(check, stack)) for check in checks]
        for check, result in results:
            name = (check.__doc__ or check.__name__).splitlines()[0]
            try:
                result.result()
            except expected as error:
                failed.append(f"{title}: {name}")
                print(f"  KALDI  {name}\n         {type(error).__name__}: {error}")
            else:
                passed += 1
                print(f"  GEÇTİ  {name}")
    return passed, failed


def main() -> int:
    parser = argparse.ArgumentParser(description="PassBox yığın testi")
    parser.add_argument("--keep", action="store_true", help="yığını sonunda silme")
    keep = parser.parse_args().keep
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

    workdir = Path(tempfile.mkdtemp(prefix="passbox-smoke-"))
    stack = Stack(workdir)
    passed, failed = 0, []
    try:
        stack.prepare()
        passed, failed = run_stages(stack)
    except (AssertionError, OSError, RuntimeError) as error:
        failed.append("kurulum")
        print(f"\nKurulum tamamlanamadı: {error}")
    finally:
        if failed:
            print(stack.compose("ps", "--all", check=False).stdout)
            print(stack.compose("logs", "--tail", "40", check=False).stdout)
        if keep:
            print(f"\nAçık bırakıldı: {stack.url}, proje {PROJECT}, dosyalar {workdir}")
        else:
            stack.compose("down", "--volumes", "--remove-orphans", check=False)
            shutil.rmtree(workdir, ignore_errors=True)

    print(f"\nKalan: {'; '.join(failed)}" if failed else f"\n{passed} denetimin hepsi geçti.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
