"""A restore replaces everything or nothing.

Small Python programs take the place of age, pg_restore and psql. The one for psql writes down what
it gets. scripts/smoke_test.py restores a real backup.
"""

import io
import json
import sys
from pathlib import Path

import pytest
from django.core.management import CommandError, call_command

from apps.instance import restore as restoring
from apps.instance.restore import available
from apps.instance.storage import Storage

from .test_backups import FAILS, folder, name, program  # noqa: F401, folder is a fixture
from .test_backups import NOW as MADE_AT

PRIVATE_KEY = "AGE-SECRET-KEY-1" + "Q" * 58
BACKUP = name(MADE_AT)


@pytest.fixture
def database(folder, monkeypatch) -> Path:  # noqa: F811
    """What psql got, and in which order."""
    seen = folder / "seen.json"
    psql = f"""
text = sys.stdin.read()
open({str(seen)!r}, 'w').write(json.dumps([text, sys.argv[1:]]))
"""
    monkeypatch.setattr(restoring, "PSQL", program(psql))
    monkeypatch.setattr(restoring, "PG_RESTORE", program("print('-- SQL of', sys.stdin.read())"))
    opens = f"""
if sys.stdin.read() != {PRIVATE_KEY!r}:
    sys.exit('age: error: no identity matched any of the recipients')
sys.stdout.write(open(sys.argv[-1]).read())
"""
    monkeypatch.setattr(restoring, "AGE", program(opens))
    (folder / BACKUP).write_text("the backup")
    return seen


def restore(monkeypatch, file: str = BACKUP, key: str = PRIVATE_KEY) -> None:
    monkeypatch.setattr(sys, "stdin", io.StringIO(f"{key}\n"))
    call_command("restore_backup", file)


def was_committed(database: Path) -> bool:
    return "COMMIT" in json.loads(database.read_text())[0]


@pytest.mark.parametrize("key", ["", "age1" + "q" * 58, PRIVATE_KEY.lower(), f"{PRIVATE_KEY} x"])
def test_refuses_what_is_not_a_private_key(database, monkeypatch, key):
    with pytest.raises(CommandError, match="This is not a private key") as refused:
        restore(monkeypatch, key=key)
    assert not key or key not in str(refused.value)
    assert not database.exists(), "the database was not touched"


def test_a_wrong_private_key_changes_nothing(database, monkeypatch):
    other = "AGE-SECRET-KEY-1" + "P" * 58
    with pytest.raises(CommandError, match=r"Nothing was changed\..*does not belong") as refused:
        restore(monkeypatch, key=other)
    assert other not in str(refused.value)
    assert not was_committed(database)


@pytest.mark.parametrize("broken", ["AGE", "PG_RESTORE"])
def test_a_damaged_backup_changes_nothing(database, monkeypatch, broken):
    """psql gets a part of it and cannot tell that the rest is missing."""
    monkeypatch.setattr(restoring, broken, FAILS)
    with pytest.raises(CommandError, match=r"Nothing was changed\..*it does not work"):
        restore(monkeypatch)
    assert not was_committed(database)


@pytest.mark.parametrize(
    ("message", "answer"),
    [
        ("ERROR:  canceling statement due to lock timeout", "PassBox is still running"),
        ("ERROR:  invalid byte sequence", "could not be restored. ERROR:  invalid byte sequence"),
    ],
)
def test_says_why_the_database_refused(database, monkeypatch, message, answer):
    # It ends at once, while the others still write to it.
    monkeypatch.setattr(restoring, "PSQL", program(f"sys.exit({message!r})"))
    with pytest.raises(CommandError, match=answer):
        restore(monkeypatch)


@pytest.mark.parametrize("file", ["../seen.json", "seen.json", f"../{BACKUP}", f"{BACKUP}.partial"])
def test_restores_only_backups(database, monkeypatch, file):
    with pytest.raises(CommandError, match="not the name of a backup"):
        restore(monkeypatch, file)


def test_replaces_the_whole_database_at_once(database, monkeypatch, capsys):
    restore(monkeypatch)
    text, options = json.loads(database.read_text())
    lines = [line for line in text.splitlines() if line]
    assert lines[0] == "BEGIN;"
    # Also a table that is not in the backup goes, and no user can be in the way of it.
    assert lines[1:5] == [
        "SET LOCAL client_min_messages = warning;",
        "SET LOCAL lock_timeout = '15s';",
        "DROP SCHEMA public CASCADE;",
        "CREATE SCHEMA public AUTHORIZATION pg_database_owner;",
    ]
    assert lines[5:] == ["-- SQL of the backup", "COMMIT;"]
    assert "--set=ON_ERROR_STOP=1" in options
    assert capsys.readouterr().out == f"Restored: {BACKUP}\n"


def test_downloads_a_backup_that_is_only_in_the_storage(database, folder, settings, monkeypatch):  # noqa: F811
    settings.BACKUP_STORAGE = "https://s3.eu-central-003.backblazeb2.com/my-backups"
    settings.BACKUP_STORAGE_KEY_ID = settings.BACKUP_STORAGE_KEY = "key"
    other = name(MADE_AT, host="198.51.100.7")
    monkeypatch.setattr(Storage, "backups", lambda _self: {BACKUP: 10, other: 2048})
    assert available() == {
        BACKUP: {"this server": 10, "Backblaze B2": 10},
        other: {"Backblaze B2": 2048},
    }

    def download(_self, file, target):
        assert file == other
        target.write_text("the other backup")

    monkeypatch.setattr(Storage, "download", download)
    restore(monkeypatch, other)
    assert "-- SQL of the other backup" in json.loads(database.read_text())[0]
    assert (folder / other).is_file()
    assert not list(folder.glob("*.partial"))


def test_lists_the_backups(database, capsys):
    call_command("list_backups")
    assert capsys.readouterr().out == f"{BACKUP}  10 bytes  this server\n"


def test_says_that_a_backup_does_not_exist(database, monkeypatch):
    with pytest.raises(CommandError, match="There is no backup with this name"):
        restore(monkeypatch, name(MADE_AT, host="198.51.100.7"))
