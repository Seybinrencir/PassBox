"""Makes the backups of the database, and keeps the newest ones.

The server has only the public key of `age`. A backup opens only with the private key, which
scripts/backup.sh shows once and which stays with the admin.
"""

import logging
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.sessions.models import Session
from django.db import connection
from django.template.defaultfilters import filesizeformat
from django.utils import timezone

from apps.security.models import UserSession

from .models import BackupRun

logger = logging.getLogger(__name__)
Problem = BackupRun.Problem
Status = BackupRun.Status

PG_DUMP = ("pg_dump",)
AGE = ("age",)
# A session that was closed after the backup must not come back with it. The list of the runs
# belongs to this server; the running one would stay in it for good.
WITHOUT_DATA = (Session, UserSession, BackupRun)

# The address keeps installations with the same bucket apart.
NAME = re.compile(r"passbox-([a-z0-9.-]+)-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ)\.dump\.age")
TIME = "%Y-%m-%dT%H-%M-%SZ"
# The day of the backups starts at 02:00 UTC.
DAY_STARTS = timedelta(hours=2)
KEEP_ALL = timedelta(days=2)
KEEP_DAYS = 7
KEEP_WEEKS = 4
# PostgreSQL stops when the disk is full, so a backup must never fill it.
DISK_RESERVE = 500 * 1024 * 1024
# The panel warns if there was no new backup for this long.
LATE = timedelta(days=2)
# Any number that nothing else in PassBox locks.
LOCK = 7_261_002


class BackupError(Exception):
    def __init__(self, problem: Problem, detail: str = "") -> None:
        super().__init__(f"{problem.label} {detail}".strip())
        self.problem = problem
        self.detail = detail


def own_host() -> str:
    return urlsplit(settings.PASSBOX_URL).hostname or ""


def host_of(name: str) -> str | None:
    match = NAME.fullmatch(name)
    return match and match[1]


def made_at(name: str) -> datetime | None:
    """None if the file is not a backup of PassBox."""
    match = NAME.fullmatch(name)
    try:
        return match and datetime.strptime(match[2], TIME).replace(tzinfo=UTC)
    except ValueError:
        return None


def outdated(names: Iterable[str], now: datetime) -> set[str]:
    """The backups that may go. Days and weeks without a backup do not count: a server that was off
    for a month would otherwise lose all its old ones with the first new one."""
    times = {name: time for name in names if (time := made_at(name))}
    newest_first = sorted(times, key=times.__getitem__, reverse=True)
    kept = {name for name in newest_first if times[name] > now - KEEP_ALL}
    for period, number in ((datetime.date, KEEP_DAYS), (iso_week, KEEP_WEEKS)):
        newest_of = {}
        for name in newest_first:
            newest_of.setdefault(period(times[name]), name)
        kept |= set(list(newest_of.values())[:number])
    return set(times) - kept


def iso_week(time: datetime) -> tuple[int, int]:
    return time.isocalendar()[:2]


def start_of_day(now: datetime) -> datetime:
    midnight = (now - DAY_STARTS).replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight + DAY_STARTS


def is_due(now: datetime) -> bool:
    """Whether the backup of the day is still missing."""
    done = BackupRun.objects.filter(status=Status.SUCCEEDED, started_at__gte=start_of_day(now))
    return not done.exists()


def make_backup(*, since: datetime | None = None) -> BackupRun | None:
    """Returns how it went, or None if another backup is being made right now.

    A backup that was made after `since` is not made again but only copied, for example because the
    storage did not answer an hour ago.
    """
    with lock() as locked:
        if not locked:
            return None
        # Nobody else is making one, so these were cut off, for example by a restart.
        BackupRun.objects.filter(status=Status.RUNNING).update(
            status=Status.FAILED, problem=Problem.INTERRUPTED
        )
        run = BackupRun.objects.create()
        try:
            path = newest_since(since) if since else None
            path = path or save(run.started_at)
            run.name, run.size_bytes = path.name, path.stat().st_size
            if settings.BACKUP_STORAGE:
                # boto3 is large, and only worker ever needs it.
                from .storage import Storage

                run.copied_to = Storage().copy(path, run.started_at)
        except BackupError as error:
            run.status, run.problem = Status.FAILED, error.problem
            run.detail = error.detail[:500]
            logger.warning("The backup failed: %s", error)
        else:
            run.status = Status.SUCCEEDED
            logger.info("Backup made: %s, %d bytes", run.name, run.size_bytes)
        run.finished_at = timezone.now()
        run.save()
        return run


@contextmanager
def lock() -> Iterator[bool]:
    """PostgreSQL gives the lock back by itself if this process dies."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(%s)", [LOCK])
        [locked] = cursor.fetchone()
        try:
            yield locked
        finally:
            if locked:
                cursor.execute("SELECT pg_advisory_unlock(%s)", [LOCK])


def local_backups() -> list[Path]:
    return [path for path in settings.BACKUP_FOLDER.iterdir() if made_at(path.name)]


def newest_since(since: datetime) -> Path | None:
    recent = [path for path in local_backups() if made_at(path.name) >= since]
    return max(recent, key=lambda path: made_at(path.name), default=None)


def save(now: datetime) -> Path:
    """Saves the database to an encrypted file. A file with its real name is always complete."""
    if not re.fullmatch(r"age1[0-9a-z]+", settings.BACKUP_PUBLIC_KEY):
        # Without the value: it could be the private key, by mistake.
        raise BackupError(Problem.PUBLIC_KEY)
    path = settings.BACKUP_FOLDER / f"passbox-{own_host()}-{now.strftime(TIME)}.dump.age"
    partial = path.with_name(f"{path.name}.partial")
    try:
        for leftover in path.parent.glob("*.partial"):
            leftover.unlink()
        check_disk()
        dump(partial)
        partial.replace(path)
        for name in outdated((old.name for old in local_backups()), now):
            path.with_name(name).unlink()
    except OSError as error:
        raise BackupError(Problem.DUMP_FAILED, str(error)) from error
    finally:
        partial.unlink(missing_ok=True)
    return path


def check_disk() -> None:
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_database_size(current_database())")
        [size] = cursor.fetchone()
    needed = 2 * size + DISK_RESERVE
    free = shutil.disk_usage(settings.BACKUP_FOLDER).free
    if free < needed:
        detail = f"{free >> 20} MB are free, a backup needs {needed >> 20} MB."
        raise BackupError(Problem.DISK_FULL, detail)


def database_options() -> tuple[list[str], dict[str, str]]:
    """How the programs of PostgreSQL reach the database: their options and their environment."""
    database = connection.settings_dict
    options = [
        f"--host={database['HOST']}",
        f"--port={database['PORT']}",
        f"--username={database['USER']}",
        f"--dbname={database['NAME']}",
        "--no-password",
    ]
    # Everyone on the server can read the options of a running program, but not its environment.
    return options, {**os.environ, "PGPASSWORD": database["PASSWORD"]}


def dump(target: Path) -> None:
    """pg_dump writes straight into age, so the unencrypted data never reaches the disk."""
    options, environment = database_options()
    without_data = [f"--exclude-table-data={model._meta.db_table}" for model in WITHOUT_DATA]
    # The files of a program that "docker compose exec" starts belong to everybody otherwise.
    target.touch(0o600, exist_ok=False)
    with tempfile.TemporaryFile() as errors, target.open("wb") as file:
        dumping = subprocess.Popen(
            [*PG_DUMP, "--format=custom", *without_data, *options],
            env=environment,
            stdout=subprocess.PIPE,
            stderr=errors,
        )
        encrypting = subprocess.Popen(
            [*AGE, "--encrypt", f"--recipient={settings.BACKUP_PUBLIC_KEY}"],
            stdin=dumping.stdout,
            stdout=file,
            stderr=errors,
        )
        # Only age reads from it now. If age ends early, pg_dump notices and does not wait forever.
        dumping.stdout.close()
        if encrypting.wait() | dumping.wait():
            errors.seek(0)
            raise BackupError(Problem.DUMP_FAILED, errors.read().decode(errors="replace").strip())
        os.fsync(file.fileno())


def readable(size: int) -> str:
    """For the terminal, where the no-break space of Django can look odd."""
    return filesizeformat(size).replace("\xa0", " ")


def backup_status() -> dict:
    """What the panel says about the backups."""
    ended = BackupRun.objects.exclude(status=Status.RUNNING).order_by("-id")
    newest = ended.first()
    last = ended.filter(status=Status.SUCCEEDED).first()
    return {
        "set_up": bool(settings.BACKUP_PUBLIC_KEY),
        "last": last
        and {
            "made_at": made_at(last.name),
            "size": last.size_bytes,
            "copied_to": last.copied_to or None,
        },
        "late": bool(last) and timezone.now() - made_at(last.name) > LATE,
        "problem": {"code": newest.problem, "detail": newest.detail, "at": newest.started_at}
        if newest and newest.status == Status.FAILED
        else None,
    }
