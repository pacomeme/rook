"""Regenerate the shipped icons from rook.svg on macOS.

Run `python3 packaging/generate_icons.py` with Pillow 11.3.0 installed
(`python3 -m pip install Pillow==11.3.0` in an optional virtual environment).
The script uses macOS sips for SVG rendering and iconutil for ICNS assembly.
"""

import io
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image

PACKAGING = Path(__file__).resolve().parent
MAC_POINTS = (16, 32, 128, 256, 512)
WINDOWS_PIXELS = (16, 20, 24, 32, 40, 48, 64, 128, 256)
MICRO_OUTLINE = (
    (11, 11),
    (19, 11),
    (19, 19),
    (28, 19),
    (28, 11),
    (36, 11),
    (36, 19),
    (45, 19),
    (45, 11),
    (53, 11),
    (53, 24),
    (42, 31),
    (42, 42),
    (50, 47),
    (50, 52),
    (14, 52),
    (14, 47),
    (22, 42),
    (22, 31),
    (11, 24),
)

ET.register_namespace("", "http://www.w3.org/2000/svg")


def render(size: int, macos: bool, scratch: Path) -> Image.Image:
    svg = ET.parse(PACKAGING / "rook.svg")
    canvas = svg.getroot()
    tile = canvas.find("{*}rect")
    mark = canvas.find("{*}path")
    assert tile is not None and mark is not None, "rook.svg needs a tile and rook path"
    view_box = canvas.get("viewBox")
    assert view_box == "0 0 64 64", f"expected rook.svg's 64-unit grid, got {view_box}"

    # The Mac tile occupies 824 points on Apple's 1024-point icon grid.
    # Keep at least one clear pixel around the tile at the smallest sizes.
    inset = 1 if size == 16 else max(1, size * (100 / 1024 if macos else 1 / 32))
    tile_pixels = size - 2 * inset
    viewport = 64 * size / tile_pixels
    margin = (viewport - 64) / 2
    canvas.set("viewBox", f"{-margin} {-margin} {viewport} {viewport}")
    if macos:
        tile.set("rx", "14")
    if tile_pixels < 32:
        # Widen the notches and center the fine strokes on physical pixels.
        pixels_per_unit = tile_pixels / 64

        def snap(point: int) -> float:
            center = int(inset + point * pixels_per_unit) + 0.5
            return (center - inset) / pixels_per_unit

        points = " ".join(f"{snap(x)},{snap(y)}" for x, y in MICRO_OUTLINE)
        mark.set("d", f"M{points}z")
        mark.set("stroke-width", str(1.15 / pixels_per_unit))

    samples = size * 4
    canvas.set("width", str(samples))
    canvas.set("height", str(samples))
    source = scratch / "render.svg"
    raster = scratch / "render.png"
    svg.write(source, encoding="utf-8")
    subprocess.run(
        ["/usr/bin/sips", "-s", "format", "png", source, "--out", raster],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=30,
    )
    with Image.open(raster) as image:
        assert image.size == (samples, samples), (
            f"sips returned {image.size} for {samples}px SVG"
        )
        return image.convert("RGBA").resize((size, size), Image.Resampling.BOX)


def dib(image: Image.Image) -> bytes:
    size = image.width
    # ICO stores bottom-up BGRA followed by a bottom-up 1-bit AND mask.
    pixels = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM).tobytes("raw", "BGRA")
    stride = ((size + 31) // 32) * 4
    mask = bytearray(stride * size)
    for y in range(size):
        for x in range(size):
            alpha = pixels[(y * size + x) * 4 + 3]
            if alpha == 0:
                mask[y * stride + x // 8] |= 0x80 >> (x % 8)

    # BI_RGB permits a zero sizeImage; the doubled height includes the mask.
    header = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    return header + pixels + mask


def windows_icon(scratch: Path) -> bytes:
    directory = bytearray(struct.pack("<HHH", 0, 1, len(WINDOWS_PIXELS)))
    images = bytearray()
    offset = len(directory) + 16 * len(WINDOWS_PIXELS)
    for size in WINDOWS_PIXELS:
        image = render(size, macos=False, scratch=scratch)
        if size == 256:
            png = io.BytesIO()
            image.save(png, format="PNG")
            payload = png.getvalue()
        else:
            payload = dib(image)
        dimension = size % 256  # A zero dimension represents 256 pixels.
        directory.extend(
            struct.pack(
                "<BBBBHHII", dimension, dimension, 0, 0, 1, 32, len(payload), offset
            )
        )
        images.extend(payload)
        offset += len(payload)
    return bytes(directory + images)


def compress_icns(data: bytes) -> bytes:
    """Recompress iconutil's PNGs losslessly, preserving its native small icons."""
    output = bytearray(b"icns\0\0\0\0")
    offset = 8
    while offset < len(data):
        tag, size = struct.unpack_from(">4sI", data, offset)
        if size < 8 or offset + size > len(data):
            raise ValueError(f"invalid ICNS element {tag!r} of size {size}")
        payload = data[offset + 8 : offset + size]
        if payload.startswith(b"\x89PNG\r\n\x1a\n"):
            png = io.BytesIO()
            with Image.open(io.BytesIO(payload)) as image:
                image.save(png, format="PNG", optimize=True)
            payload = png.getvalue()
        output.extend(struct.pack(">4sI", tag, len(payload) + 8))
        output.extend(payload)
        offset += size
    struct.pack_into(">I", output, 4, len(output))
    return bytes(output)


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="rook-icons-") as temporary:
        scratch = Path(temporary)
        iconset = scratch / "rook.iconset"
        iconset.mkdir()
        mac_images = {}
        for points in MAC_POINTS:
            for scale, suffix in ((1, ""), (2, "@2x")):
                size = points * scale
                if size not in mac_images:
                    mac_images[size] = render(size, macos=True, scratch=scratch)
                mac_images[size].save(iconset / f"icon_{points}x{points}{suffix}.png")
        mac_icon = scratch / "rook.icns"
        subprocess.run(
            ["/usr/bin/iconutil", "-c", "icns", iconset, "-o", mac_icon],
            check=True,
            timeout=30,
        )
        ico = windows_icon(scratch)
        (PACKAGING / "rook.icns").write_bytes(compress_icns(mac_icon.read_bytes()))
        (PACKAGING / "rook.ico").write_bytes(ico)


if __name__ == "__main__":
    main()
