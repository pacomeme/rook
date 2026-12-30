# Update the Rook installer window

Edit `background.svg` for the artwork and `generate.py` for the Finder window
and icon positions. The generator places the outline from `../rook.svg` into
the artwork and renders a TIFF at 1× and 2× for Finder. Regenerate both checked-in
files on macOS from the repository root:

```sh
uv run --no-project --python 3.11 --with ds-store==1.3.4 --with mac-alias==2.2.4 \
  --with resvg-py==0.2.6 --with Pillow==11.3.0 \
  python packaging/dmg/generate.py
python3 -m unittest discover -s packaging -p 'test_dmg.py'
```

`uv` and the Python libraries are only for regeneration. Packaging copies the
finished assets and needs neither Finder nor a logged-in desktop. Keep the
image's HFS+ volume name `Rook`: the Finder template refers to `.background.tiff`
relative to that volume, without a build path or a file ID. The two visible
items are the package's real `Rook.app` and `Applications` link.

To review a layout change, open the read-only `Rook` volume in Finder and
confirm both icons sit in their outlined areas above their native labels. The
automated test checks that both assets survive the image round trip byte for byte.
