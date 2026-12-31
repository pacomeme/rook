"""Exercise the host, version and output contracts without native toolchains."""

import json
import os
import plistlib
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from common import PACKAGING, PackageError, build_info, check_payload, package_version
from linux import toolchain
from mac_bundle import stage_resources, verify_icon

from build import ARTIFACTS, deliver, host_target, pe_header


class PackageTests(unittest.TestCase):
    def test_mac_icon_is_declared_and_distributed(self):
        with tempfile.TemporaryDirectory() as scratch:
            contents = Path(scratch)
            stage_resources(contents, "1.2.3")
            metadata = plistlib.loads((contents / "Info.plist").read_bytes())
            self.assertEqual(metadata["CFBundleShortVersionString"], "1.2.3")
            self.assertEqual(metadata.get("CFBundleIconFile"), "Rook.icns")
            icon = contents / "Resources/Rook.icns"
            data = icon.read_bytes()
            self.assertEqual(data, (PACKAGING / "rook.icns").read_bytes())
            self.assertEqual(data[:4], b"icns")
            self.assertEqual(int.from_bytes(data[4:8], "big"), len(data))
            icon.unlink()
            with self.assertRaisesRegex(PackageError, "Missing or changed app icon"):
                verify_icon(contents, contents)

    def test_linux_linker_only_sees_the_static_gpu_archive(self):
        # Blood runs isolated tests with LD_LIBRARY_PATH removed.
        with tempfile.TemporaryDirectory() as scratch:
            tools = Path(scratch)
            with zipfile.ZipFile(tools / "wgpu.zip", "w") as archive:
                for path in (
                    "include/webgpu/webgpu.h",
                    "include/webgpu/wgpu.h",
                    "lib/libwgpu_native.a",
                    "lib/libwgpu_native.so",
                ):
                    archive.writestr(path, b"from the pinned SDK")
            with patch("linux.run", return_value="-I/gio"):
                native = toolchain(tools, "/bin/clang", {})
            self.assertEqual(
                sorted(p.name for p in (tools / "lib").iterdir()), ["libwgpu_native.a"]
            )
            self.assertIn(f"-L{tools / 'lib'}", Path(native["BLOOD_CC"]).read_text())

    def test_ci_packages_identify_the_exact_commit(self):
        with tempfile.TemporaryDirectory() as scratch:
            folder = Path(scratch)
            commit = "a" * 40
            build_info(folder, "1.2.3", {"GITHUB_SHA": commit})
            self.assertEqual(
                (folder / "BUILD.txt").read_text(), f"Rook 1.2.3 {commit}\n"
            )
            with self.assertRaisesRegex(PackageError, "invalid GITHUB_SHA"):
                build_info(folder, "1.2.3", {"GITHUB_SHA": "main"})

    def test_supported_hosts_are_native(self):
        self.assertEqual(host_target("Darwin", "arm64"), "macOS")
        self.assertEqual(host_target("Windows", "AMD64"), "Windows")
        self.assertEqual(host_target("Linux", "x86_64"), "Linux")
        for system, architecture in (
            ("Darwin", "x86_64"),
            ("Windows", "ARM64"),
            ("Linux", "aarch64"),
        ):
            with (
                self.subTest(system=system, architecture=architecture),
                self.assertRaises(PackageError),
            ):
                host_target(system, architecture)

    def test_version_must_be_present_once_and_usable_by_all_packagers(self):
        self.assertEqual(package_version('Package {\n  version: "1.2.3"\n}'), "1.2.3")
        for manifest in (
            "",
            'version: "01.2.3"',
            'version: "1.2.3-dev"',
            'version: "1.2.3"\nversion: "4.5.6"',
        ):
            with self.subTest(manifest=manifest), self.assertRaises(PackageError):
                package_version(manifest)
        update_src = (PACKAGING.parent / "native" / "update.blood").read_text(
            encoding="utf-8"
        )
        expected = package_version(
            (PACKAGING.parent / "package.blood").read_text(encoding="utf-8")
        )
        self.assertIn(f'const ROOK_VERSION: str = "{expected}"', update_src)

    def test_host_artifacts_follow_the_release_catalog_order(self):
        catalog = json.loads((PACKAGING / "artifacts.json").read_text(encoding="utf-8"))
        self.assertEqual(
            [
                (target.lower(), name)
                for target, names in ARTIFACTS.items()
                for name in names
            ],
            [(package["platform"], package["filename"]) for package in catalog],
        )

    def test_delivery_leaves_only_current_host_artifacts(self):
        with tempfile.TemporaryDirectory() as scratch:
            stage, dist = Path(scratch) / "staged", Path(scratch) / "dist"
            stage.mkdir()
            dist.mkdir()
            for name in ARTIFACTS["Windows"]:
                (stage / name).write_bytes(b"new package")
            (dist / ARTIFACTS["macOS"][0]).write_bytes(b"previous host")
            deliver(stage, dist, ARTIFACTS["Windows"])
            self.assertCountEqual(
                [path.name for path in dist.iterdir()], ARTIFACTS["Windows"]
            )
            self.assertTrue(
                all(path.read_bytes() == b"new package" for path in dist.iterdir())
            )

    def test_delivery_refuses_empty_artifacts_and_preserves_previous_output(self):
        name = ARTIFACTS["macOS"][0]
        with tempfile.TemporaryDirectory() as scratch:
            stage, dist = Path(scratch) / "staged", Path(scratch) / "dist"
            stage.mkdir()
            dist.mkdir()
            (stage / name).touch()
            (dist / name).write_bytes(b"previous build")
            with self.assertRaisesRegex(PackageError, "missing or empty"):
                deliver(stage, dist, (name,))
            self.assertEqual((dist / name).read_bytes(), b"previous build")

    def test_payload_verification_checks_bytes_and_permissions(self):
        with tempfile.TemporaryDirectory() as scratch:
            source, extracted = Path(scratch) / "source", Path(scratch) / "extracted"
            source.mkdir()
            extracted.mkdir()
            (source / "rook").write_bytes(b"binary")
            (extracted / "rook").write_bytes(b"binary")
            stamp = (extracted / "rook").stat().st_mtime_ns
            check_payload(source, extracted)
            if os.name != "nt":
                (source / "rook").chmod(0o755)
                with self.assertRaisesRegex(PackageError, "lost executable bit"):
                    check_payload(source, extracted)
            (extracted / "rook").write_bytes(b"broken")
            # A same-size replacement can land within one filesystem clock tick.
            os.utime(extracted / "rook", ns=(stamp, stamp))
            with self.assertRaisesRegex(PackageError, "missing or changed file"):
                check_payload(source, extracted)

    def test_windows_validation_uses_pe_machine_and_subsystem(self):
        with tempfile.TemporaryDirectory() as scratch:
            executable = Path(scratch) / "Rook.exe"
            dos = b"MZ" + bytes(58) + b"\x40\x00\x00\x00"
            pe = b"PE\0\0\x64\x86" + bytes(18)
            optional = bytes(68) + b"\x02\x00"
            executable.write_bytes(dos + pe + optional)
            self.assertEqual(pe_header(executable), (0x8664, 2))
            executable.write_bytes(dos + pe)
            with self.assertRaisesRegex(PackageError, "invalid Windows PE header"):
                pe_header(executable)
