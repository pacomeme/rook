"""Check the builder selection and runtime isolation without a Docker daemon."""

import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
PINS = json.loads((ROOT / "ci/linux/ubuntu.json").read_text(encoding="utf-8"))
BUILDER = "ghcr.io/pacomeme/rook-builder@sha256:" + "a" * 64


class LinuxTest(unittest.TestCase):
    def run_linux(self, builder, *, label="recipe", failure=None, rebuild=False):
        with TemporaryDirectory() as temp:
            docker = Path(temp, "docker")
            docker.write_text(
                """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as stream:
    print(json.dumps(args), file=stream)
if args[0] == "build":
    Path(args[args.index("--iidfile") + 1]).write_text("sha256:" + "b" * 64)
if args[:2] == ["image", "inspect"]:
    print(os.environ["LABEL"])
if os.environ["FAILURE"] in (args[0], args[-1]):
    sys.exit(23)
""",
                encoding="utf-8",
            )
            docker.chmod(0o755)
            calls = Path(temp, "calls")
            output = Path(temp, "output")
            command = ["bash", "ci/linux/run.sh"]
            if rebuild:
                command.append("--rebuild")
            result = subprocess.run(
                command,
                check=False,
                cwd=ROOT,
                env={
                    "PATH": temp + os.pathsep + os.environ["PATH"],
                    "TMPDIR": temp,
                    "ROOK_ORACLE_DIR": temp,
                    "ROOK_BASE": PINS["base"],
                    "ROOK_SNAPSHOT": PINS["snapshot"],
                    "ROOK_CONTEXT": temp,
                    "ROOK_BUILDER": builder,
                    "ROOK_RECIPE": "recipe",
                    "CALLS": str(calls),
                    "GITHUB_OUTPUT": str(output),
                    "LABEL": label,
                    "FAILURE": failure or "",
                },
                capture_output=True,
                text=True,
                timeout=15,
            )
            if rebuild and result.returncode == 0:
                self.assertEqual(
                    output.read_text(), "builder=sha256:" + "b" * 64 + "\n"
                )
            else:
                self.assertFalse(output.exists())
            return result, [json.loads(line) for line in calls.read_text().splitlines()]

    def test_registry_build_and_separate_clean_launches(self):
        result, calls = self.run_linux(BUILDER)
        self.assertEqual(result.returncode, 0, result.stderr)
        pull, inspect, build, deb, appimage = calls
        self.assertEqual(pull, ["pull", "--platform", "linux/amd64", BUILDER])
        self.assertEqual(inspect[-1], BUILDER)
        self.assertEqual(build[-3:], [BUILDER, "bash", "ci/linux/build.sh"])
        self.assertIn("GITHUB_SHA", build)
        for run, mode in [(deb, "deb"), (appimage, "appimage")]:
            self.assertEqual(run[:4], ["run", "--rm", "--platform", "linux/amd64"])
            self.assertEqual(run[-4:], [PINS["base"], "bash", "/smoke.sh", mode])
            self.assertEqual(run.count("--mount"), 2)
            self.assertIn(f"type=bind,src={ROOT}/build/dist,dst=/dist,readonly", run)

    def test_bootstrap_runs_the_image_it_just_built(self):
        result, calls = self.run_linux("")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls[0][0], "build")
        self.assertIn("BASE=" + PINS["base"], calls[0])
        self.assertIn("SNAPSHOT=" + PINS["snapshot"], calls[0])
        self.assertEqual(calls[2][-3], "sha256:" + "b" * 64)

    def test_bad_pin_or_pull_failure_never_falls_back(self):
        result, calls = self.run_linux(BUILDER, label="stale")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("does not match", result.stderr)
        self.assertEqual([call[0] for call in calls], ["pull", "image"])
        result, calls = self.run_linux(BUILDER, failure="pull")
        self.assertEqual(result.returncode, 23)
        self.assertEqual(len(calls), 1)

    def test_publication_requires_both_launches_of_the_rebuilt_image(self):
        result, calls = self.run_linux(BUILDER, rebuild=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls[0][0], "build")
        for failure in ["deb", "appimage"]:
            result, calls = self.run_linux(BUILDER, rebuild=True, failure=failure)
            self.assertEqual(result.returncode, 23)
            self.assertEqual(calls[-1][-1], failure)
