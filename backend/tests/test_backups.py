"""The daily backup: when it is made, what it consists of and which ones stay.

Small Python programs take the place of pg_dump and age, which not every computer has.
scripts/smoke_test.py makes and restores backups with the real ones.
"""

import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import psycopg
import pytest
from django.core.management import CommandError, call_command
from django.db import connection
from django.utils import timezone

from apps.instance import backups
from apps.instance.backups import LOCK, is_due, made_at, make_backup, outdated
from apps.instance.models import BackupRun
from apps.instance.tasks import cleanup, daily_backup

from .conftest import create_user

PUBLIC_KEY = "age1" + "q" * 58
NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
Problem = BackupRun.Problem
Status = BackupRun.Status


def program(code: str) -> tuple[str, ...]:
    return (sys.executable, "-c", f"import json, os, sys\n{code}")


DUMPS = program("sys.stdout.write('the database')")
ENCRYPTS = program("sys.stdout.write('encrypted ' + sys.stdin.read())")
FAILS = program("sys.stdin.close(); sys.stdout.write('half'); sys.exit('it does not work')")


@pytest.fixture
def folder(settings, tmp_path, monkeypatch) -> Path:
    """An installation whose backups are set up, but have no copy anywhere else."""
    settings.BACKUP_FOLDER = tmp_path
    settings.BACKUP_PUBLIC_KEY = PUBLIC_KEY
    settings.BACKUP_STORAGE = ""
    settings.PASSBOX_URL = "https://203.0.113.10:8443"
    monkeypatch.setattr(backups, "PG_DUMP", DUMPS)
    monkeypatch.setattr(backups, "AGE", ENCRYPTS)
    return tmp_path


def name(time: datetime, host: str = "203.0.113.10") -> str:
    return f"passbox-{host}-{time:%Y-%m-%dT%H-%M-%SZ}.dump.age"


def files(folder: Path) -> list[str]:
    return sorted(path.name for path in folder.iterdir())


# Which backups stay


@pytest.mark.parametrize(
    "file",
    [
        "passbox-203.0.113.10-2020-01-01T02-05-00Z.dump",
        "passbox-203.0.113.10-2020-01-01T02-05-00Z.dump.age.partial",
        "passbox-203.0.113.10-2020-13-41T02-05-00Z.dump.age",
        "passbox-2020-01-01T02-05-00Z.dump.age",
        "../passbox-203.0.113.10-2020-01-01T02-05-00Z.dump.age",
        "holiday.jpg",
    ],
)
def test_a_file_that_is_not_a_backup_is_left_alone(file):
    newer = [name(NOW - timedelta(days=days)) for days in range(60)]
    assert made_at(file) is None
    assert file not in outdated([file, *newer], NOW)


def test_keeps_seven_days_and_four_weeks():
    kept: set[str] = set()
    for days in range(60):
        now = datetime(2026, 11, 1, 2, 5, tzinfo=UTC) + timedelta(days=days)
        kept.add(name(now))
        kept -= outdated(kept, now)
    dates = sorted(made_at(file).date().isoformat() for file in kept)
    # The last day is Wednesday, December 30. The Sundays are the newest ones of their weeks.
    assert dates == [
        *("2026-12-13", "2026-12-20"),
        *(f"2026-12-{day}" for day in (24, 25, 26, 27, 28, 29, 30)),
    ]


def test_days_without_a_backup_do_not_count():
    # All of the same week, from Monday to Sunday.
    old = [name(datetime(2026, 3, day, 2, 5, tzinfo=UTC)) for day in range(2, 9)]
    # The server was off for months. Its old backups must not all go with the first new one.
    assert outdated([*old, name(NOW)], NOW) == {old[0]}


def test_every_backup_of_the_last_two_days_stays():
    before_the_update = name(NOW - timedelta(minutes=30))
    hourly = [name(NOW - timedelta(hours=hours)) for hours in range(1, 47)]
    assert outdated([name(NOW), before_the_update, *hourly], NOW) == set()
    assert outdated([name(NOW - timedelta(hours=50)), name(NOW - timedelta(hours=51))], NOW) == {
        name(NOW - timedelta(hours=51))
    }


# When a backup is made


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("last", "now", "due"),
    [
        (None, "2026-12-22T00:05", True),
        ("2026-12-22T02:05", "2026-12-22T03:05", False),
        ("2026-12-22T02:05", "2026-12-23T01:05", False),
        ("2026-12-22T02:05", "2026-12-23T02:05", True),
        # The one of the day before was missed, for example because the server was off.
        ("2026-12-21T01:05", "2026-12-22T00:05", True),
        # Made by hand, shortly before the day of the backups starts.
        ("2026-12-22T01:59", "2026-12-22T02:05", True),
    ],
)
def test_one_backup_is_due_every_day(last, now, due):
    def time(text: str) -> datetime:
        return datetime.fromisoformat(text).replace(tzinfo=UTC)

    if last:
        BackupRun.objects.create(started_at=time(last), status=Status.SUCCEEDED)
    # These do not count.
    BackupRun.objects.create(started_at=time(now), status=Status.FAILED)
    BackupRun.objects.create(started_at=time(now), status=Status.RUNNING)
    assert is_due(time(now)) is due


@pytest.mark.django_db
def test_makes_none_without_a_key_or_an_account(folder, settings):
    daily_backup()
    assert not BackupRun.objects.exists(), (
        "an empty installation can be one that waits for a restore"
    )
    create_user("ahmet@example.com")
    settings.BACKUP_PUBLIC_KEY = ""
    daily_backup()
    assert not BackupRun.objects.exists()
    assert files(folder) == []


@pytest.mark.django_db
def test_makes_one_a_day(folder):
    create_user("ahmet@example.com")
    daily_backup()
    daily_backup()
    assert BackupRun.objects.count() == 1
    assert len(files(folder)) == 1


@pytest.mark.django_db
def test_after_a_failed_copy_only_the_copy_is_made_again(folder, settings):
    create_user("ahmet@example.com")
    settings.BACKUP_STORAGE = "https://example.com/bucket"
    daily_backup()
    daily_backup()
    first, second = BackupRun.objects.order_by("id")
    assert first.problem == second.problem == Problem.STORAGE_SETTINGS
    assert files(folder) == [first.name] == [second.name]


@pytest.mark.django_db
def test_not_two_at_the_same_time(folder):
    database = connection.settings_dict
    other = psycopg.connect(
        host=database["HOST"],
        port=database["PORT"],
        dbname=database["NAME"],
        user=database["USER"],
        password=database["PASSWORD"],
    )
    with other:
        other.execute("SELECT pg_advisory_lock(%s)", [LOCK])
        assert make_backup() is None
        with pytest.raises(CommandError, match="Another backup is being made"):
            call_command("make_backup")
    assert not BackupRun.objects.exists()
    assert make_backup().status == Status.SUCCEEDED


# What a backup consists of


@pytest.mark.django_db
@pytest.mark.parametrize("key", ["AGE-SECRET-KEY-1" + "Q" * 58, "ssh-ed25519 AAAA", "age1q; rm"])
def test_refuses_a_wrong_public_key_without_repeating_it(folder, settings, caplog, key):
    settings.BACKUP_PUBLIC_KEY = key
    run = make_backup()
    assert (run.status, run.problem) == (Status.FAILED, Problem.PUBLIC_KEY)
    assert key not in caplog.text + run.detail
    assert files(folder) == []


@pytest.mark.django_db
@pytest.mark.parametrize("broken", ["PG_DUMP", "AGE"])
def test_leaves_no_half_backup_behind(folder, monkeypatch, broken):
    old = name(NOW - timedelta(days=400))
    (folder / old).write_text("old")
    monkeypatch.setattr(backups, broken, FAILS)
    run = make_backup()
    assert (run.status, run.problem) == (Status.FAILED, Problem.DUMP_FAILED)
    assert "it does not work" in run.detail
    assert (run.name, run.size_bytes, run.copied_to) == ("", None, "")
    assert files(folder) == [old], "an old backup goes only after a new one is complete"


@pytest.mark.django_db
def test_does_not_fill_the_disk(folder, monkeypatch):
    # PostgreSQL would stop, and the vaults could not be changed any more.
    monkeypatch.setattr(
        backups.shutil, "disk_usage", lambda _folder: SimpleNamespace(free=400 * 1024 * 1024)
    )
    run = make_backup()
    assert (run.status, run.problem) == (Status.FAILED, Problem.DISK_FULL)
    assert run.detail.startswith("400 MB are free")
    assert files(folder) == []


@pytest.mark.django_db
def test_a_backup_that_was_cut_off_is_a_failed_one(folder):
    cut_off = BackupRun.objects.create(started_at=NOW)
    (folder / f"{name(NOW)}.partial").write_text("half")
    run = make_backup()
    cut_off.refresh_from_db()
    assert (cut_off.status, cut_off.problem) == (Status.FAILED, Problem.INTERRUPTED)
    assert files(folder) == [run.name]


@pytest.mark.django_db
def test_encrypts_the_database_without_the_sessions(folder, monkeypatch, tmp_path_factory):
    seen = tmp_path_factory.mktemp("seen") / "seen.json"
    monkeypatch.setattr(
        backups,
        "PG_DUMP",
        program(
            f"seen = open({str(seen)!r}, 'w')\n"
            "seen.write(json.dumps([sys.argv[1:], os.environ['PGPASSWORD']]))\n"
            "sys.stdout.write('the database')"
        ),
    )
    run = make_backup()
    assert (run.status, run.problem, run.copied_to) == (Status.SUCCEEDED, "", "")
    assert run.finished_at >= run.started_at
    assert files(folder) == [run.name] == [name(run.started_at)]
    content = (folder / run.name).read_text()
    assert content == "encrypted the database"
    assert run.size_bytes == len(content)

    options, password = json.loads(seen.read_text())
    assert {option for option in options if option.startswith("--exclude")} == {
        # A closed session would be open again after a restore.
        "--exclude-table-data=django_session",
        "--exclude-table-data=security_usersession",
        "--exclude-table-data=instance_backuprun",
    }
    # Everyone on the server can see the options of a program.
    assert password == connection.settings_dict["PASSWORD"]
    assert not any("password=" in option for option in options)


@pytest.mark.django_db
def test_deletes_the_old_ones_on_the_server(folder):
    now = timezone.now()
    for days in range(1, 40):
        (folder / name(now - timedelta(days=days))).write_text("old")
    (folder / "holiday.jpg").write_text("not a backup")
    run = make_backup()
    left = files(folder)
    assert run.name in left
    assert "holiday.jpg" in left
    # Seven days, and between two and four weeks more, depending on the day of the week.
    assert 9 <= len(left) - 1 <= 11


# What the admin hears about it


@pytest.mark.django_db
def test_the_command_says_what_happened(folder, settings, monkeypatch, capsys):
    call_command("make_backup")
    lines = capsys.readouterr().out.splitlines()
    assert lines == [
        f"Backup made: {files(folder)[0]} (22 bytes)",
        "It is only on this server, and would be lost together with it.",
    ]

    settings.BACKUP_STORAGE = "https://example.com/bucket"
    with pytest.raises(CommandError, match="settings of the storage are wrong") as wrong:
        call_command("make_backup")
    assert "backblazeb2.com/bucket" in str(wrong.value)
    assert capsys.readouterr().out.startswith("Backup made: ")

    monkeypatch.setattr(backups, "PG_DUMP", FAILS)
    with pytest.raises(CommandError, match=r"could not be saved\. it does not work"):
        call_command("make_backup")


@pytest.mark.django_db
def test_forgets_the_runs_after_180_days():
    now = timezone.now()
    for days in (181, 179):
        BackupRun.objects.create(started_at=now - timedelta(days=days))
    cleanup()
    [run] = BackupRun.objects.all()
    assert run.started_at == now - timedelta(days=179)
