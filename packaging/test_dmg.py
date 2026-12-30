"""Check the Finder assets survive staging and the macOS DMG round trip."""

import os
import plistlib
import sys
import tempfile
import unittest
from pathlib import Path

from common import PackageError, run
from dmg import create, mounted, prepare, verify, verify_files


class DmgTests(unittest.TestCase):
    def test_stages_only_hidden_finder_assets(self):
        with tempfile.TemporaryDirectory() as scratch:
            stage = Path(scratch)
            app = stage / "Rook.app"
            app.mkdir()
            prepare(stage)
            prepare(stage)
            self.assertCountEqual(
                [path.name for path in stage.iterdir()],
                ["Rook.app", ".DS_Store", ".background.tiff", ".VolumeIcon.icns"],
            )
            verify_files(stage)

    def test_rejects_missing_or_modified_assets(self):
        with tempfile.TemporaryDirectory() as scratch:
            stage = Path(scratch)
            for name in (".DS_Store", ".background.tiff", ".VolumeIcon.icns"):
                with self.subTest(name=name):
                    prepare(stage)
                    asset = stage / name
                    asset.write_bytes(b"changed")
                    with self.assertRaisesRegex(PackageError, "missing or changed"):
                        verify_files(stage)
                    asset.unlink()
                    with self.assertRaisesRegex(PackageError, "missing or changed"):
                        verify_files(stage)

    @unittest.skipUnless(sys.platform == "darwin", "hdiutil requires macOS")
    def test_finder_assets_survive_a_readonly_hfs_dmg(self):
        with tempfile.TemporaryDirectory() as scratch:
            stage = Path(scratch)
            volume = stage / "volume"
            (volume / "Rook.app").mkdir(parents=True)
            (volume / "Applications").symlink_to("/Applications")
            dmg = stage / "Rook.dmg"
            mount = stage / "mounted"
            mount.mkdir()
            create(volume, dmg, mount, os.environ)
            info = plistlib.loads(
                run("hdiutil", "imageinfo", "-plist", dmg, capture=True).encode()
            )
            self.assertEqual(info["Format"], "ULMO")
            # This fixture has an empty app. Keep the installer artwork small.
            self.assertLess(dmg.stat().st_size, 200_000)
            with mounted(dmg, mount, "-readonly"):
                verify(mount, os.environ)
                self.assertTrue((mount / "Rook.app").is_dir())
                self.assertEqual(
                    (mount / "Applications").readlink(), Path("/Applications")
                )


if __name__ == "__main__":
    unittest.main()
