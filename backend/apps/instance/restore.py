"""Replaces the whole database with a backup, or changes nothing at all."""

import re
import subprocess
import tempfile
from contextlib import suppress
from pathlib import Path
from typing import BinaryIO

from django.conf import settings

from .backups import AGE, database_options, local_backups, made_at

PG_RESTORE = ("pg_restore",)
PSQL = ("psql",)
# The restored tables take the place of the whole schema, also of tables that are not in the backup.
# While PassBox runs, it holds locks on them; the restore gives up then instead of waiting forever.
BEFORE = b"""
BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL lock_timeout = '15s';
DROP SCHEMA public CASCADE;
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
"""


class RestoreError(Exception):
    pass


def available() -> dict[str, dict[str, int]]:
    """The size of every backup in each of the places where it is, the newest one first."""
    places = {"this server": {path.name: path.stat().st_size for path in local_backups()}}
    if settings.BACKUP_STORAGE:
        from .storage import Storage

        storage = Storage()
        places[storage.provider.label] = storage.backups()
    names = {name for sizes in places.values() for name in sizes}
    return {
        name: {place: sizes[name] for place, sizes in places.items() if name in sizes}
        for name in sorted(names, key=made_at, reverse=True)
    }


def fetch(name: str) -> Path:
    """The backup on this server. A backup that is only in the storage is downloaded first."""
    path = settings.BACKUP_FOLDER / name
    if not made_at(name):
        raise RestoreError(f"This is not the name of a backup: {name}")
    if not path.is_file():
        if not settings.BACKUP_STORAGE:
            raise RestoreError(f"There is no backup with this name: {name}")
        from .storage import Storage

        partial = path.with_name(f"{name}.partial")
        try:
            Storage().download(name, partial)
            partial.replace(path)
        finally:
            partial.unlink(missing_ok=True)
    return path


def restore(path: Path, private_key: str) -> None:
    # The programs could repeat what they do not understand in their messages.
    if not re.fullmatch(r"AGE-SECRET-KEY-1[0-9A-Z]+", private_key):
        raise RestoreError("This is not a private key. It starts with AGE-SECRET-KEY-1.")
    options, environment = database_options()
    with tempfile.TemporaryFile() as opening_errors, tempfile.TemporaryFile() as errors:
        writing = subprocess.Popen(
            [*PSQL, "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", *options],
            env=environment,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=errors,
        )
        complete = False
        # psql closes the pipe when it gives up. It says why in `errors`.
        with suppress(OSError):
            writing.stdin.write(BEFORE)
            writing.stdin.flush()
            complete = pour(path, private_key, writing.stdin, opening_errors, errors)
            # A file that ends too early looks complete to psql, only the programs before it notice.
            # Without COMMIT, PostgreSQL undoes everything as soon as psql ends.
            if complete:
                writing.stdin.write(b"COMMIT;\n")
        with suppress(OSError):
            writing.stdin.close()
        if writing.wait() or not complete:
            raise RestoreError(reason(text_of(opening_errors), text_of(errors)))


def pour(
    path: Path, private_key: str, target: BinaryIO, opening_errors: BinaryIO, errors: BinaryIO
) -> bool:
    """Writes the content of the backup as SQL. Returns whether all of it is there."""
    opening = subprocess.Popen(
        [*AGE, "--decrypt", "--identity=-", str(path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=opening_errors,
    )
    reading = subprocess.Popen(
        [*PG_RESTORE, "--no-owner", "--no-privileges", "--file=-"],
        stdin=opening.stdout,
        stdout=target,
        stderr=errors,
    )
    opening.stdout.close()
    # Not as an option: everyone on the server can read the options of a running program.
    with suppress(OSError), opening.stdin as pipe:
        pipe.write(private_key.encode())
    return not opening.wait() | reading.wait()


def text_of(file: BinaryIO) -> str:
    file.seek(0)
    return file.read().decode(errors="replace").strip()


def reason(opening: str, restoring: str) -> str:
    if "no identity matched" in opening:
        return "The private key does not belong to this backup."
    if "lock timeout" in restoring:
        return "PassBox is still running. Stop web, worker and beat first."
    return f"The backup could not be restored. {opening or restoring}"
