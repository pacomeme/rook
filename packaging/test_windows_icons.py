"""Check icon directory and image matching without a Windows SDK."""

import struct
import unittest

from common import PACKAGING, PackageError
from windows_icons import check_icon


def icon_fixture():
    ico = (PACKAGING / "rook.ico").read_bytes()
    count = struct.unpack_from("<H", ico, 4)[0]
    group_directory = bytearray(ico[:6])
    resources = {}
    # Model a resource compiler replacing ICO offsets with arbitrary ordinals.
    for index in range(count):
        start = 6 + 16 * index
        length, offset = struct.unpack_from("<II", ico, start + 8)
        resource_id = 100 + index
        group_directory.extend(ico[start : start + 12] + struct.pack("<H", resource_id))
        resources[3, resource_id] = ico[offset : offset + length]
    resources[14, "MAINICON"] = bytes(group_directory)
    return ico, resources


class WindowsIconTests(unittest.TestCase):
    def test_matching_icon_group_and_referenced_images_pass(self):
        ico, resources = icon_fixture()
        check_icon(ico, lambda kind, name: resources[kind, name], "MAINICON")

    def test_default_or_incomplete_group_fails(self):
        ico, resources = icon_fixture()
        resources[14, "MAINICON"] = resources[14, "MAINICON"][:-14]
        with self.assertRaisesRegex(PackageError, "expected 9 images in icon group"):
            check_icon(ico, lambda kind, name: resources[kind, name], "MAINICON")

    def test_matching_directory_with_wrong_pixels_fails(self):
        ico, resources = icon_fixture()
        resources[3, 108] = bytes(len(resources[3, 108]))
        with self.assertRaisesRegex(PackageError, "image differs at 256x256"):
            check_icon(ico, lambda kind, name: resources[kind, name], "MAINICON")

    def test_matching_group_missing_required_size_fails(self):
        ico, resources = icon_fixture()
        last = 6 + 8 * 16
        ico = ico[:last] + b"\x80\x80" + ico[last + 2 :]
        with self.assertRaisesRegex(PackageError, "duplicate ICO size: 128x128"):
            check_icon(ico, lambda kind, name: resources[kind, name], "MAINICON")
