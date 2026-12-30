import importlib.util
import io
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "install_blood", Path(__file__).with_name("install-blood.py")
)
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)


class BloodArchiveTests(unittest.TestCase):
    def test_current_pin_has_archive_layout_for_each_supported_host(self):
        hosts = {
            ("Darwin", "arm64"): ("macos-arm64", "tar.gz", "blood", "std-store"),
            ("Linux", "x86_64"): ("linux-x86_64", "tar.gz", "blood", "std-store"),
            ("Windows", "AMD64"): (
                "windows-x86_64",
                "zip",
                "bin/blood.exe",
                "share/blood/std-store",
            ),
        }
        for (system, machine), layout in hosts.items():
            with self.subTest(system=system, machine=machine):
                _, release = installer.release_for(
                    installer.host_system(system, machine)
                )
                self.assertEqual(
                    tuple(
                        release[key]
                        for key in ("platform", "extension", "compiler", "stdStore")
                    ),
                    layout,
                )
                self.assertRegex(release["sha256"], r"^[0-9a-f]{64}$")

    def test_reject_missing_or_ambiguous_toolchain_version(self):
        for manifest in (
            '  version: "1.2.3"\n',
            '  toolchain: "1.2.3"\n  toolchain: "2.3.4"\n',
        ):
            with self.subTest(manifest=manifest):
                with self.assertRaisesRegex(ValueError, "exactly one Blood toolchain"):
                    installer.toolchain_version(manifest)

    def test_unsupported_host_has_no_release(self):
        with self.assertRaisesRegex(
            ValueError, r"No Blood .+ archive pinned for aarch64-linux"
        ):
            installer.release_for(installer.host_system("Linux", "aarch64"))

    def test_cache_key_uses_the_selected_host_and_compiler_pin(self):
        with (
            patch.object(installer.platform, "system", return_value="Linux"),
            patch.object(installer.platform, "machine", return_value="x86_64"),
            patch.object(sys, "argv", ["install-blood.py", "--cache-key"]),
            patch.object(sys, "stdout", new_callable=io.StringIO) as output,
        ):
            installer.main()
        version, release = installer.release_for("x86_64-linux")
        self.assertEqual(output.getvalue().strip(), f"{version}-{release['sha256']}")

    def test_reject_cache_inside_checkout(self):
        with (
            patch.object(installer.platform, "system", return_value="Linux"),
            patch.object(installer.platform, "machine", return_value="x86_64"),
            patch.object(sys, "argv", ["install-blood.py", "unused"]),
            patch.dict(installer.os.environ, ROOK_DOWNLOAD_CACHE=str(installer.ROOT)),
            patch.object(sys, "stderr", new_callable=io.StringIO) as error,
            self.assertRaises(SystemExit),
        ):
            installer.main()
        self.assertIn(
            "ROOK_DOWNLOAD_CACHE must be outside the checkout", error.getvalue()
        )


class DownloadCacheTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.cache = self.root / "cache" / "blood"
        self.destination = self.root / "install"
        _, self.release = installer.release_for("x86_64-windows")
        self.sysroot = f"{self.release['stdStore']}/sysroot.k2"
        self.fixture = self.root / "blood.zip"
        with zipfile.ZipFile(self.fixture, "w") as archive:
            archive.writestr(self.release["compiler"], b"compiler")
            archive.writestr(self.sysroot, b"standard library")
        self.release["sha256"] = installer.sha256_digest(self.fixture)
        self.cached = self.cache / "blood-1.2.3-windows-x86_64.zip"

    def install(self, destination=None, cache=True):
        installer.install_blood(
            "1.2.3",
            self.release,
            destination or self.destination,
            self.cache if cache else None,
        )

    def download_fixture(self, url, destination):
        self.assertEqual(
            url,
            "https://github.com/anomalyco/blood/releases/download/v1.2.3/"
            "blood-1.2.3-windows-x86_64.zip",
        )
        destination.write_bytes(self.fixture.read_bytes())

    def test_cache_hit_still_creates_a_pristine_install(self):
        second_install = self.root / "second"
        with patch.object(
            installer, "download", side_effect=self.download_fixture
        ) as download:
            self.install()
            (self.destination / self.release["compiler"]).write_bytes(b"modified")
            self.install(second_install)
            download.assert_called_once()
        self.assertEqual(self.cached.read_bytes(), self.fixture.read_bytes())
        self.assertEqual(
            (second_install / self.release["compiler"]).read_bytes(), b"compiler"
        )
        self.assertEqual(
            (second_install / self.sysroot).read_bytes(), b"standard library"
        )

    def test_corrupt_restore_is_refreshed(self):
        self.cache.mkdir(parents=True)
        self.cached.write_bytes(b"corrupt")
        with patch.object(
            installer, "download", side_effect=self.download_fixture
        ) as download:
            self.install()
            download.assert_called_once()
        self.assertEqual(self.cached.read_bytes(), self.fixture.read_bytes())
        self.assertEqual(list(self.cache.iterdir()), [self.cached])

    def test_invalid_download_does_not_update_cache_or_install(self):
        self.cache.mkdir(parents=True)
        self.cached.write_bytes(b"corrupt")
        with patch.object(
            installer,
            "download",
            side_effect=lambda _, path: path.write_bytes(b"wrong"),
        ):
            with self.assertRaisesRegex(ValueError, "expected SHA-256"):
                self.install()
        self.assertEqual(self.cached.read_bytes(), b"corrupt")
        self.assertFalse(self.destination.exists())

    def test_cache_is_optional(self):
        with patch.object(installer, "download", side_effect=self.download_fixture):
            self.install(cache=False)
        self.assertFalse(self.cache.exists())
        self.assertEqual(
            (self.destination / self.sysroot).read_bytes(), b"standard library"
        )

    def test_interrupted_download_leaves_no_install_or_cache_entry(self):
        def interrupted_download(_, path):
            path.write_bytes(b"partial archive")
            raise subprocess.CalledProcessError(1, "curl")

        with patch.object(installer, "download", side_effect=interrupted_download):
            with self.assertRaises(subprocess.CalledProcessError):
                self.install()
        self.assertFalse(self.cached.exists())
        self.assertFalse(self.destination.exists())
