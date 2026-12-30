# Update the Rook installer window

Edit `background.svg` for the artwork and `generate.py` for the Finder window
and icon positions. The generator places the outline from `../rook.svg` into
the artwork and renders a TIFF at 1× and 2× for Finder. Regenerate both checked-in
files on Apple silicon macOS from the repository root, using uv and Python 3.11
from the `.#assets` shell:

```sh
nix develop .#assets --command bash -c \
  'uv run --locked --python "$(command -v python3.11)" --script packaging/dmg/generate.py'
nix develop .#static --command python3 -B -m unittest discover -s packaging -p 'test_dmg.py'
```

When changing a dependency in the script, refresh its lock with
`nix develop .#assets --command uv lock --script packaging/dmg/generate.py`.

`uv` and the Python libraries are only for regeneration. Packaging copies the
finished assets and needs neither Finder nor a logged-in desktop. Keep the
image's HFS+ volume name `Rook`: the Finder template refers to `.background.tiff`
relative to that volume, without a build path or a file ID. The two visible
items are the package's real `Rook.app` and `Applications` link.

To review a layout change, open the read-only `Rook` volume in Finder and
confirm both icons sit in their outlined areas above their native labels. The
automated test checks that both assets survive the image round trip byte for byte.
