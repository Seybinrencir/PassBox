"""The copies of the backups, in a bucket at Backblaze B2 or Cloudflare R2.

Both speak the S3 protocol, and the address of the bucket says which of the two it is.
"""

import logging
import re
from base64 import b64encode
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from hashlib import md5
from pathlib import Path
from typing import NamedTuple

import boto3
from boto3.exceptions import S3UploadFailedError
from boto3.s3.transfer import TransferConfig
from botocore import exceptions
from botocore.config import Config
from django.conf import settings

from .backups import BackupError, host_of, made_at, outdated, own_host
from .models import BackupRun

logger = logging.getLogger(__name__)
Problem = BackupRun.Problem
Provider = BackupRun.Storage

BUCKET = r"/(?P<bucket>[A-Za-z0-9-]{3,63})/?"
ADDRESSES = {
    Provider.B2: re.compile(
        r"(?P<endpoint>https://s3\.(?P<region>[a-z0-9-]+)\.backblazeb2\.com)" + BUCKET
    ),
    Provider.R2: re.compile(
        r"(?P<endpoint>https://[a-z0-9]+(\.(eu|us|fedramp))?\.r2\.cloudflarestorage\.com)" + BUCKET
    ),
}
WRONG_ADDRESS = (
    "BACKUP_STORAGE in .env must look like https://s3.eu-central-003.backblazeb2.com/bucket or "
    "https://<account ID>.r2.cloudflarestorage.com/bucket."
)
NO_KEY = "BACKUP_STORAGE_KEY_ID in .env and the file secrets/backup_storage_key need a value."
# In bytes. The two take no more than 5 GB at once.
PART = 100 * 1024 * 1024
TRANSFER = TransferConfig(multipart_threshold=PART, multipart_chunksize=PART, use_threads=False)


class Copy(NamedTuple):
    name: str
    size: int
    # Only B2 has versions. It hides a file that is deleted without one, and keeps charging for it.
    version: str | None
    # False for a version that B2 hides, and for the marker that hides it.
    visible: bool


class Storage:
    def __init__(self) -> None:
        matches = {p: a.fullmatch(settings.BACKUP_STORAGE) for p, a in ADDRESSES.items()}
        self.provider = next((provider for provider, match in matches.items() if match), None)
        if not self.provider:
            raise BackupError(Problem.STORAGE_SETTINGS, WRONG_ADDRESS)
        if not settings.BACKUP_STORAGE_KEY_ID or not settings.BACKUP_STORAGE_KEY:
            raise BackupError(Problem.STORAGE_SETTINGS, NO_KEY)
        address = matches[self.provider].groupdict()
        self.bucket = address["bucket"]
        self.client = boto3.client(
            "s3",
            endpoint_url=address["endpoint"],
            region_name=address.get("region", "auto"),
            aws_access_key_id=settings.BACKUP_STORAGE_KEY_ID,
            aws_secret_access_key=settings.BACKUP_STORAGE_KEY,
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path"},
                # The checksums that boto3 adds by default are newer than what the two understand.
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
                connect_timeout=10,
                retries={"mode": "standard", "max_attempts": 3},
            ),
        )
        for upload in ("PutObject", "UploadPart"):
            self.client.meta.events.register(f"before-call.s3.{upload}", add_md5)

    def copy(self, path: Path, now: datetime) -> Provider:
        """Copies the backup and deletes the old copies. Returns where it is."""
        with problems_named():
            self.client.upload_file(str(path), self.bucket, path.name, Config=TRANSFER)
            copies = list(self.copies())
        size = path.stat().st_size
        if not any(c.visible and (c.name, c.size) == (path.name, size) for c in copies):
            raise BackupError(Problem.STORAGE_FAILED, "The copy is not complete.")
        self.abort_unfinished()
        self.delete_old([copy for copy in copies if host_of(copy.name) == own_host()], now)
        return self.provider

    def copies(self) -> Iterator[Copy]:
        """Every backup in the bucket, also of other installations."""
        everything = {"Bucket": self.bucket, "Prefix": "passbox-"}
        if self.provider == Provider.B2:
            for page in self.client.get_paginator("list_object_versions").paginate(**everything):
                for found in page.get("Versions", []):
                    yield Copy(found["Key"], found["Size"], found["VersionId"], found["IsLatest"])
                for marker in page.get("DeleteMarkers", []):
                    yield Copy(marker["Key"], 0, marker["VersionId"], visible=False)
        else:
            for page in self.client.get_paginator("list_objects_v2").paginate(**everything):
                for found in page.get("Contents", []):
                    yield Copy(found["Key"], found["Size"], None, visible=True)

    def backups(self) -> dict[str, int]:
        """The names and sizes of the backups that can be downloaded."""
        with problems_named():
            return {c.name: c.size for c in self.copies() if c.visible and made_at(c.name)}

    def download(self, name: str, target: Path) -> None:
        with problems_named():
            self.client.download_file(self.bucket, name, str(target), Config=TRANSFER)

    def delete_old(self, copies: list[Copy], now: datetime) -> None:
        old = outdated((copy.name for copy in copies if copy.visible), now)
        refused = []
        with only_a_warning("The old backups could not be deleted"):
            for copy in copies:
                if not copy.visible or copy.name in old:
                    version = {"VersionId": copy.version} if copy.version else {}
                    try:
                        self.client.delete_object(Bucket=self.bucket, Key=copy.name, **version)
                    except exceptions.ClientError as error:
                        refused.append(error)
        if refused:
            # In one line, because a bucket that locks its files refuses some of them every day.
            logger.warning(
                "Old backups that the storage did not delete: %d. This is normal as long as the "
                "bucket locks them. The first answer: %s",
                len(refused),
                refused[0],
            )

    def abort_unfinished(self) -> None:
        """Both charge for the parts of an upload that was cut off, but do not list them."""
        with only_a_warning("Unfinished uploads could not be removed"):
            pages = self.client.get_paginator("list_multipart_uploads")
            for page in pages.paginate(Bucket=self.bucket, Prefix="passbox-"):
                for upload in page.get("Uploads", []):
                    if host_of(upload["Key"]) == own_host():
                        self.client.abort_multipart_upload(
                            Bucket=self.bucket, Key=upload["Key"], UploadId=upload["UploadId"]
                        )


def add_md5(params: dict, **_event) -> None:
    """B2 refuses an upload without this header if the bucket locks its files for some time."""
    body, digest = params["body"], md5(usedforsecurity=False)
    start = body.tell()
    while block := body.read(1024 * 1024):
        digest.update(block)
    body.seek(start)
    params["headers"]["Content-MD5"] = b64encode(digest.digest()).decode()


@contextmanager
def only_a_warning(what: str) -> Iterator[None]:
    """For what comes after the copy is complete."""
    try:
        yield
    except (exceptions.BotoCoreError, exceptions.ClientError) as error:
        logger.warning("%s: %s", what, error)


@contextmanager
def problems_named() -> Iterator[None]:
    try:
        yield
    except (exceptions.BotoCoreError, exceptions.ClientError, S3UploadFailedError) as error:
        raise BackupError(problem_of(error), str(error)) from error


def problem_of(error: BaseException | None) -> Problem:
    match error:
        case S3UploadFailedError():
            return problem_of(error.__context__)
        case exceptions.ConnectionError() | exceptions.HTTPClientError():
            return Problem.STORAGE_UNREACHABLE
        case exceptions.ClientError(response={"Error": {"Code": "NoSuchBucket"}}):
            return Problem.STORAGE_BUCKET
        case exceptions.ClientError(response={"ResponseMetadata": {"HTTPStatusCode": 401 | 403}}):
            return Problem.STORAGE_REFUSED
    return Problem.STORAGE_FAILED
