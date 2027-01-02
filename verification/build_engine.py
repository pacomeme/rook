"""Build the command-line engines without the desktop package's native UI."""

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", choices=("uci", "strength"))
    engine = parser.parse_args().engine
    output = ROOT / "build" / f"rook-{engine}"
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="rook-engine-") as scratch:
        stage = Path(scratch)
        for source in (ROOT / "chess").glob("*.blood"):
            if not source.name.endswith("_tests.blood"):
                shutil.copyfile(source, stage / source.name)
        shutil.copyfile(
            ROOT / "verification" / f"{engine}.blood", stage / f"{engine}.blood"
        )
        if engine == "strength":
            shutil.copyfile(
                ROOT / "verification" / "move_wire.blood", stage / "move_wire.blood"
            )
        (stage / "package.blood").write_text(
            'Package { name: "rook", caps: [.Stdio, .Clock] }\n', encoding="utf-8"
        )
        subprocess.run(
            [
                "blood",
                "build",
                f"rook.{engine}.main",
                "--release",
                "--opt",
                "z",
                "--lto",
                "full",
                "-o",
                output,
            ],
            cwd=stage,
            check=True,
            timeout=900,
        )


if __name__ == "__main__":
    main()
