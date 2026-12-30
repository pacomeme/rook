"""Exercise Linux packaging downloads without a network or native toolchain."""

import hashlib
import io
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

from common import ROOT, PackageError
from linux import download_cache, fetch_tools, linux


class LinuxDownloadTests(unittest.TestCase):
    def setUp(self):
        contexts = ExitStack()
        self.addCleanup(contexts.close)
        self.scratch = Path(contexts.enter_context(tempfile.TemporaryDirectory()))
        self.cache = download_cache(
            {"ROOK_DOWNLOAD_CACHE": str(self.scratch / "cache")}
        )
        self.pin_file = self.scratch / "linux-tools.json"
        contexts.enter_context(patch("linux.PACKAGING", self.scratch))
        self.network = contexts.enter_context(patch("linux.urllib.request.urlopen"))
        self.stdout = contexts.enter_context(redirect_stdout(io.StringIO()))

    def pin(self, url, contents):
        digest = hashlib.sha256(contents).hexdigest()
        self.pin_file.write_text(json.dumps({"wgpu.zip": [url, digest]}))
        return digest

    def test_warm_cache_works_in_fresh_staging_without_network(self):
        contents = b"pinned archive"
        url = "https://example.com/wgpu.zip"
        digest = self.pin(url, contents)
        self.network.return_value = io.BytesIO(contents)
        first = self.scratch / "first"
        fetch_tools(first, self.cache, timing=True)
        self.network.assert_called_once_with(url, timeout=90)
        (first / "wgpu.zip").write_bytes(b"changed in staging")

        self.pin("https://example.com/mirror/wgpu.zip", contents)
        self.network.side_effect = AssertionError("warm cache reached the network")
        second = self.scratch / "second"
        fetch_tools(second, self.cache, timing=True)
        self.network.assert_called_once()
        self.assertEqual((second / "wgpu.zip").read_bytes(), contents)
        self.assertEqual((self.cache / digest).read_bytes(), contents)
        self.assertEqual(list(self.cache.iterdir()), [self.cache / digest])
        self.assertIn("Using cached wgpu.zip", self.stdout.getvalue())
        self.assertRegex(
            self.stdout.getvalue(), r"Linux packaging: wgpu.zip: \d+\.\d+s"
        )

    def test_changed_digest_fetches_new_bytes_from_same_source(self):
        url = "https://example.com/wgpu.zip"
        old_digest = self.pin(url, b"original")
        self.network.return_value = io.BytesIO(b"original")
        fetch_tools(self.scratch / "first", self.cache)

        new_digest = self.pin(url, b"updated")
        self.network.return_value = io.BytesIO(b"updated")
        second = self.scratch / "second"
        fetch_tools(second, self.cache)

        self.assertEqual(self.network.call_count, 2)
        self.assertEqual((second / "wgpu.zip").read_bytes(), b"updated")
        self.assertEqual((self.cache / new_digest).read_bytes(), b"updated")
        self.assertEqual((self.cache / old_digest).read_bytes(), b"original")

    def test_corrupt_cache_is_repaired_by_a_verified_download(self):
        url = "https://example.com/wgpu.zip"
        digest = self.pin(url, b"pinned archive")
        self.cache.mkdir(parents=True)
        (self.cache / digest).write_bytes(b"corrupt cache bytes")
        self.network.return_value = io.BytesIO(b"pinned archive")

        tools = self.scratch / "tools"
        fetch_tools(tools, self.cache)

        self.network.assert_called_once_with(url, timeout=90)
        self.assertEqual((tools / "wgpu.zip").read_bytes(), b"pinned archive")
        self.assertEqual((self.cache / digest).read_bytes(), b"pinned archive")

    def test_invalid_archive_never_reaches_the_native_toolchain(self):
        digest = self.pin("https://example.com/wgpu.zip", b"pinned archive")
        self.network.return_value = io.BytesIO(b"invalid download")
        env = {"ROOK_DOWNLOAD_CACHE": str(self.cache.parent)}

        with (
            patch("linux.tool"),
            patch("linux.toolchain") as toolchain,
            self.assertRaisesRegex(PackageError, "SHA-256 mismatch: wgpu.zip"),
        ):
            linux(self.scratch, self.scratch / "dist", (), "1.2.3", env, check=True)

        toolchain.assert_not_called()
        self.assertFalse((self.scratch / "tools" / "wgpu.zip").exists())
        self.assertFalse((self.cache / digest).exists())

    def test_concurrent_cache_population_leaves_one_verified_blob(self):
        contents = b"pinned archive"
        digest = self.pin("https://example.com/wgpu.zip", contents)
        downloading = Barrier(2, timeout=5)

        def respond(*args, **kwargs):
            downloading.wait()
            return io.BytesIO(contents)

        self.network.side_effect = respond
        first = self.scratch / "first"
        second = self.scratch / "second"
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [
                pool.submit(fetch_tools, stage, self.cache) for stage in (first, second)
            ]
            for job in jobs:
                job.result(timeout=5)

        self.assertEqual(list(self.cache.iterdir()), [self.cache / digest])
        self.assertEqual((self.cache / digest).read_bytes(), contents)
        for stage in (first, second):
            self.assertEqual((stage / "wgpu.zip").read_bytes(), contents)

    def test_cache_is_optional_and_cannot_be_in_the_checkout(self):
        self.assertEqual(self.cache, self.scratch.resolve() / "cache/linux-packaging")
        url = "https://example.com/wgpu.zip"
        self.pin(url, b"pinned archive")
        self.network.return_value = io.BytesIO(b"pinned archive")
        tools = self.scratch / "tools"
        fetch_tools(tools, download_cache({}))
        self.assertEqual((tools / "wgpu.zip").read_bytes(), b"pinned archive")
        self.assertFalse(self.cache.parent.exists())
        self.assertNotIn("Linux packaging:", self.stdout.getvalue())
        with self.assertRaisesRegex(PackageError, "outside the checkout"):
            download_cache({"ROOK_DOWNLOAD_CACHE": str(ROOT / "build" / "cache")})
