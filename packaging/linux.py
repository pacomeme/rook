"""Package the Linux desktop build with the matching wgpu-native library."""

import hashlib
import json
import os
import re
import shlex
import shutil
import tempfile
import urllib.request
import zipfile
from contextlib import contextmanager
from pathlib import Path
from time import perf_counter

from common import (
    NOTICE,
    PACKAGING,
    ROOT,
    build_executable,
    build_info,
    check_payload,
    require,
    run,
    tool,
)


DOWNLOAD_LIMIT = 32 * 1024 * 1024


@contextmanager
def phase(name, timing):
    if not timing:
        yield
        return
    start = perf_counter()
    try:
        yield
    finally:
        print(f"Linux packaging: {name}: {perf_counter() - start:.2f}s", flush=True)


def download_cache(env):
    value = env.get("ROOK_DOWNLOAD_CACHE")
    if not value:
        return None
    root = Path(value).expanduser().resolve()
    cache = root / "linux-packaging"
    require(
        not root.is_relative_to(ROOT) and not cache.resolve().is_relative_to(ROOT),
        "ROOK_DOWNLOAD_CACHE must be outside the checkout",
    )
    return cache


def tool_bytes(name, url, digest, cached):
    if cached is not None:
        try:
            with cached.open("rb") as stream:
                contents = stream.read(DOWNLOAD_LIMIT + 1)
        except FileNotFoundError:
            pass
        else:
            if (
                len(contents) <= DOWNLOAD_LIMIT
                and hashlib.sha256(contents).hexdigest() == digest
            ):
                print(f"Using cached {name}", flush=True)
                return contents
            print(f"Ignoring corrupt cached {name}", flush=True)

    print(f"Fetching {name}", flush=True)
    with urllib.request.urlopen(url, timeout=90) as response:
        contents = response.read(DOWNLOAD_LIMIT + 1)
    require(len(contents) <= DOWNLOAD_LIMIT, f"{name} exceeds the download size limit")
    require(
        hashlib.sha256(contents).hexdigest() == digest,
        f"SHA-256 mismatch: {name} ({url})",
    )
    if cached is not None:
        # Concurrent writers can publish only verified bytes for this same digest.
        with tempfile.TemporaryDirectory(
            prefix=".download-", dir=cached.parent
        ) as scratch:
            temporary = Path(scratch) / digest
            temporary.write_bytes(contents)
            temporary.replace(cached)
    return contents


def fetch_tools(directory, cache=None, *, timing=False):
    pins = json.loads((PACKAGING / "linux-tools.json").read_bytes())
    directory.mkdir()
    if cache is not None:
        cache.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in pins.items():
        require(re.fullmatch("[0-9a-f]{64}", digest), f"invalid SHA-256 pin for {name}")
        cached = cache / digest if cache is not None else None
        with phase(name, timing):
            (directory / name).write_bytes(tool_bytes(name, url, digest, cached))


def toolchain(directory, clang, env):
    with zipfile.ZipFile(directory / "wgpu.zip") as archive:
        # Expose only the archive. Blood's isolated native tests clear LD_LIBRARY_PATH.
        for name in (
            "include/webgpu/webgpu.h",
            "include/webgpu/wgpu.h",
            "lib/libwgpu_native.a",
        ):
            archive.extract(name, directory)
    wrapper = directory / "bin" / "rook-clang"
    wrapper.parent.mkdir()
    flags = [
        "-DUI_LINUX_HAS_WGPU=1",
        "-DUI_LINUX_HAS_SHELL=1",
        "-DUI_LINUX_HAS_TEXT=1",
        "-DUI_LINUX_HAS_XRANDR=1",
        f"-I{directory / 'include'}",
        f"-L{directory / 'lib'}",
    ]
    flags.extend(
        shlex.split(run("pkg-config", "--cflags", "gio-2.0", env=env, capture=True))
    )
    # Blood clears CPATH and C_INCLUDE_PATH when compiling native packages.
    wrapper.write_text(
        f'#!/bin/sh\nexec {shlex.join([str(clang), *flags])} "$@"\n', encoding="utf-8"
    )
    wrapper.chmod(0o755)
    return {**env, "BLOOD_CC": str(wrapper)}


def validate_runtime(executable, env):
    with executable.open("rb") as stream:
        header = stream.read(20)
    require(
        header[:6] == b"\x7fELF\x02\x01" and header[18:20] == b"\x3e\x00",
        f"expected an x64 ELF binary: {executable}",
    )
    # Check the renderer before stripping, then inspect the actual shipped ELF.
    symbols = run("nm", "--defined-only", executable, capture=True)
    require(
        re.search(r"(?m) [Tt] wgpuCreateInstance$", symbols),
        "Linux executable must contain the statically linked wgpu-native renderer",
    )
    run("strip", "--strip-all", executable)
    # Blood UI adds /usr/local/lib. The shipped binary needs only system paths.
    run("patchelf", "--remove-rpath", executable)
    require(
        not run("patchelf", "--print-rpath", executable, capture=True).strip(),
        "unexpected Linux runtime search path",
    )
    dependencies = run(
        "patchelf", "--print-needed", executable, capture=True
    ).splitlines()
    require(
        not any("libwgpu_native" in name for name in dependencies),
        "Linux executable depends on shared wgpu-native",
    )
    required = {
        "libwayland-client.so.0",
        "libxcb.so.1",
        "libxcb-randr.so.0",
        "libxkbcommon.so.0",
        "libharfbuzz.so.0",
        "libfontconfig.so.1",
        "libfreetype.so.6",
        "libgio-2.0.so.0",
        "libgobject-2.0.so.0",
    }
    missing = sorted(required.difference(dependencies))
    require(
        not missing,
        f"Rook's desktop or GPU dependencies are missing from ELF: {', '.join(missing)}",
    )
    loader_env = {key: value for key, value in env.items() if not key.startswith("LD_")}
    linked = run("ldd", executable, env=loader_env, capture=True)
    require(
        "not found" not in linked and "libwgpu_native" not in linked,
        f"Unexpected Linux runtime dependencies:\n{linked}",
    )


def debian_dependencies(stage, executable):
    debian = stage / "debian"
    debian.mkdir()
    (debian / "control").write_text(
        "Source: rook\n\nPackage: rook\nArchitecture: amd64\n", encoding="ascii"
    )
    result = run(
        "dpkg-shlibdeps",
        "-O",
        executable,
        cwd=stage,
        capture=True,
    ).strip()
    prefix = "shlibs:Depends="
    require(
        result.startswith(prefix) and "libc6" in result,
        f"unexpected dpkg-shlibdeps output: {result}",
    )
    return result.removeprefix(prefix)


def build_deb(stage, appdir, artifact, version, depends):
    control = appdir / "DEBIAN" / "control"
    control.parent.mkdir()
    control.write_text(
        f"Package: rook\nVersion: {version}\nArchitecture: amd64\n"
        "Maintainer: Rook contributors\nSection: games\nPriority: optional\n"
        f"Depends: {depends}, libvulkan1\nRecommends: mesa-vulkan-drivers\n"
        "Suggests: gsettings-desktop-schemas\n"
        "Description: Rook desktop chessboard\n Play a local game or play against the computer.\n",
        encoding="ascii",
    )
    run("dpkg-deb", "-Zxz", "-z9", "--root-owner-group", "--build", appdir, artifact)
    fields = run(
        "dpkg-deb",
        "--field",
        artifact,
        "Package",
        "Architecture",
        "Version",
        capture=True,
    )
    require(
        set(fields.splitlines())
        == {"Package: rook", "Architecture: amd64", f"Version: {version}"},
        f"unexpected Debian package metadata:\n{fields}",
    )
    extracted = stage / "extracted-deb"
    run("dpkg-deb", "--extract", artifact, extracted)
    check_payload(appdir / "usr", extracted / "usr")
    shutil.rmtree(control.parent)


def build_appimage(stage, appdir, tools, artifact, version, env):
    apprun = appdir / "AppRun"
    shutil.copyfile(PACKAGING / apprun.name, apprun)
    apprun.chmod(0o755)
    (appdir / "rook.desktop").symlink_to("usr/share/applications/rook.desktop")
    (appdir / "rook.svg").symlink_to("usr/share/icons/hicolor/scalable/apps/rook.svg")
    shutil.copyfile(
        tools / "appimage-runtime.LICENSE",
        appdir / "usr/share/doc/rook/appimage-runtime.LICENSE",
    )

    appimagetool = tools / "appimagetool.AppImage"
    appimagetool.chmod(0o755)
    image_env = {
        **env,
        "ARCH": "x86_64",
        "VERSION": version,
        "APPIMAGE_EXTRACT_AND_RUN": "1",
    }
    # The pinned appimagetool bundles a zstd-only SquashFS builder.
    run(
        appimagetool,
        "--no-appstream",
        "--runtime-file",
        tools / "appimage-runtime",
        appdir,
        artifact,
        env=image_env,
    )
    require(os.access(artifact, os.X_OK), "AppImage is not executable")
    run(artifact, "--appimage-extract", cwd=stage, capture=True)
    check_payload(appdir, stage / "squashfs-root")


def linux(stage, output, names, version, env, check):
    cache = download_cache(env)
    timing = env.get("CI") == "true"
    for name in (
        "file",
        "patchelf",
        "dpkg-deb",
        "dpkg-shlibdeps",
        "ldd",
        "nm",
        "strip",
        "desktop-file-validate",
        "pkg-config",
    ):
        tool(name)
    clang = tool(env.get("BLOOD_CC") or "clang")
    tools = stage / "tools"
    fetch_tools(tools, cache, timing=timing)
    appdir = stage / "Rook.AppDir"
    executable = appdir / "usr/bin/rook"
    with phase("Prepare static wgpu toolchain", timing):
        native = toolchain(tools, clang, env)
    if check:
        # Native Blood tests and the oracle link the desktop package, including UI.
        with phase("Fetch Blood packages for native checks", timing):
            run("blood", "pkg", "fetch", env=native)
        with phase("Native tests and oracle", timing):
            run("make", "ci-native", env=native)
    with phase("Build release executable", timing):
        build_executable(executable, native, symbols=True)
    with phase("Validate and strip ELF", timing):
        validate_runtime(executable, env)

    docs = appdir / "usr/share/doc/rook"
    docs.mkdir(parents=True)
    build_info(docs, version, env)
    shutil.copyfile(ROOT / "LICENSE", docs / "LICENSE")
    shutil.copyfile(ROOT / NOTICE, docs / NOTICE)
    for name in ("wgpu-native.LICENSE.APACHE", "wgpu-native.LICENSE.MIT"):
        shutil.copyfile(tools / name, docs / name)
    (docs / "VERSION").write_text(f"{version}\n", encoding="ascii")
    desktop_file = appdir / "usr/share/applications/rook.desktop"
    icon = appdir / "usr/share/icons/hicolor/scalable/apps/rook.svg"
    for path in (desktop_file, icon):
        path.parent.mkdir(parents=True)
        shutil.copyfile(PACKAGING / path.name, path)
    run("desktop-file-validate", desktop_file)

    appimage, deb = (output / name for name in names)
    with phase("Resolve Debian dependencies", timing):
        depends = debian_dependencies(stage, executable)
    with phase("Build and verify Debian package", timing):
        build_deb(stage, appdir, deb, version, depends)
    with phase("Build and verify AppImage", timing):
        build_appimage(stage, appdir, tools, appimage, version, env)
