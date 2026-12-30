"""Restore the exact, verified merge-queue build for a canonical main push."""

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from http.client import HTTPException
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import stat
from struct import Struct
import sys
from tempfile import mkdtemp
from time import monotonic
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
import zlib


REPOSITORY = "pacomeme/rook"
REPOSITORY_ID = 1517404571
WORKFLOW_ID = 473871675
WORKFLOW_PATH = ".github/workflows/build.yml"
VERDICT = "Rook CI"
ARTIFACT = "rook-queue-reuse"
API = f"https://api.github.com/repos/{REPOSITORY}"
SHA = re.compile(r"[0-9a-f]{40}")
QUEUE_BRANCH = re.compile(r"gh-readonly-queue/main/pr-([1-9][0-9]{0,11})-[0-9a-f]{40}")
STORAGE_HOST = re.compile(r"productionresultssa[0-9]{1,3}\.blob\.core\.windows\.net")
PAGE_SIZE = 100
MAX_JSON = 4 * 1024 * 1024
MAX_ARCHIVE = 64 * 1024 * 1024
MAX_EXPANDED = 128 * 1024 * 1024
MAX_ZIP_DIRECTORY = 32 * 1024
MAX_ZIP_COMMENT = 1024
ZIP_END = Struct("<4s4H2LH")
ZIP64_END = Struct("<4sQ2H2L4Q")
ZIP64_LOCATOR = Struct("<4sLQL")
# The central file header's only variable-width fields follow the fixed header.
ZIP_ENTRY = Struct("<4s24x3H12x")
HTTP_TIMEOUT = 10
TRANSFER_TIMEOUT = 40
LOOKUP_TIMEOUT = 60
CHUNK_SIZE = 256 * 1024

CATALOG = Path(__file__).resolve().parents[1] / "packaging" / "artifacts.json"
CANDIDATE = {"candidate/Rook.html"} | {
    f"candidate/{artifact['filename']}"
    for artifact in json.loads(CATALOG.read_text(encoding="utf-8"))
}
STATIC_SITE = {"site/home.css", "site/graphite.webp", "site/rook.png"}
FILES = CANDIDATE | STATIC_SITE | {"site/index.html", "site/play.html"}
DIRECTORIES = {"candidate/", "site/"}


class Miss(Exception):
    """The normal main build must run because reuse could not be verified."""


def require(condition, reason):
    if not condition:
        raise Miss(reason)


def integer(value):
    # bool is a subclass of int; IDs and sizes must actually be integers.
    return type(value) is int and 0 < value < 2**63


def timestamp(value):
    require(
        isinstance(value, str)
        and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value),
        "missing or invalid GitHub timestamp",
    )
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise Miss("invalid GitHub timestamp") from None


def canonical(repo):
    return (
        isinstance(repo, dict)
        and repo.get("id") == REPOSITORY_ID
        and repo.get("full_name") == REPOSITORY
        and repo.get("private") is False
        and repo.get("fork") is False
    )


@dataclass(frozen=True)
class Push:
    run_id: int
    sha: str

    @classmethod
    def from_env(cls, env):
        require(
            env.get("GITHUB_REPOSITORY") == REPOSITORY
            and env.get("GITHUB_EVENT_NAME") == "push"
            and env.get("GITHUB_REF") == "refs/heads/main",
            "not a canonical main push",
        )
        sha = env.get("GITHUB_SHA", "")
        run_id = env.get("GITHUB_RUN_ID", "")
        require(SHA.fullmatch(sha), "invalid GITHUB_SHA")
        require(re.fullmatch(r"[1-9][0-9]{0,18}", run_id), "invalid GITHUB_RUN_ID")
        require(integer(int(run_id)), "invalid GITHUB_RUN_ID")
        return cls(int(run_id), sha)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def archive_location(location):
    require(
        isinstance(location, str) and re.fullmatch(r"[!-~]{1,8192}", location),
        "missing or invalid artifact download location",
    )
    try:
        url = urlsplit(location)
    except ValueError:
        raise Miss("invalid artifact download location") from None
    require(
        url.scheme == "https"
        and STORAGE_HOST.fullmatch(url.netloc)
        and url.path.startswith("/")
        and not url.fragment,
        "unapproved artifact download host",
    )
    return location


class GitHub:
    def __init__(self, token):
        require(re.fullmatch(r"[!-~]{1,1024}", token), "missing or invalid GH_TOKEN")
        self.headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "rook-ci-reuse",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.deadline = monotonic() + LOOKUP_TIMEOUT

    def read(self, request, limit, label, *, artifact_redirect=False):
        start = monotonic()
        deadline = min(start + TRANSFER_TIMEOUT, self.deadline)
        require(start < deadline, "GitHub reuse lookup timed out")
        try:
            with self.opener.open(
                request, timeout=min(HTTP_TIMEOUT, deadline - start)
            ) as response:
                require(response.status == 200, f"{label}: expected HTTP 200")
                # read1 performs at most one underlying read, so slow streams
                # cannot keep extending the transfer deadline one chunk at a time.
                data = bytearray()
                for _ in range(limit + 2):
                    require(monotonic() < deadline, f"{label}: download timed out")
                    chunk = response.read1(min(CHUNK_SIZE, limit + 1 - len(data)))
                    if not chunk:
                        return data
                    data.extend(chunk)
                    require(len(data) <= limit, f"{label}: response exceeds size limit")
                raise AssertionError("bounded HTTP body loop did not terminate")
        except HTTPError as error:
            with error:
                if artifact_redirect and error.code == 302:
                    return archive_location(error.headers.get("Location"))
                raise Miss(f"{label}: HTTP {error.code}") from None
        except (OSError, HTTPException):
            # Avoid logging a signed storage URL or token from transport errors.
            raise Miss(f"{label}: network read failed") from None

    def json(self, path):
        raw = self.read(
            Request(API + path, headers=self.headers), MAX_JSON, f"GitHub API {path}"
        )
        try:
            value = json.loads(raw)
        except (ValueError, RecursionError):
            raise Miss("invalid GitHub API JSON") from None
        require(isinstance(value, dict), "expected GitHub API object")
        return value

    def archive(self, artifact_id, size):
        path = f"/actions/artifacts/{artifact_id}/zip"
        location = self.read(
            Request(API + path, headers=self.headers),
            size,
            "artifact API",
            artifact_redirect=True,
        )
        require(
            isinstance(location, str), "artifact API did not return a download redirect"
        )
        # The signed Azure URL authorizes this request; never forward GH_TOKEN.
        return self.read(Request(location), size, "artifact download")


def collection(data, key):
    items = data.get(key)
    count = data.get("total_count")
    require(
        isinstance(items, list)
        and type(count) is int
        and count == len(items) <= PAGE_SIZE
        and all(isinstance(item, dict) for item in items),
        f"incomplete or malformed GitHub {key} list",
    )
    return items


def check_run(run, event, sha):
    require(
        run.get("workflow_id") == WORKFLOW_ID
        and run.get("path") == WORKFLOW_PATH
        and run.get("event") == event
        and canonical(run.get("repository"))
        and canonical(run.get("head_repository")),
        f"wrong {event} workflow or repository provenance",
    )
    require(run.get("head_sha") == sha, f"{event} head does not match the push SHA")


def queue_source(api, push):
    run = api.json(f"/actions/runs/{push.run_id}")
    check_run(run, "push", push.sha)
    require(
        run.get("id") == push.run_id and run.get("head_branch") == "main",
        "wrong canonical main push run",
    )

    data = api.json(
        f"/actions/workflows/{WORKFLOW_ID}/runs?"
        f"event=merge_group&head_sha={push.sha}&per_page={PAGE_SIZE}"
    )
    runs = collection(data, "workflow_runs")
    require(len(runs) == 1, "expected one merge-group run for the push SHA")
    queue = runs[0]
    check_run(queue, "merge_group", push.sha)
    require(
        queue.get("status") == "completed" and queue.get("conclusion") == "success",
        "merge-group run did not complete successfully",
    )
    require(
        integer(queue.get("id"))
        and queue["id"] != push.run_id
        and integer(queue.get("run_attempt")),
        "invalid merge-group run ID or attempt",
    )
    branch = queue.get("head_branch")
    match = QUEUE_BRANCH.fullmatch(branch) if isinstance(branch, str) else None
    require(match is not None, "expected a single-entry main merge-queue branch")

    # GitHub creates the synthetic head in the base repository even for a fork.
    # Rook's queue builds one entry at a time; check that PR in GitHub's API.
    number = int(match[1])
    pull = api.json(f"/pulls/{number}")
    base, head = pull.get("base"), pull.get("head")
    require(
        pull.get("number") == number
        and pull.get("merged") is True
        and pull.get("merge_commit_sha") == push.sha
        and isinstance(base, dict)
        and base.get("ref") == "main"
        and canonical(base.get("repo"))
        and isinstance(head, dict)
        and canonical(head.get("repo")),
        "merge-group PR is not a canonical same-repository merge at the push SHA",
    )
    return queue


def successful_verdict(api, queue):
    attempt = queue["run_attempt"]
    root = f"/actions/runs/{queue['id']}/attempts/{attempt}"
    jobs = collection(api.json(f"{root}/jobs?per_page={PAGE_SIZE}"), "jobs")
    verdicts = [job for job in jobs if job.get("name") == VERDICT]
    require(
        len(verdicts) == 1, "expected one Rook CI verdict in the merge-group attempt"
    )
    job = verdicts[0]
    require(
        job.get("run_id") == queue["id"]
        and job.get("run_attempt") == attempt
        and job.get("head_sha") == queue["head_sha"]
        and job.get("status") == "completed"
        and job.get("conclusion") == "success",
        "merge-group Rook CI verdict did not pass for the expected run, attempt and SHA",
    )
    return timestamp(job.get("started_at")), timestamp(job.get("completed_at"))


@dataclass(frozen=True)
class Archive:
    id: int
    size: int
    digest: str


def check_artifact(artifact, name, queue, verdict, now):
    require(
        artifact.get("name") == name,
        "wrong reuse artifact name for the successful verdict attempt",
    )
    source = artifact.get("workflow_run")
    require(
        isinstance(source, dict)
        and source.get("id") == queue["id"]
        and source.get("head_sha") == queue["head_sha"]
        and source.get("head_branch") == queue["head_branch"]
        and source.get("repository_id") == REPOSITORY_ID
        and source.get("head_repository_id") == REPOSITORY_ID,
        "wrong reuse artifact source",
    )
    artifact_id = artifact.get("id")
    require(
        integer(artifact_id)
        and artifact.get("archive_download_url")
        == f"{API}/actions/artifacts/{artifact_id}/zip",
        "invalid reuse artifact ID or download endpoint",
    )
    require(
        artifact.get("expired") is False
        and timestamp(artifact.get("expires_at")) > now,
        "reuse artifact expired",
    )
    start, end = verdict
    require(
        start <= timestamp(artifact.get("created_at")) <= end <= now,
        "reuse artifact was not created during the successful verdict attempt",
    )
    size, digest = artifact.get("size_in_bytes"), artifact.get("digest")
    require(integer(size) and size <= MAX_ARCHIVE, "invalid reuse artifact size")
    require(
        isinstance(digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", digest),
        "missing or malformed reuse artifact digest",
    )
    return Archive(artifact_id, size, digest)


def download(api, queue, verdict, now):
    name = f"{ARTIFACT}-{queue['run_attempt']}"
    data = api.json(
        f"/actions/runs/{queue['id']}/artifacts?name={name}&per_page={PAGE_SIZE}"
    )
    artifacts = collection(data, "artifacts")
    require(
        len(artifacts) == 1,
        "expected one reuse artifact from the merge-group run attempt",
    )
    archive = check_artifact(artifacts[0], name, queue, verdict, now)
    pinned = check_artifact(
        api.json(f"/actions/artifacts/{archive.id}"), name, queue, verdict, now
    )
    require(pinned == archive, "reuse artifact metadata changed for the pinned ID")
    blob = api.archive(archive.id, archive.size)
    require(
        len(blob) == archive.size, "reuse artifact size does not match GitHub metadata"
    )
    require(
        "sha256:" + hashlib.sha256(blob).hexdigest() == archive.digest,
        "reuse artifact digest does not match GitHub metadata",
    )
    return archive.id, blob


def zip_directory(blob):
    """Return the directory range and entry count without constructing ZipInfo objects."""
    last_end = len(blob) - ZIP_END.size
    require(last_end >= 0, "could not read reuse ZIP")
    # Match ZipFile's fast path for an uncommented archive before searching a
    # bounded suffix. Reject long comments rather than scanning arbitrary bytes.
    end = last_end
    if blob[end : end + 4] != b"PK\x05\x06" or blob[-2:] != b"\0\0":
        end = blob.rfind(b"PK\x05\x06", max(0, last_end - MAX_ZIP_COMMENT))
    require(0 <= end <= last_end, "could not read reuse ZIP")
    _, disk, directory_disk, disk_count, count, size, start, comment = (
        ZIP_END.unpack_from(blob, end)
    )
    require(comment == last_end - end, "invalid ZIP end record")
    require(disk == directory_disk == 0, "multi-disk ZIP archives are not supported")

    locator = end - ZIP64_LOCATOR.size
    if locator >= 0 and blob[locator : locator + 4] == b"PK\x06\x07":
        _, zip64_disk, zip64_end, disks = ZIP64_LOCATOR.unpack_from(blob, locator)
        # ZipFile supports the fixed-size ZIP64 end record directly before the
        # locator. Require that layout so the preflight and reader agree.
        require(
            zip64_disk == 0
            and disks == 1
            and 0 <= zip64_end == locator - ZIP64_END.size,
            "invalid ZIP64 end locator",
        )
        (
            signature,
            record_size,
            _,
            _,
            disk,
            directory_disk,
            disk_count,
            count,
            size,
            start,
        ) = ZIP64_END.unpack_from(blob, zip64_end)
        require(
            signature == b"PK\x06\x06"
            and record_size == ZIP64_END.size - 12
            and disk == directory_disk == 0,
            "invalid ZIP64 end record",
        )
        end = zip64_end

    require(
        disk_count == count and len(FILES) <= count <= len(FILES) + len(DIRECTORIES),
        "wrong number of ZIP entries",
    )
    require(size <= MAX_ZIP_DIRECTORY, "ZIP central directory metadata exceeds limit")
    require(start + size == end, "invalid ZIP central directory range")
    return start, end, count


def preflight_zip(blob):
    # ZipFile reads and allocates entries based on directory size, not the end
    # record's entry count. Check the actual framing before giving it the bytes.
    offset, end, count = zip_directory(blob)
    for _ in range(count):
        require(offset + ZIP_ENTRY.size <= end, "truncated ZIP central directory")
        signature, name, extra, comment = ZIP_ENTRY.unpack_from(blob, offset)
        require(signature == b"PK\x01\x02", "invalid ZIP central directory entry")
        offset += ZIP_ENTRY.size + name + extra + comment
        require(offset <= end, "truncated ZIP central directory entry")
    require(offset == end, "ZIP central directory does not match its entry count")


def verified_files(blob):
    preflight_zip(blob)
    try:
        with ZipFile(BytesIO(blob)) as archive:
            files = {}
            seen = set()
            for entry in archive.infolist():
                name = entry.orig_filename
                require(
                    name == entry.filename and name not in seen,
                    "ambiguous or duplicate ZIP entry",
                )
                seen.add(name)
                kind = stat.S_IFMT(entry.external_attr >> 16)
                if name in DIRECTORIES:
                    require(
                        entry.file_size == 0 and kind in (0, stat.S_IFDIR),
                        "invalid ZIP directory entry",
                    )
                    continue
                require(
                    name in FILES
                    and kind in (0, stat.S_IFREG)
                    and not entry.external_attr & 0x10,
                    "unexpected ZIP path or file type",
                )
                require(
                    0 < entry.file_size <= MAX_EXPANDED
                    and entry.compress_type in (ZIP_STORED, ZIP_DEFLATED)
                    and not entry.flag_bits & 1,
                    "invalid ZIP file size or encoding",
                )
                files[name] = entry
            require(
                files.keys() == FILES,
                "ZIP does not contain the exact candidate and site files",
            )
            require(
                sum(entry.file_size for entry in files.values()) <= MAX_EXPANDED,
                "ZIP expanded size exceeds limit",
            )
            contents = {}
            for name, entry in files.items():
                with archive.open(entry) as source:
                    contents[name] = source.read(entry.file_size)
            require(
                all(
                    len(contents[name]) == entry.file_size
                    for name, entry in files.items()
                ),
                "ZIP entry length does not match its metadata",
            )
    except (BadZipFile, EOFError, UnicodeError, NotImplementedError, zlib.error):
        raise Miss("could not read reuse ZIP") from None
    require(
        contents["site/play.html"] == contents["candidate/Rook.html"],
        "site/play.html does not match candidate/Rook.html",
    )
    return contents


def materialize(destination, contents):
    stage = Path(mkdtemp(prefix=".rook-reuse-", dir=destination.parent))
    published = False
    try:
        for folder in DIRECTORIES:
            (stage / folder).mkdir()
        for name, data in contents.items():
            (stage / name).write_bytes(data)
        # The runner supplies a fresh or empty directory. Never replace a
        # nonempty directory; publish the fully written tree in one rename.
        stage.rename(destination)
        published = True
    finally:
        if not published:
            shutil.rmtree(stage)


def restore(api, push, destination, now):
    require(
        not destination.is_symlink()
        and (
            not destination.exists()
            or (destination.is_dir() and not any(destination.iterdir()))
        ),
        "restore destination must be fresh or empty",
    )
    queue = queue_source(api, push)
    verdict = successful_verdict(api, queue)
    artifact_id, blob = download(api, queue, verdict, now)
    contents = verified_files(blob)
    materialize(destination, contents)
    return queue["id"], queue["run_attempt"], artifact_id


def main(argv, env, make_api=GitHub):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["restore"])
    parser.add_argument("destination", type=Path)
    args = parser.parse_args(argv)
    hit = False
    try:
        push = Push.from_env(env)
        api = make_api(env.get("GH_TOKEN", ""))
        run_id, attempt, artifact_id = restore(
            api, push, args.destination, datetime.now(timezone.utc)
        )
        print(
            f"Merge-queue reuse hit: run {run_id}, attempt {attempt}, artifact {artifact_id}, SHA {push.sha}"
        )
        hit = True
    except Miss as miss:
        print(f"Merge-queue reuse miss: {miss}")
    except OSError as error:
        print(f"Merge-queue reuse miss: staging I/O failure ({error.strerror})")
    output = f"hit={str(hit).lower()}"
    if output_path := env.get("GITHUB_OUTPUT"):
        with Path(output_path).open("a", encoding="utf-8") as stream:
            print(output, file=stream)
    else:
        print(output)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], os.environ))
