"""Install a pinned Blood compiler and standard library for CI."""

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def toolchain_version(manifest):
    pins = re.findall(
        r'^[ \t]*toolchain:[ \t]*"([0-9]+\.[0-9]+\.[0-9]+)"[ \t]*\r?$', manifest, re.M
    )
    if len(pins) != 1:
        raise ValueError(
            "package.blood must declare exactly one Blood toolchain version"
        )
    return pins[0]


def host_system(system, machine):
    machine = machine.lower()
    machine = {"amd64": "x86_64", "arm64": "aarch64"}.get(machine, machine)
    return f"{machine}-{system.lower()}"


def sha256_digest(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def download(url, destination):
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
            destination,
            url,
        ],
        check=True,
        timeout=365,
    )


def verified_archive(url, sha256, archive, cache):
    cached = cache / archive.name if cache is not None else None
    if cached is not None:
        try:
            # Verify the private copy that will be unpacked, even if another
            # installer refreshes the shared cache at the same time.
            shutil.copyfile(cached, archive)
        except FileNotFoundError:
            pass
        else:
            if sha256_digest(archive) == sha256:
                return

    download(url, archive)
    digest = sha256_digest(archive)
    if digest != sha256:
        raise ValueError(f"{archive.name}: expected SHA-256 {sha256}, got {digest}")

    if cached is not None:
        cache.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".rook-blood-", dir=cache) as temp:
            staged = Path(temp, archive.name)
            shutil.copyfile(archive, staged)
            staged.replace(cached)


def unpack_verified(url, sha256, destination, expected_paths, cache=None):
    if destination.exists() or destination.is_symlink():
        raise ValueError(f"install destination already exists: {destination}")

    with tempfile.TemporaryDirectory(prefix="rook-ci-", dir=destination.parent) as temp:
        archive = Path(temp, url.rsplit("/", 1)[-1])
        verified_archive(url, sha256, archive, cache)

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


def release_for(system):
    manifest = (ROOT / "package.blood").read_text(encoding="utf-8")
    version = toolchain_version(manifest)
    catalog = json.loads((ROOT / "blood-archives.json").read_text(encoding="utf-8"))
    try:
        return version, catalog[version][system]
    except KeyError:
        raise ValueError(f"No Blood {version} archive pinned for {system}") from None


def install_blood(version, release, destination, cache):
    archive = f"blood-{version}-{release['platform']}.{release['extension']}"
    url = f"https://github.com/anomalyco/blood/releases/download/v{version}/{archive}"
    expected_paths = (release["compiler"], f"{release['stdStore']}/sysroot.k2")
    unpack_verified(url, release["sha256"], destination, expected_paths, cache)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("destination", type=Path, nargs="?")
    mode.add_argument("--cache-key", action="store_true")
    args = parser.parse_args()
    system = host_system(platform.system(), platform.machine())
    try:
        version, release = release_for(system)
        if args.cache_key:
            print(f"{version}-{release['sha256']}")
            return
        cache_root = os.environ.get("ROOK_DOWNLOAD_CACHE")
        cache = (Path(cache_root) / "blood").resolve() if cache_root else None
        if cache is not None and (cache == ROOT or ROOT in cache.parents):
            raise ValueError("ROOK_DOWNLOAD_CACHE must be outside the checkout")
        install_blood(version, release, args.destination.absolute(), cache)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Blood install failed: {error}\n")


if __name__ == "__main__":
    main()
