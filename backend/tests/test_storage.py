"""The copies of the backups at Backblaze B2 and Cloudflare R2.

The answers of the two are written down here. scripts/smoke_test.py uses a real S3 server instead.
"""

from base64 import b64encode
from collections.abc import Iterator
from datetime import timedelta
from hashlib import md5
from io import BytesIO
from pathlib import Path

import pytest
from botocore import exceptions
from botocore.awsrequest import AWSResponse
from botocore.stub import ANY, Stubber
from django.utils import timezone
from urllib3 import HTTPResponse

from apps.instance.backups import BackupError, make_backup
from apps.instance.models import BackupRun
from apps.instance.storage import Storage, problem_of

from .test_backups import folder, name  # noqa: F401, folder is a fixture

B2 = "https://s3.eu-central-003.backblazeb2.com/my-backups"
R2 = "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/my-backups"
Problem = BackupRun.Problem
NOW = timezone.now().replace(microsecond=0)
BUCKET = {"Bucket": "my-backups"}
LISTED = {**BUCKET, "Prefix": "passbox-"}


@pytest.fixture(autouse=True)
def key(settings) -> None:
    settings.BACKUP_STORAGE_KEY_ID = "key-id"
    settings.BACKUP_STORAGE_KEY = "the-secret-key"
    settings.PASSBOX_URL = "https://203.0.113.10:8443"


@pytest.fixture
def backup(tmp_path) -> Path:
    path = tmp_path / name(NOW)
    path.write_bytes(b"encrypted")
    return path


@pytest.fixture
def answers(settings, request) -> Iterator[tuple[Storage, Stubber]]:
    """The storage at one of the two, and what it is going to answer."""
    settings.BACKUP_STORAGE = request.param
    storage = Storage()
    with Stubber(storage.client) as stubber:
        yield storage, stubber
        stubber.assert_no_pending_responses()


at_b2 = pytest.mark.parametrize("answers", [B2], indirect=True)
at_r2 = pytest.mark.parametrize("answers", [R2], indirect=True)


def takes(stubber: Stubber, file: str) -> None:
    # The key must not be sent, it only signs. Neither may there be a checksum that B2 refuses.
    stubber.add_response("put_object", {}, {**BUCKET, "Key": file, "Body": ANY})


def deletes(stubber: Stubber, file: str, **version: str) -> None:
    stubber.add_response("delete_object", {}, {**BUCKET, "Key": file, **version})


def nothing_unfinished(stubber: Stubber) -> None:
    stubber.add_response("list_multipart_uploads", {}, LISTED)


@pytest.mark.parametrize(
    "address",
    [
        "http://s3.eu-central-003.backblazeb2.com/my-backups",
        "https://s3.eu-central-003.backblazeb2.com",
        "https://s3.eu-central-003.backblazeb2.com/",
        "https://s3.eu-central-003.backblazeb2.com/my-backups/folder",
        "https://s3.eu-central-003.backblazeb2.com.evil.example/my-backups",
        "https://evil.example/s3.eu-central-003.backblazeb2.com/my-backups",
        "https://user:password@s3.eu-central-003.backblazeb2.com/my-backups",
        "https://s3.amazonaws.com/my-backups",
        "https://pub-0123456789abcdef.r2.dev/my-backups",
        "https://[/my-backups",
        "my-backups",
    ],
)
def test_refuses_any_other_address(settings, address):
    settings.BACKUP_STORAGE = address
    with pytest.raises(BackupError) as refused:
        Storage()
    assert refused.value.problem == Problem.STORAGE_SETTINGS


@pytest.mark.parametrize("missing", ["BACKUP_STORAGE_KEY_ID", "BACKUP_STORAGE_KEY"])
def test_refuses_a_storage_without_a_key(settings, missing):
    settings.BACKUP_STORAGE = B2
    setattr(settings, missing, "")
    with pytest.raises(BackupError, match="need a value") as refused:
        Storage()
    assert "the-secret-key" not in str(refused.value)


@pytest.mark.parametrize(
    ("address", "provider", "region"),
    [
        (B2, "b2", "eu-central-003"),
        (f"{B2}/", "b2", "eu-central-003"),
        (R2, "r2", "auto"),
        (R2.replace(".r2.", ".eu.r2."), "r2", "auto"),
    ],
)
def test_the_address_says_which_one_it_is(settings, address, provider, region):
    settings.BACKUP_STORAGE = address
    storage = Storage()
    assert storage.provider == provider
    assert storage.bucket == "my-backups"
    assert storage.client.meta.region_name == region
    assert f"{storage.client.meta.endpoint_url}/my-backups" == address.rstrip("/")


@at_b2
def test_b2_forgets_the_old_ones_for_good(answers, backup):
    """B2 only hides a file that is deleted without its version, and goes on charging for it."""
    storage, stubber = answers
    week = name(NOW - timedelta(days=9))
    old, older = (name(NOW - timedelta(days=9, hours=hours)) for hours in (1, 2))
    hidden = name(NOW - timedelta(days=80))
    of_another = name(NOW - timedelta(days=300), host="198.51.100.7")
    takes(stubber, backup.name)
    stubber.add_response(
        "list_object_versions",
        {
            "Versions": [
                {"Key": backup.name, "Size": 9, "VersionId": "v1", "IsLatest": True},
                {"Key": week, "Size": 9, "VersionId": "v2", "IsLatest": True},
                {"Key": old, "Size": 9, "VersionId": "v3", "IsLatest": True},
            ],
            "IsTruncated": True,
            "NextKeyMarker": old,
            "NextVersionIdMarker": "v3",
        },
        LISTED,
    )
    stubber.add_response(
        "list_object_versions",
        {
            "Versions": [
                {"Key": older, "Size": 9, "VersionId": "v4", "IsLatest": True},
                {"Key": hidden, "Size": 9, "VersionId": "v5", "IsLatest": False},
                {"Key": of_another, "Size": 9, "VersionId": "v6", "IsLatest": True},
                {"Key": of_another, "Size": 9, "VersionId": "v7", "IsLatest": False},
                {"Key": "passbox-notes.txt", "Size": 9, "VersionId": "v8", "IsLatest": False},
            ],
            "DeleteMarkers": [{"Key": hidden, "VersionId": "v9", "IsLatest": True}],
        },
        {**LISTED, "KeyMarker": old, "VersionIdMarker": "v3"},
    )
    nothing_unfinished(stubber)
    # `old` and `older` can fall on the day before `week`, which then is a day of its own.
    gone = [file for file in (old, older) if file not in kept_with(week, old, older)]
    for file, version in [(old, "v3"), (older, "v4")]:
        if file in gone:
            deletes(stubber, file, VersionId=version)
    deletes(stubber, hidden, VersionId="v5")
    deletes(stubber, hidden, VersionId="v9")
    assert storage.copy(backup, NOW) == "b2"


def kept_with(*names: str) -> set[str]:
    from apps.instance.backups import outdated

    return set(names) - outdated([name(NOW), *names], NOW)


@at_r2
def test_r2_deletes_by_name(answers, backup):
    storage, stubber = answers
    days = [name(NOW - timedelta(days=days)) for days in range(1, 60)]
    of_another = name(NOW - timedelta(days=300), host="198.51.100.7")
    everything = [backup.name, *days, of_another, "passbox-notes.txt"]
    takes(stubber, backup.name)
    stubber.add_response(
        "list_objects_v2", {"Contents": [{"Key": key, "Size": 9} for key in everything]}, LISTED
    )
    nothing_unfinished(stubber)
    gone = [file for file in days if file not in kept_with(*days)]
    assert len(gone) >= 48
    for file in gone:
        deletes(stubber, file)
    assert storage.copy(backup, NOW) == "r2"


@at_r2
@pytest.mark.parametrize("listed", [[], [("other", 9)], [("own", 8)]])
def test_a_copy_that_is_not_complete_deletes_nothing(answers, backup, listed):
    storage, stubber = answers
    takes(stubber, backup.name)
    contents = [{"Key": backup.name if key == "own" else key, "Size": size} for key, size in listed]
    old = [{"Key": name(NOW - timedelta(days=days)), "Size": 9} for days in range(5, 60)]
    stubber.add_response("list_objects_v2", {"Contents": [*contents, *old]}, LISTED)
    with pytest.raises(BackupError, match="not complete"):
        storage.copy(backup, NOW)


@pytest.mark.parametrize("address", [B2, R2])
@pytest.mark.parametrize(
    ("upload", "part"), [("put_object", {}), ("upload_part", {"UploadId": "1", "PartNumber": 1})]
)
def test_sends_the_checksum_that_a_bucket_with_a_lock_needs(
    settings, backup, address, upload, part
):
    settings.BACKUP_STORAGE = address
    client = Storage().client
    sent = []

    def answer(request, **_event) -> AWSResponse:
        sent.append((request.headers["Content-MD5"], request.body.read()))
        nothing = HTTPResponse(BytesIO(), preload_content=False)
        return AWSResponse(request.url, 403, {}, nothing)

    client.meta.events.register("before-send.s3", answer)
    with backup.open("rb") as body, pytest.raises(exceptions.ClientError):
        getattr(client, upload)(**BUCKET, Key=backup.name, Body=body, **part)
    checksum = b64encode(md5(b"encrypted", usedforsecurity=False).digest())
    assert sent == [(checksum, b"encrypted")]


@at_r2
def test_a_copy_that_is_locked_stays(answers, backup, caplog):
    """The lock keeps somebody who breaks into the server from deleting the backups."""
    storage, stubber = answers
    days = [name(NOW - timedelta(days=days)) for days in range(1, 60)]
    old = [file for file in days if file not in kept_with(*days)]
    takes(stubber, backup.name)
    files = [{"Key": key, "Size": 9} for key in (backup.name, *days)]
    stubber.add_response("list_objects_v2", {"Contents": files}, LISTED)
    nothing_unfinished(stubber)
    for _file in old:
        stubber.add_client_error("delete_object", "ObjectLockedByBucketPolicy")
    assert storage.copy(backup, NOW) == "r2"
    [record] = caplog.records
    assert f"Old backups that the storage did not delete: {len(old)}." in record.message
    assert "ObjectLockedByBucketPolicy" in record.message


@at_b2
def test_a_key_that_may_not_delete_is_enough(answers, backup, caplog):
    storage, stubber = answers
    old = name(NOW - timedelta(days=80))
    takes(stubber, backup.name)
    versions = [
        {"Key": backup.name, "Size": 9, "VersionId": "v1", "IsLatest": True},
        {"Key": old, "Size": 9, "VersionId": "v2", "IsLatest": False},
    ]
    stubber.add_response("list_object_versions", {"Versions": versions}, LISTED)
    stubber.add_client_error("list_multipart_uploads", "AccessDenied", http_status_code=403)
    stubber.add_client_error("delete_object", "AccessDenied", http_status_code=403)
    assert storage.copy(backup, NOW) == "b2"
    assert "Old backups that the storage did not delete: 1." in caplog.text
    assert "Unfinished uploads could not be removed" in caplog.text


@at_r2
def test_removes_uploads_that_were_cut_off(answers, backup):
    storage, stubber = answers
    takes(stubber, backup.name)
    contents = [{"Key": backup.name, "Size": 9}]
    stubber.add_response("list_objects_v2", {"Contents": contents}, LISTED)
    cut_off = name(NOW - timedelta(days=1))
    uploads = [
        {"Key": cut_off, "UploadId": "u1"},
        # Another installation may be uploading right now.
        {"Key": name(NOW, host="198.51.100.7"), "UploadId": "u2"},
    ]
    stubber.add_response("list_multipart_uploads", {"Uploads": uploads}, LISTED)
    stubber.add_response("abort_multipart_upload", {}, {**BUCKET, "Key": cut_off, "UploadId": "u1"})
    assert storage.copy(backup, NOW) == "r2"


@at_b2
@pytest.mark.parametrize(
    ("code", "status", "problem"),
    [
        ("InvalidAccessKeyId", 403, Problem.STORAGE_REFUSED),
        ("SignatureDoesNotMatch", 403, Problem.STORAGE_REFUSED),
        ("Unauthorized", 401, Problem.STORAGE_REFUSED),
        ("NoSuchBucket", 404, Problem.STORAGE_BUCKET),
        ("InternalError", 500, Problem.STORAGE_FAILED),
    ],
)
def test_names_what_the_storage_answers(answers, backup, code, status, problem):
    storage, stubber = answers
    message = "in the words of the storage"
    stubber.add_client_error("put_object", code, message, http_status_code=status)
    with pytest.raises(BackupError) as failed:
        storage.copy(backup, NOW)
    assert failed.value.problem == problem
    assert message in failed.value.detail


@pytest.mark.parametrize(
    "error",
    [
        exceptions.EndpointConnectionError(endpoint_url=B2),
        exceptions.ConnectTimeoutError(endpoint_url=B2),
        exceptions.ReadTimeoutError(endpoint_url=B2),
        exceptions.ConnectionClosedError(endpoint_url=B2),
        exceptions.SSLError(endpoint_url=B2, error="certificate has expired"),
    ],
)
def test_names_a_storage_that_does_not_answer(error):
    assert problem_of(error) == Problem.STORAGE_UNREACHABLE


@pytest.mark.django_db
def test_a_backup_without_a_copy_is_a_failed_one(folder, settings, monkeypatch):  # noqa: F811
    settings.BACKUP_STORAGE = B2

    def refuse(self, path, now):
        raise BackupError(Problem.STORAGE_REFUSED, "x" * 600)

    monkeypatch.setattr(Storage, "copy", refuse)
    run = make_backup()
    run.refresh_from_db()
    assert (run.status, run.problem) == ("failed", Problem.STORAGE_REFUSED)
    assert (run.copied_to, len(run.detail)) == ("", 500)
    # The one on the server is complete all the same.
    assert [path.name for path in folder.iterdir()] == [run.name]

    monkeypatch.setattr(Storage, "copy", lambda self, path, now: self.provider)
    run = make_backup()
    run.refresh_from_db()
    assert (run.status, run.copied_to, run.problem) == ("succeeded", "b2", "")
