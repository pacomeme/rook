from contextlib import redirect_stdout
from copy import deepcopy
from datetime import datetime, timezone
from email.message import Message
import hashlib
from io import BytesIO, StringIO
from pathlib import Path
import stat
from struct import pack_into
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
import zipfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import reuse


SHA = "a" * 40
QUEUE_BRANCH = "gh-readonly-queue/main/pr-11-" + "b" * 40
NOW = datetime(2026, 1, 1, 1, tzinfo=timezone.utc)
PUSH = reuse.Push(12, SHA)
PUSH_PATH = "/actions/runs/12"
QUEUE_PATH = f"/actions/workflows/{reuse.WORKFLOW_ID}/runs?event=merge_group&head_sha={SHA}&per_page=100"
PULL_PATH = "/pulls/11"
JOBS_PATH = "/actions/runs/13/attempts/{attempt}/jobs?per_page=100"
ARTIFACTS_PATH = (
    "/actions/runs/13/artifacts?name=rook-queue-reuse-{attempt}&per_page=100"
)
ARTIFACT_PATH = "/actions/artifacts/14"
CONTENTS = {
    "candidate/Rook.html": b"standalone game",
    "candidate/Rook-linux-x64.AppImage": b"AppImage",
    "candidate/Rook-linux-x64.deb": b"deb",
    "candidate/Rook-macos-arm64.dmg": b"dmg",
    "candidate/Rook-windows-x64.exe": b"exe",
    "candidate/Rook-windows-x64.zip": b"windows zip",
    "site/index.html": b"home page",
    "site/play.html": b"standalone game",
    "site/home.css": b"css",
    "site/graphite.webp": b"webp",
    "site/rook.png": b"png",
}
ENV = {
    "GITHUB_REPOSITORY": reuse.REPOSITORY,
    "GITHUB_EVENT_NAME": "push",
    "GITHUB_REF": "refs/heads/main",
    "GITHUB_RUN_ID": "12",
    "GITHUB_SHA": SHA,
    "GH_TOKEN": "fixture_token",
}


def make_zip(entries, comment=b""):
    stream = BytesIO()
    with ZipFile(stream, "w", compression=ZIP_DEFLATED) as zipped:
        zipped.comment = comment
        for name, data in entries:
            zipped.writestr(name, data)
    return stream.getvalue()


def collection(key, *items):
    return {"total_count": len(items), key: list(items)}


class FakeGitHub:
    def __init__(self, attempt=1):
        self.attempt = attempt
        minute = (attempt - 1) * 3
        self.artifact_created = f"2026-01-01T00:{minute + 1:02}:00Z"
        repo = {
            "full_name": reuse.REPOSITORY,
            "id": reuse.REPOSITORY_ID,
            "fork": False,
            "private": False,
        }
        run = {
            "workflow_id": reuse.WORKFLOW_ID,
            "path": ".github/workflows/build.yml",
            "head_sha": SHA,
            "repository": dict(repo),
            "head_repository": dict(repo),
        }
        self.queue = dict(
            run,
            id=13,
            run_attempt=attempt,
            head_branch=QUEUE_BRANCH,
            event="merge_group",
            status="completed",
            conclusion="success",
        )
        self.verdict = {
            "name": "Rook CI",
            "run_id": 13,
            "run_attempt": attempt,
            "head_sha": SHA,
            "status": "completed",
            "conclusion": "success",
            "started_at": f"2026-01-01T00:{minute:02}:00Z",
            "completed_at": f"2026-01-01T00:{minute + 2:02}:00Z",
        }
        self.data = {
            PUSH_PATH: deepcopy(dict(run, id=12, head_branch="main", event="push")),
            QUEUE_PATH: collection("workflow_runs", self.queue),
            PULL_PATH: {
                "number": 11,
                "merged": True,
                "merge_commit_sha": SHA,
                "base": {"ref": "main", "repo": dict(repo)},
                "head": {"repo": dict(repo)},
            },
            JOBS_PATH.format(attempt=attempt): collection("jobs", self.verdict),
        }
        self.archive_requests = []
        self.json_requests = []
        self.set_archive(make_zip(CONTENTS.items()))

    def set_archive(self, blob):
        self.blob = blob
        self.artifact = {
            "id": 14,
            "name": f"rook-queue-reuse-{self.attempt}",
            "archive_download_url": reuse.API + ARTIFACT_PATH + "/zip",
            "expired": False,
            "created_at": self.artifact_created,
            "expires_at": "2099-01-01T00:00:00Z",
            "digest": "sha256:" + hashlib.sha256(blob).hexdigest(),
            "size_in_bytes": len(blob),
            "workflow_run": {
                "id": 13,
                "head_branch": QUEUE_BRANCH,
                "head_sha": SHA,
                "repository_id": reuse.REPOSITORY_ID,
                "head_repository_id": reuse.REPOSITORY_ID,
            },
        }
        self.data[ARTIFACTS_PATH.format(attempt=self.attempt)] = collection(
            "artifacts", self.artifact
        )
        self.data[ARTIFACT_PATH] = deepcopy(self.artifact)

    def json(self, path):
        self.json_requests.append(path)
        return self.data[path]

    def archive(self, artifact_id, size):
        self.archive_requests.append((artifact_id, size))
        return self.blob


class RestoreTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.destination = self.root / "restore"
        self.api = FakeGitHub()

    def restore(self):
        return reuse.restore(self.api, PUSH, self.destination, NOW)

    def assert_miss(self, reason, *, downloaded=False):
        with self.assertRaisesRegex(reuse.Miss, reason):
            self.restore()
        self.assertEqual(list(self.root.iterdir()), [])
        if not downloaded:
            self.assertEqual(self.api.archive_requests, [])

    def test_hit_restores_only_verified_files_into_empty_directory(self):
        self.destination.mkdir()
        self.assertEqual(self.restore(), (13, 1, 14))
        self.assertEqual(
            self.api.json_requests,
            [
                PUSH_PATH,
                QUEUE_PATH,
                PULL_PATH,
                JOBS_PATH.format(attempt=1),
                ARTIFACTS_PATH.format(attempt=1),
                ARTIFACT_PATH,
            ],
        )
        self.assertEqual(self.api.archive_requests, [(14, len(self.api.blob))])
        restored = {
            item.relative_to(self.destination).as_posix(): item.read_bytes()
            for item in self.destination.rglob("*")
            if item.is_file()
        }
        self.assertEqual(restored, CONTENTS)
        self.assertEqual(list(self.root.iterdir()), [self.destination])

    def test_hit_restores_second_attempt_artifact(self):
        self.api = FakeGitHub(attempt=2)
        self.assertEqual(self.restore(), (13, 2, 14))
        self.assertEqual(
            self.api.json_requests[-3:],
            [
                JOBS_PATH.format(attempt=2),
                ARTIFACTS_PATH.format(attempt=2),
                ARTIFACT_PATH,
            ],
        )
        self.assertEqual(
            (self.destination / "site/play.html").read_bytes(),
            CONTENTS["site/play.html"],
        )

    def test_second_attempt_rejects_stale_artifact_metadata(self):
        for key, value, reason in [
            ("name", "rook-queue-reuse-1", "wrong reuse artifact name"),
            ("created_at", "2026-01-01T00:01:00Z", "successful verdict attempt"),
        ]:
            with self.subTest(key=key):
                self.api = FakeGitHub(attempt=2)
                self.api.artifact[key] = value
                self.assert_miss(reason)
                self.assertEqual(
                    self.api.json_requests[-1], ARTIFACTS_PATH.format(attempt=2)
                )

    def test_canonical_push_must_be_verified_before_queue_query(self):
        self.api.data[PUSH_PATH]["head_repository"]["fork"] = True
        self.assert_miss("push workflow or repository")
        self.assertEqual(self.api.json_requests, [PUSH_PATH])

    def test_wrong_workflow_event_repo_sha_or_run_result(self):
        for key, value, reason in [
            ("workflow_id", 16, "workflow or repository"),
            ("path", ".github/workflows/other.yml", "workflow or repository"),
            ("event", "pull_request", "workflow or repository"),
            ("repository", {"full_name": "fork/rook"}, "workflow or repository"),
            ("head_repository", None, "workflow or repository"),
            ("head_sha", "f" * 40, "push SHA"),
            ("head_branch", "other", "merge-queue branch"),
            ("conclusion", "failure", "did not complete successfully"),
            ("status", "in_progress", "did not complete successfully"),
            ("id", "13", "invalid merge-group run ID"),
        ]:
            with self.subTest(key=key):
                self.api = FakeGitHub()
                self.api.queue[key] = value
                self.assert_miss(reason)
                self.assertEqual(self.api.json_requests, [PUSH_PATH, QUEUE_PATH])

    def test_fork_pr_is_excluded_even_with_canonical_synthetic_head(self):
        self.api.data[PULL_PATH]["head"]["repo"]["fork"] = True
        self.assert_miss("not a canonical same-repository merge")
        self.assertEqual(self.api.json_requests[-1], PULL_PATH)

    def test_pr_merge_commit_must_match(self):
        self.api.data[PULL_PATH]["merge_commit_sha"] = "f" * 40
        self.assert_miss("not a canonical same-repository merge")

    def test_failed_stale_or_missing_verdict(self):
        for key, value in [
            ("conclusion", "failure"),
            ("run_attempt", 2),
            ("name", "other"),
        ]:
            with self.subTest(key=key):
                self.api = FakeGitHub()
                self.api.verdict[key] = value
                self.assert_miss("Rook CI verdict")
                self.assertEqual(
                    self.api.json_requests[-1], JOBS_PATH.format(attempt=1)
                )

    def test_absent_ambiguous_or_truncated_metadata(self):
        artifacts = ARTIFACTS_PATH.format(attempt=1)
        for path, response, reason in [
            (QUEUE_PATH, collection("workflow_runs"), "one merge-group run"),
            (artifacts, collection("artifacts"), "one reuse artifact"),
            (artifacts, collection("artifacts", {}, {}), "one reuse artifact"),
            (
                artifacts,
                {"total_count": 2, "artifacts": [{}]},
                "incomplete or malformed",
            ),
        ]:
            with self.subTest(path=path, reason=reason):
                self.api = FakeGitHub()
                self.api.data[path] = response
                self.assert_miss(reason)

    def test_wrong_artifact_provenance_or_metadata(self):
        for key, value, reason in [
            (
                "workflow_run",
                {"head_sha": SHA, "id": 99},
                "wrong reuse artifact source",
            ),
            ("expired", True, "artifact expired"),
            ("expires_at", "2026-01-01T00:59:00Z", "artifact expired"),
            ("created_at", "2025-12-30T00:00:00Z", "successful verdict attempt"),
            ("size_in_bytes", reuse.MAX_ARCHIVE + 1, "artifact size"),
            ("digest", None, "artifact digest"),
            ("id", "14/zip", "artifact ID"),
            ("archive_download_url", "https://example.com/zip", "download endpoint"),
        ]:
            with self.subTest(key=key):
                self.api = FakeGitHub()
                self.api.artifact[key] = value
                self.assert_miss(reason)
                self.assertEqual(
                    self.api.json_requests[-1], ARTIFACTS_PATH.format(attempt=1)
                )

    def test_rechecks_pinned_artifact_id_and_digest(self):
        self.api.data[ARTIFACT_PATH]["digest"] = "sha256:" + "e" * 64
        self.assert_miss("metadata changed")
        self.assertEqual(self.api.json_requests[-1], ARTIFACT_PATH)

    def test_checks_downloaded_size_and_digest_before_zip(self):
        original = self.api.blob
        self.api.blob = original[:-1]
        self.assert_miss("size does not match", downloaded=True)
        self.api.blob = b"x" + original[1:]
        self.assert_miss("digest does not match", downloaded=True)

    def test_rejects_malformed_zip_paths_types_and_mismatched_play(self):
        play = "site/play.html"
        entries = [(name, data) for name, data in CONTENTS.items() if name != play]
        symlink = ZipInfo(play)
        symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        for added, reason in [
            ([("../outside", b"outside")], "unexpected ZIP path"),
            ([("/site/play.html", b"absolute ZIP path")], "unexpected ZIP path"),
            ([(r"site\play.html", b"backslash ZIP path")], "unexpected ZIP path"),
            ([("candidate/manifest.json", b"stale manifest")], "unexpected ZIP path"),
            ([("site/index.html/.", b"extra segment")], "unexpected ZIP path"),
            (
                [(symlink, b"../candidate/Rook.html")],
                "unexpected ZIP path or file type",
            ),
            ([(play, b"")], "invalid ZIP file size"),
            ([(play, b"wrong page")], "does not match candidate"),
        ]:
            with self.subTest(reason=reason, added=added[0][0]):
                self.api.set_archive(make_zip(entries + added))
                self.assert_miss(reason, downloaded=True)
        self.api.set_archive(b"not a ZIP file")
        self.assert_miss("could not read reuse ZIP", downloaded=True)

    def test_missing_and_duplicate_paths(self):
        entries = list(CONTENTS.items())
        self.api.set_archive(make_zip(entries[:-1]))
        self.assert_miss("wrong number of ZIP entries", downloaded=True)
        with self.assertWarnsRegex(UserWarning, "Duplicate name"):
            archive = make_zip(entries + [entries[0]])
        self.api.set_archive(archive)
        self.assert_miss("duplicate ZIP entry", downloaded=True)

    def test_staging_io_failure_leaves_empty_destination_and_emits_miss(self):
        self.destination.mkdir()
        output = self.root / "output"
        logs = StringIO()
        write_bytes = Path.write_bytes

        def fail_one_write(path, data):
            if path.name == "Rook.html":
                raise OSError(28, "disk full")
            return write_bytes(path, data)

        with patch.object(Path, "write_bytes", fail_one_write), redirect_stdout(logs):
            result = reuse.main(
                ["restore", str(self.destination)],
                dict(ENV, GITHUB_OUTPUT=str(output)),
                lambda token: self.api,
            )
        self.assertEqual(result, 0)
        self.assertEqual(output.read_text(), "hit=false\n")
        self.assertIn("staging I/O failure", logs.getvalue())
        self.assertEqual(list(self.destination.iterdir()), [])
        self.assertCountEqual(self.root.iterdir(), [self.destination, output])

    def test_cli_sets_hit_output_and_logs_pinned_provenance(self):
        output = self.root / "output"
        logs = StringIO()
        with redirect_stdout(logs):
            self.assertEqual(
                reuse.main(
                    ["restore", str(self.destination)],
                    dict(ENV, GITHUB_OUTPUT=str(output)),
                    lambda token: self.api,
                ),
                0,
            )
        self.assertEqual(output.read_text(), "hit=true\n")
        self.assertIn(f"run 13, attempt 1, artifact 14, SHA {SHA}", logs.getvalue())

    def test_noncanonical_environment_does_not_connect(self):
        def forbidden_api(token):
            self.fail("noncanonical push must not contact GitHub")

        for key, value in [
            ("GITHUB_REPOSITORY", "fork/rook"),
            ("GITHUB_EVENT_NAME", "pull_request"),
            ("GITHUB_REF", "refs/heads/other"),
            ("GITHUB_SHA", "not a SHA"),
            ("GITHUB_RUN_ID", "12/invalid"),
        ]:
            with self.subTest(key=key), redirect_stdout(StringIO()) as logs:
                result = reuse.main(
                    ["restore", str(self.destination)],
                    dict(ENV, **{key: value}),
                    forbidden_api,
                )
                self.assertEqual(result, 0)
                self.assertIn("hit=false", logs.getvalue())
                self.assertFalse(self.destination.exists())


class ZipPreflightTests(unittest.TestCase):
    def assert_preflight_miss(self, archive, reason):
        with patch.object(reuse, "ZipFile") as open_archive:
            with self.assertRaisesRegex(reuse.Miss, reason):
                reuse.verified_files(archive)
        open_archive.assert_not_called()

    def test_rejects_excess_entries_before_zipfile_parses_them(self):
        entries = list(CONTENTS.items()) + [
            (f"site/extra-{number}.txt", b"extra") for number in range(3)
        ]
        self.assert_preflight_miss(make_zip(entries), "wrong number of ZIP entries")

    def test_directory_count_must_match_actual_entries(self):
        entries = list(CONTENTS.items()) + [("site/extra.txt", b"extra")]
        archive = bytearray(make_zip(entries))
        # The EOCD has two 16-bit counts, both of which must agree with the
        # number of actual central directory headers.
        pack_into("<HH", archive, len(archive) - 14, len(CONTENTS), len(CONTENTS))
        self.assert_preflight_miss(archive, "does not match its entry count")

    def test_rejects_excess_metadata_before_zipfile_parses_it(self):
        name = "site/home.css"
        entry = ZipInfo(name)
        entry.comment = b"x" * reuse.MAX_ZIP_DIRECTORY
        entries = [
            (entry if key == name else key, data) for key, data in CONTENTS.items()
        ]
        self.assert_preflight_miss(
            make_zip(entries), "central directory metadata exceeds limit"
        )

    def test_zip64_and_short_archive_comment(self):
        # Lower the writer's threshold to exercise ZIP64 without huge files.
        with patch.object(zipfile, "ZIP64_LIMIT", 0):
            archive = make_zip(CONTENTS.items(), comment=b"fixture")
        self.assertIn(b"PK\x06\x07", archive[-80:])
        self.assertEqual(reuse.verified_files(archive), CONTENTS)

    def test_rejects_bad_zip64_locator_before_zipfile_parses_it(self):
        with patch.object(zipfile, "ZIP64_LIMIT", 0):
            archive = bytearray(make_zip(CONTENTS.items()))
        locator = archive.rfind(b"PK\x06\x07")
        self.assertGreater(locator, 0)
        pack_into("<Q", archive, locator + 8, 0)
        self.assert_preflight_miss(archive, "invalid ZIP64 end locator")

    def test_expanded_size_limits_before_any_file_is_read(self):
        archive = make_zip(CONTENTS.items())
        largest = max(map(len, CONTENTS.values()))
        for bound, reason in [
            (largest - 1, "invalid ZIP file size"),
            (largest, "ZIP expanded size exceeds limit"),
        ]:
            with (
                self.subTest(bound=bound),
                patch.object(reuse, "MAX_EXPANDED", bound),
                patch.object(ZipFile, "open") as open_entry,
            ):
                with self.assertRaisesRegex(reuse.Miss, reason):
                    reuse.verified_files(archive)
                open_entry.assert_not_called()


class TransportTests(unittest.TestCase):
    def test_only_artifact_request_redirects_and_token_stays_on_api(self):
        location = "https://productionresultssa18.blob.core.windows.net/container/zip?sig=fixture"
        api = reuse.GitHub("fixture_token")
        headers = Message()
        headers["Location"] = location
        requests = []

        class Response(BytesIO):
            status = 200

        def open_request(request, timeout):
            requests.append((request.full_url, request.get_header("Authorization")))
            self.assertEqual(timeout, reuse.HTTP_TIMEOUT)
            if len(requests) == 1:
                raise HTTPError(request.full_url, 302, "Found", headers, BytesIO())
            return Response(b"zip")

        with patch.object(api.opener, "open", open_request):
            self.assertEqual(api.archive(14, 3), b"zip")
        self.assertEqual(
            requests,
            [
                (reuse.API + ARTIFACT_PATH + "/zip", "Bearer fixture_token"),
                (location, None),
            ],
        )

    def test_rejects_other_hosts_and_non_https_before_request(self):
        for location in (
            "https://example.com/zip",
            "https://productionresultssa18.blob.core.windows.net@untrusted.example/zip",
            "https://productionresultssa18.blob.core.windows.net.untrusted.example/zip",
            "http://productionresultssa18.blob.core.windows.net/zip",
        ):
            with (
                self.subTest(location=location),
                self.assertRaisesRegex(reuse.Miss, "unapproved"),
            ):
                reuse.archive_location(location)

    def test_network_failure_is_a_miss(self):
        api = reuse.GitHub("fixture_token")
        with patch.object(
            api.opener, "open", side_effect=URLError("private transport details")
        ):
            with self.assertRaisesRegex(reuse.Miss, "network read failed"):
                api.json(PUSH_PATH)

    def test_expired_lookup_budget_prevents_more_requests(self):
        api = reuse.GitHub("fixture_token")
        api.deadline = float("-inf")
        with patch.object(api.opener, "open") as open_request:
            with self.assertRaisesRegex(reuse.Miss, "lookup timed out"):
                api.json(PUSH_PATH)
        open_request.assert_not_called()

    def test_storage_response_size_limit(self):
        api = reuse.GitHub("fixture_token")
        headers = Message()
        headers["Location"] = (
            "https://productionresultssa18.blob.core.windows.net/container/zip"
        )

        class Response(BytesIO):
            status = 200

        replies = [
            HTTPError(reuse.API, 302, "Found", headers, BytesIO()),
            Response(b"oversize"),
        ]
        with patch.object(api.opener, "open", side_effect=replies):
            with self.assertRaisesRegex(reuse.Miss, "exceeds size limit"):
                api.archive(14, 3)

    def test_github_json_request_does_not_follow_redirects(self):
        api = reuse.GitHub("fixture_token")
        headers = Message()
        headers["Location"] = (
            "https://productionresultssa18.blob.core.windows.net/container/zip"
        )
        error = HTTPError(reuse.API, 302, "Found", headers, BytesIO())
        with patch.object(api.opener, "open", side_effect=error) as open_request:
            with self.assertRaisesRegex(reuse.Miss, "HTTP 302"):
                api.json(PUSH_PATH)
        self.assertEqual(open_request.call_count, 1)


if __name__ == "__main__":
    unittest.main()
