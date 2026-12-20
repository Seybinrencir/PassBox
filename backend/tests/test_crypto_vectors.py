"""docs/crypto.md'deki test değerlerini tarayıcıdan bağımsız bir uygulamayla yeniden hesaplar.

Arayüzün testleri de aynı bloğu okur. İkisi de geçiyorsa hash-wasm ile argon2-cffi aynı anahtarı
veriyordur.
"""

import hmac
import json
import re
import unicodedata
from pathlib import Path

import pytest
from argon2.low_level import Type, hash_secret_raw

DOCUMENT = Path(__file__).parents[2] / "docs" / "crypto.md"


@pytest.fixture(scope="module")
def vectors() -> dict:
    [block] = re.findall(r"```json\n(.*?)\n```", DOCUMENT.read_text(encoding="utf-8"), re.DOTALL)
    return json.loads(block)


def hkdf(secret: str, label: str, length: int = 32) -> str:
    """RFC 5869. Salt boş; 32 bayta kadar tek blok yeter."""
    key = hmac.digest(b"", bytes.fromhex(secret), "sha256")
    return hmac.digest(key, label.encode() + b"\x01", "sha256")[:length].hex()


@pytest.mark.parametrize("spelling", ["nfc", "nfd"])
def test_argon2id_gives_the_documented_master_key(vectors, spelling):
    expected = vectors["master_password"]
    params = expected["kdf_params"]
    password = unicodedata.normalize("NFKC", expected[spelling]).encode()
    assert password.hex() == expected["nfkc_utf8"]
    master_key = hash_secret_raw(
        password,
        bytes.fromhex(expected["kdf_salt"]),
        time_cost=params["iterations"],
        memory_cost=params["memory_kib"],
        parallelism=params["parallelism"],
        hash_len=32,
        type=Type.ID,
    )
    assert master_key.hex() == expected["master_key"]


def test_hkdf_gives_the_documented_keys(vectors):
    master, recovery = vectors["master_password"], vectors["recovery_key"]
    assert hkdf(master["master_key"], "passbox/master/auth/v1") == master["auth_key"]
    assert hkdf(master["master_key"], "passbox/master/kek/v1") == master["kek"]
    assert hkdf(recovery["bytes"], "passbox/recovery/auth/v1") == recovery["auth_key"]
    assert hkdf(recovery["bytes"], "passbox/recovery/kek/v1") == recovery["kek"]
    assert hkdf(recovery["bytes"], "passbox/recovery/check/v1", 3) == recovery["check"]
