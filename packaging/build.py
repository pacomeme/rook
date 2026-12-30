"""Build and inspect Rook's native packages on the current host."""

import argparse
import json
import os
import platform
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from common import (
    NOTICE,
    PACKAGING,
    ROOT,
    PackageError,
    build_executable,
    build_info,
    check_payload,
    require,
    run,
    tool,
)

ARTIFACTS = {
    "macOS": ("Rook-macos-arm64.dmg",),
    "Windows": ("Rook-windows-x64.zip", "Rook-windows-x64.exe"),
    "Linux": ("Rook-linux-x64.AppImage", "Rook-linux-x64.deb"),
}


def package_version(manifest):
    versions = re.findall(
        r'(?m)^\s*version:\s*"([^"]+)"\s*,?\s*(?://[^\n]*)?$', manifest
    )
    require(
        len(versions) == 1
        and re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", versions[0]),
        "package.blood must contain one numeric major.minor.patch version",
    )
    return versions[0]


def host_target(system, machine):
    if system == "Darwin" and machine.lower() == "arm64":
        return "macOS"
    if system in ("Linux", "Windows") and machine.lower() in ("amd64", "x86_64"):
        return system
    raise PackageError(f"unsupported packaging host: {system} {machine}")


def macos(stage, output, version, env, identity, notary_profile):
    require(
        not identity or identity.startswith("Developer ID Application: "),
        "--mac-sign-identity must name a Developer ID Application certificate",
    )
    require(
        not notary_profile or identity,
        "--mac-notary-profile requires --mac-sign-identity",
    )

    volume = stage / "volume"
    bundle = volume / "Rook.app"
    contents = bundle / "Contents"
    executable = contents / "MacOS" / "Rook"
    build_executable(executable, {**env, "MACOSX_DEPLOYMENT_TARGET": "15.0"})
    require(
        run("lipo", "-archs", executable, capture=True).strip() == "arm64",
        "expected an arm64 Mach-O",
    )
    load_commands = run("otool", "-l", executable, capture=True)
    require(
        re.search(r"(?m)^\s+minos 15\.0\s*$", load_commands),
        f"expected a macOS 15.0 deployment target:\n{load_commands}",
    )

    metadata = plistlib.loads((ROOT / "mac" / "Info.plist").read_bytes())
    metadata.update(
        CFBundleVersion=version,
        CFBundleShortVersionString=version,
        LSMinimumSystemVersion="15.0",
    )
    (contents / "Info.plist").write_bytes(plistlib.dumps(metadata))
    (contents / "Resources").mkdir()
    build_info(contents / "Resources", version, env)
    shutil.copyfile(ROOT / "LICENSE", contents / "Resources" / "LICENSE")
    shutil.copyfile(ROOT / NOTICE, contents / "Resources" / NOTICE)

    if identity:
        run(
            "codesign",
            "--force",
            "--timestamp",
            "--options",
            "runtime",
            "--sign",
            identity,
            bundle,
        )
    else:
        # Apple silicon needs a valid code signature even for a private test build.
        run("codesign", "--force", "--sign", "-", bundle)
    (volume / "Applications").symlink_to("/Applications")
    dmg = output / ARTIFACTS["macOS"][0]
    run(
        "hdiutil",
        "create",
        "-volname",
        "Rook",
        "-srcfolder",
        volume,
        "-fs",
        "HFS+",
        "-format",
        "UDZO",
        dmg,
    )

    if identity:
        run("codesign", "--timestamp", "--sign", identity, dmg)
        run("codesign", "--verify", "--strict", dmg)
    if notary_profile:
        result = run(
            "xcrun",
            "notarytool",
            "submit",
            dmg,
            "--keychain-profile",
            notary_profile,
            "--wait",
            "--timeout",
            "30m",
            "--output-format",
            "json",
            capture=True,
            timeout=1860,
        )
        receipt = json.loads(result)
        require(receipt.get("status") == "Accepted", f"notarization failed: {receipt}")
        run("xcrun", "stapler", "staple", dmg)
        run("xcrun", "stapler", "validate", dmg)

    run("hdiutil", "verify", dmg)
    mount = stage / "mounted"
    mount.mkdir()
    run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg)
    try:
        mounted_bundle = mount / bundle.name
        check_payload(bundle, mounted_bundle)
        require(
            (mount / "Applications").readlink() == Path("/Applications"),
            "DMG is missing its Applications link",
        )
        run("codesign", "--verify", "--strict", mounted_bundle)
    finally:
        run("hdiutil", "detach", mount)


def pe_header(executable):
    with executable.open("rb") as stream:
        header = stream.read(64)
        require(
            len(header) == 64 and header.startswith(b"MZ"),
            f"expected a Windows executable: {executable}",
        )
        stream.seek(struct.unpack_from("<I", header, 60)[0])
        header = stream.read(24 + 70)
    require(
        len(header) == 94 and header.startswith(b"PE\0\0"),
        f"invalid Windows PE header: {executable}",
    )
    machine = struct.unpack_from("<H", header, 4)[0]
    subsystem = struct.unpack_from("<H", header, 24 + 68)[0]
    return machine, subsystem


def windows(stage, output, version, env):
    if env.get("ROOK_ISCC"):
        iscc = tool(env["ROOK_ISCC"])
    else:
        default = (
            Path(env.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
            / "Inno Setup 6"
            / "ISCC.exe"
        )
        iscc = shutil.which("ISCC.exe") or tool(default)

    payload = stage / "payload"
    executable = payload / "Rook.exe"
    build_executable(executable, env)
    require(
        pe_header(executable) == (0x8664, 2), "expected an x64 Windows GUI executable"
    )
    shutil.copyfile(ROOT / "LICENSE", payload / "LICENSE")
    shutil.copyfile(ROOT / NOTICE, payload / NOTICE)
    (payload / "VERSION.txt").write_text(f"{version}\n", encoding="ascii")
    build_info(payload, version, env)

    portable, installer = (output / name for name in ARTIFACTS["Windows"])
    with zipfile.ZipFile(portable, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(payload.iterdir()):
            archive.write(path, f"Rook/{path.name}")
    with zipfile.ZipFile(portable) as archive:
        archive.extractall(stage / "unpacked")
    check_payload(payload, stage / "unpacked" / "Rook")

    setup = stage / "rook.iss"
    shutil.copyfile(PACKAGING / setup.name, setup)
    run(iscc, "/Qp", f"/DRookVersion={version}", f"/O{output}", setup, cwd=stage)
    # Inno Setup 6's bootstrapping EXE can be x86 even when it installs only on x64.
    machine, subsystem = pe_header(installer)
    require(
        machine in (0x14C, 0x8664) and subsystem == 2,
        "expected an Inno Setup GUI installer",
    )


def deliver(staged, destination, names):
    require(
        {path.name for path in staged.iterdir()} == set(names),
        f"expected exactly {', '.join(names)} in staging",
    )
    for name in names:
        artifact = staged / name
        require(
            artifact.is_file() and artifact.stat().st_size > 0,
            f"artifact is missing or empty: {name}",
        )

    known = {name for artifacts in ARTIFACTS.values() for name in artifacts}
    require(
        not destination.is_symlink(), f"expected a real output directory: {destination}"
    )
    previous = staged.parent / "previous-dist"
    if destination.exists():
        for path in destination.iterdir():
            require(
                path.name in known and path.is_file() and not path.is_symlink(),
                f"unexpected file in {destination}: {path.name}",
            )
        destination.rename(previous)
    try:
        staged.rename(destination)
    except OSError:
        if previous.exists():
            previous.rename(destination)
        raise
    for name in names:
        print(destination / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check-linux",
        action="store_true",
        help="run portable CI checks with the Linux desktop toolchain before packaging",
    )
    parser.add_argument(
        "--mac-sign-identity", help="Developer ID Application identity (macOS only)"
    )
    parser.add_argument(
        "--mac-notary-profile", help="notarytool keychain profile (macOS only)"
    )
    args = parser.parse_args()
    try:
        target = host_target(platform.system(), platform.machine())
        require(
            not args.check_linux or target == "Linux", "--check-linux requires Linux"
        )
        require(
            target == "macOS"
            or not (args.mac_sign_identity or args.mac_notary_profile),
            "macOS signing options require an arm64 Mac",
        )
        version = package_version((ROOT / "package.blood").read_text(encoding="utf-8"))
        notice = ROOT / NOTICE
        require(
            notice.is_file() and notice.stat().st_size > 0, f"missing or empty {NOTICE}"
        )
        env = dict(os.environ)
        env["BLOOD_TOOLCHAIN_AUTO"] = "0"
        build = ROOT / "build"
        build.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".packaging-", dir=build) as scratch:
            stage = Path(scratch)
            output = stage / "dist"
            output.mkdir()
            if target == "macOS":
                macos(
                    stage,
                    output,
                    version,
                    env,
                    args.mac_sign_identity,
                    args.mac_notary_profile,
                )
            elif target == "Windows":
                windows(stage, output, version, env)
            else:
                from linux import linux

                linux(stage, output, ARTIFACTS[target], version, env, args.check_linux)
            deliver(output, build / "dist", ARTIFACTS[target])
    except (
        PackageError,
        OSError,
        subprocess.TimeoutExpired,
        zipfile.BadZipFile,
        json.JSONDecodeError,
    ) as error:
        print(f"Rook packaging: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
