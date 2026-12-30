"""Stage and check the branded Finder layout without using Finder itself."""

from contextlib import contextmanager
from pathlib import Path
from shutil import copyfile

from common import PACKAGING, require, run

ASSETS = PACKAGING / "dmg"
FINDER_FILES = (
    (ASSETS / "Finder.dsstore", ".DS_Store"),
    (ASSETS / "background.tiff", ".background.tiff"),
    (PACKAGING / "rook.icns", ".VolumeIcon.icns"),
)


def prepare(volume: Path) -> None:
    """Add Finder assets to the staging directory for the Rook HFS+ volume."""
    for asset, name in FINDER_FILES:
        target = volume / name
        require(not target.is_symlink(), f"unexpected DMG staging link: {target}")
        copyfile(asset, target)


def verify_files(mount: Path) -> None:
    """Raise PackageError if the mounted DMG lost or changed a Finder asset."""
    for asset, name in FINDER_FILES:
        mounted = mount / name
        require(
            mounted.is_file()
            and not mounted.is_symlink()
            and mounted.read_bytes() == asset.read_bytes(),
            f"DMG Finder asset is missing or changed: {name}",
        )


def host_tools(env):
    # Nix's SDK lacks the Xcode tools behind the SetFile and GetFileInfo shims.
    return {k: v for k, v in env.items() if k not in ("DEVELOPER_DIR", "SDKROOT")}


def verify(mount, env):
    verify_files(mount)
    flag = run("GetFileInfo", "-aC", mount, capture=True, env=host_tools(env))
    require(flag.strip() == "1", "DMG custom volume icon flag is missing")


@contextmanager
def mounted(image, mount, mode):
    run(
        "hdiutil",
        "attach",
        mode,
        "-nobrowse",
        "-noautoopen",
        "-mountpoint",
        mount,
        image,
    )
    try:
        yield
    finally:
        run("hdiutil", "detach", mount)


def create(volume, image, mount, env):
    """Compress only after Finder's custom volume icon flag is set."""
    prepare(volume)
    writable = volume.parent / "writable.dmg"
    run(
        "hdiutil",
        "create",
        "-volname",
        "Rook",
        "-srcfolder",
        volume,
        "-fs",
        "HFS+",
        "-layout",
        "NONE",
        "-format",
        "UDRW",
        writable,
    )
    # -srcfolder drops the source directory's custom icon flag.
    with mounted(writable, mount, "-readwrite"):
        run("SetFile", "-a", "C", mount, env=host_tools(env))
    # macOS 10.15+ can mount LZMA-compressed images directly.
    run("hdiutil", "convert", writable, "-format", "ULMO", "-o", image)
