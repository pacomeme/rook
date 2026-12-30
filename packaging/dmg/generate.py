"""Regenerate the Finder template and artwork; see README.md for prerequisites."""

import datetime
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree

from ds_store import DSStore
from mac_alias import (
    ALIAS_EJECTABLE_DISK,
    ALIAS_HFS_VOLUME_SIGNATURE,
    ALIAS_KIND_FILE,
    ALIAS_NO_CNID,
    Alias,
    TargetInfo,
    VolumeInfo,
)

HERE = Path(__file__).resolve().parent
WIDTH, HEIGHT = 640, 396
TITLE_BAR = 32
BACKGROUND = ".background.tiff"
SVG = "http://www.w3.org/2000/svg"


def make_background():
    ElementTree.register_namespace("", SVG)
    artwork = ElementTree.parse(HERE / "background.svg")
    brand = ElementTree.parse(HERE.parent / "rook.svg")
    mark = brand.find(f"{{{SVG}}}path")
    placement = artwork.find(f".//{{{SVG}}}g[@id='rook-mark']")
    if mark is None or placement is None:
        raise ValueError("missing rook outline or background mark placement")
    placement.append(mark)
    with tempfile.TemporaryDirectory() as scratch:
        source = Path(scratch) / "background.svg"
        images = []
        for scale in (1, 2):
            rendered = source.with_name("rendered.tiff")
            compressed = source.with_name(f"background-{scale}x.tiff")
            root = artwork.getroot()
            root.set("width", str(WIDTH * scale))
            root.set("height", str(HEIGHT * scale))
            artwork.write(source, encoding="utf-8")
            subprocess.run(
                ["sips", "-s", "format", "tiff", source, "--out", rendered],
                check=True,
                timeout=30,
            )
            subprocess.run(
                ["tiffutil", "-lzw", rendered, "-out", compressed],
                check=True,
                timeout=30,
            )
            images.append(compressed)
        subprocess.run(
            ["tiffutil", "-cathidpicheck", *images, "-out", HERE / "background.tiff"],
            check=True,
            timeout=30,
        )


def make_template():
    # A path-based alias resolves the leaf on the Rook HFS+ volume. Never store
    # the generation machine's mount path, creation dates, or target inode.
    unknown_date = datetime.datetime(1904, 1, 1, tzinfo=datetime.timezone.utc)
    alias = Alias(
        volume=VolumeInfo(
            name="Rook",
            creation_date=unknown_date,
            fs_type=ALIAS_HFS_VOLUME_SIGNATURE,
            disk_type=ALIAS_EJECTABLE_DISK,
            attribute_flags=0,
            fs_id=b"\0\0",
        ),
        target=TargetInfo(
            kind=ALIAS_KIND_FILE,
            filename=BACKGROUND,
            folder_cnid=2,  # HFS+ root directory
            cnid=ALIAS_NO_CNID,
            creation_date=unknown_date,
            creator_code=b"\0" * 4,
            type_code=b"\0" * 4,
            carbon_path=f"Rook:{BACKGROUND}",
            posix_path=f"/{BACKGROUND}",
        ),
    )
    with DSStore.open(str(HERE / "Finder.dsstore"), "w+") as store:
        root = store["."]
        root["vSrn"] = ("long", 1)
        root["icvl"] = ("type", "icnv")
        root["bwsp"] = {
            "WindowBounds": "{{120, 200}, {%d, %d}}" % (WIDTH, HEIGHT + TITLE_BAR),
            "ContainerShowSidebar": False,
            "PreviewPaneVisibility": False,
            "ShowStatusBar": False,
            "ShowTabView": False,
            "ShowToolbar": False,
            "ShowPathbar": False,
            "ShowSidebar": False,
        }
        root["icvp"] = {
            "viewOptionsVersion": 1,
            "backgroundType": 2,
            "backgroundImageAlias": alias.to_bytes(),
            "backgroundColorRed": 1.0,
            "backgroundColorGreen": 1.0,
            "backgroundColorBlue": 1.0,
            "gridOffsetX": 0.0,
            "gridOffsetY": 0.0,
            "gridSpacing": 100.0,
            "arrangeBy": "none",
            "showIconPreview": False,
            "showItemInfo": False,
            "labelOnBottom": True,
            "textSize": 13.0,
            "iconSize": 92.0,
            "scrollPositionX": 0.0,
            "scrollPositionY": 0.0,
        }
        store["Rook.app"]["Iloc"] = (176, 232)
        store["Applications"]["Iloc"] = (464, 232)


if __name__ == "__main__":
    make_background()
    make_template()
