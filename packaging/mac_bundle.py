"""Build the same executable and resources for local builds and the release DMG."""

import os
import plistlib
import shutil

from common import PACKAGING, ROOT, build_executable, project_version, require, run


def build_bundle(contents, version, env):
    executable = contents / "MacOS" / "Rook"
    native = {**env, "MACOSX_DEPLOYMENT_TARGET": "15.0"}
    if "ROOK_MAC_RELEASE_CC" in env:
        native["BLOOD_CC"] = env["ROOK_MAC_RELEASE_CC"]
    build_executable(executable, native)
    stage_resources(contents, version)
    return executable


def stage_resources(contents, version):
    metadata = plistlib.loads((ROOT / "mac/Info.plist").read_bytes())
    metadata.update(CFBundleVersion=version, CFBundleShortVersionString=version)
    (contents / "Info.plist").write_bytes(plistlib.dumps(metadata))
    resources = contents / "Resources"
    resources.mkdir(exist_ok=True)
    shutil.copyfile(PACKAGING / "rook.icns", resources / "Rook.icns")


def verify_icon(contents, scratch):
    metadata = plistlib.loads((contents / "Info.plist").read_bytes())
    require(
        metadata.get("CFBundleIconFile") == "Rook.icns", "Missing Rook.icns declaration"
    )
    icon = contents / "Resources/Rook.icns"
    require(
        icon.is_file() and icon.read_bytes() == (PACKAGING / "rook.icns").read_bytes(),
        f"Missing or changed app icon: {icon}",
    )
    iconset = scratch / "Rook.iconset"
    run("iconutil", "--convert", "iconset", "--output", iconset, icon)
    for size in (16, 32, 128, 256, 512):
        for scale in ("", "@2x"):
            image = iconset / f"icon_{size}x{size}{scale}.png"
            require(
                image.is_file() and image.stat().st_size, f"Missing icon: {image.name}"
            )


if __name__ == "__main__":
    build_bundle(ROOT / "build/Rook.app/Contents", project_version(), os.environ)
