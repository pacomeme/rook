"""Select lightweight PR checks, validate documentation and enforce the build results."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def docs_only(paths):
    # Release notes are compiler inputs for the candidate manifest.
    return bool(paths) and all(
        path.endswith(".md") and not path.startswith(("release/notes/", ".github/"))
        for path in paths
    )


def git_paths(*args):
    result = subprocess.run(
        ["git", *args], check=True, stdout=subprocess.PIPE, timeout=30
    )
    return [os.fsdecode(name) for name in result.stdout.split(b"\0") if name]


def plan(event, base):
    if event != "pull_request":
        return "full"
    if not re.fullmatch("[0-9a-f]{40}", base):
        return "code"
    # HEAD is GitHub's proposed merge. Include both sides of every rename.
    paths = git_paths("diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--")
    return "docs" if docs_only(paths) else "code"


def validate_docs():
    paths = git_paths("ls-files", "-z", "--", "*.md")
    if not paths:
        sys.exit("No tracked Markdown files found")
    for path in paths:
        source = Path(path)
        text = source.read_text(encoding="utf-8")
        if not text.strip() or re.search(r"(?m)^<<<<<<< ", text):
            sys.exit(f"{path}: empty file or unresolved conflict")
        for link in re.findall(r"\]\(([^)\s]+)\)", text):
            target = link.split("#")[0]
            if not target or re.match(r"^[a-zA-Z][\w+.-]*:", target):
                continue
            resolved = (source.parent / target).resolve()
            if not resolved.is_relative_to(Path.cwd()) or not resolved.exists():
                sys.exit(f"{path}: missing local link {link}")
    print(f"Checked {len(paths)} Markdown files")


def check_results(event, mode, results, *, reused=False, linux_job="linux"):
    allowed = ("docs", "code") if event == "pull_request" else ("full",)
    if mode not in allowed:
        sys.exit(f"Unexpected check selection for {event}: {mode!r}")
    if reused and (event != "push" or mode != "full"):
        sys.exit(
            f"Only a full main push may reuse a verified build, got {event}/{mode}"
        )
    if linux_job not in ("linux", "linux_source"):
        sys.exit(f"Unexpected Linux job: {linux_job!r}")
    skip_platforms = mode == "docs" or reused
    expected = {
        "plan": "success",
        "linux": "skipped",
        "linux_source": "skipped",
        "windows": "skipped" if skip_platforms else "success",
        "web": "skipped" if skip_platforms else "success",
        "macos": "success" if mode == "full" and not reused else "skipped",
    }
    if not skip_platforms:
        expected[linux_job] = "success"
    if results != expected:
        sys.exit(f"Required results for {mode}: {expected}; received {results}")
    print(f"All required jobs passed ({'reused full build' if reused else mode})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["docs", "plan", "verify"])
    command = parser.parse_args().command
    if command == "docs":
        validate_docs()
    elif command == "plan":
        print("mode=" + plan(os.environ["GITHUB_EVENT_NAME"], os.environ["BASE_SHA"]))
    else:
        needs = json.loads(os.environ["NEEDS"])
        outputs = needs["plan"]["outputs"]
        reused = outputs.get("reused")
        if reused not in ("true", "false"):
            sys.exit(f"Unexpected artifact reuse result: {reused!r}")
        check_results(
            os.environ["GITHUB_EVENT_NAME"],
            outputs.get("mode"),
            {name: job["result"] for name, job in needs.items()},
            reused=reused == "true",
            linux_job=outputs.get("linux-job"),
        )
