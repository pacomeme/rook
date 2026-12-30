"""Install a pinned Blood compiler and standard library for CI."""

import argparse
import hashlib
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BLOOD_ARCHIVES = {
    "Linux": (
        "blood-0.0.26-linux-x86_64.tar.gz",
        "48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6",
        "blood",
        "std-store/sysroot.k2",
    ),
    "Windows": (
        "blood-0.0.26-windows-x86_64.zip",
        "99ce754484151e748bb0a02d67c5e2889c25ba56f1b1a805a28bc4d96d3f3cbb",
        "bin/blood.exe",
        "share/blood/std-store/sysroot.k2",
    ),
}


def unpack_verified(url, sha256, destination, expected_paths):
    if destination.exists():
        raise ValueError(f"install destination already exists: {destination}")

    with tempfile.TemporaryDirectory(prefix="rook-ci-", dir=destination.parent) as temp:
        archive = Path(temp, url.rsplit("/", 1)[-1])
        subprocess.run(
            [
                "curl",
                "--fail",
                "--silent",
                "--show-error",
                "--location",
                "--retry",
                "3",
                "--connect-timeout",
                "15",
                "--max-time",
                "120",
                "--retry-max-time",
                "240",
                "--output",
                archive,
                url,
            ],
            check=True,
            timeout=365,
        )
        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != sha256:
            raise ValueError(f"{archive.name}: expected SHA-256 {sha256}, got {digest}")

        unpacked = Path(temp, "unpacked")
        if archive.name.endswith(".tar.gz"):
            shutil.unpack_archive(archive, unpacked, filter="data")
        else:
            shutil.unpack_archive(archive, unpacked)
        for name in expected_paths:
            path = unpacked / name
            if not path.is_file() or not path.stat().st_size:
                raise ValueError(f"{archive.name}: missing or empty {name}")
        unpacked.rename(destination)
        print(f"Verified and extracted {archive.name} to {destination}")


def install_blood(system, destination):
    manifest = (ROOT / "package.blood").read_text(encoding="utf-8")
    pins = re.findall(r'(?m)^\s*toolchain:\s*"(\d+\.\d+\.\d+)"', manifest)
    archive, sha256, compiler, sysroot = BLOOD_ARCHIVES[system]
    if len(pins) != 1 or not archive.startswith(f"blood-{pins[0]}-"):
        raise ValueError(
            f"{archive} does not match package.blood's toolchain pin: {pins}"
        )

    url = f"https://github.com/anomalyco/blood/releases/download/v{pins[0]}/{archive}"
    unpack_verified(url, sha256, destination, (compiler, sysroot))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    system = platform.system()
    if system not in BLOOD_ARCHIVES or platform.machine().lower() not in (
        "amd64",
        "x86_64",
    ):
        parser.error(f"unsupported CI host: {system} {platform.machine()}")

    install_blood(system, args.destination.resolve())


if __name__ == "__main__":
    main()
