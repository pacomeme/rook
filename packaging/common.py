"""Build the locked executable and compare the payload delivered to users."""

import filecmp
import os
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGING = ROOT / "packaging"
NOTICE = "THIRD-PARTY-NOTICES.txt"


class PackageError(Exception):
    """An input, tool or artifact did not meet the packaging contract."""


def require(condition, message):
    if not condition:
        raise PackageError(message)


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


def project_version():
    return package_version((ROOT / "package.blood").read_text(encoding="utf-8"))


def build_info(directory, version, env):
    commit = env.get("GITHUB_SHA")
    if commit is None:
        return
    require(re.fullmatch("[0-9a-f]{40}", commit), "invalid GITHUB_SHA")
    (directory / "BUILD.txt").write_text(f"Rook {version} {commit}\n", encoding="ascii")


def run(*args, cwd=ROOT, env=None, capture=False, timeout=900):
    command = [os.fspath(arg) for arg in args]
    try:
        return subprocess.run(
            command,
            cwd=cwd,
            env=env,
            check=True,
            text=True,
            timeout=timeout,
            stdout=subprocess.PIPE if capture else None,
        ).stdout
    except subprocess.CalledProcessError as error:
        detail = f"\n{error.stdout.rstrip()}" if error.stdout else ""
        raise PackageError(
            f"{command!r} exited with status {error.returncode}{detail}"
        ) from error


def tool(name):
    path = shutil.which(name)
    require(path, f"{name} is required; see packaging/README.md")
    return Path(path).absolute()


def build_executable(output, env, *, symbols=False):
    output.parent.mkdir(parents=True, exist_ok=True)
    # Fetch the lockfile's exact dependencies before the frozen build (also on a cold cache).
    blood = tool("blood")
    run(blood, "pkg", "fetch", env=env)
    flags = ("--opt", "z", "--lto", "full")
    if symbols:
        flags = (*flags, "--symbols")
    run(blood, "--frozen", "build", "--release", *flags, "-o", output, env=env)
    require(
        output.is_file() and output.stat().st_size > 0,
        f"Blood did not produce {output}",
    )


def check_payload(source, extracted):
    # Even deep comparisons cache results by path, size and modification time.
    filecmp.clear_cache()
    for original in sorted(source.rglob("*")):
        copy = extracted / original.relative_to(source)
        if original.is_symlink():
            require(
                copy.is_symlink() and copy.readlink() == original.readlink(),
                f"missing or changed link: {copy}",
            )
        elif original.is_file():
            require(
                copy.is_file() and filecmp.cmp(original, copy, shallow=False),
                f"missing or changed file: {copy}",
            )
            if os.name != "nt" and os.access(original, os.X_OK):
                require(os.access(copy, os.X_OK), f"lost executable bit: {copy}")
