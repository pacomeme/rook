"""Reject empty or truncated Blood test runs, including a stale seed selector."""

import re
import subprocess
import sys

args = sys.argv[1:]
result = subprocess.run(
    ["blood", "--no-color", "test", *args],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    timeout=600,
)
print(result.stdout, end="")
result.check_returncode()
summary = re.search(
    r"(?m)^ok listed=\d+ picked=(\d+) executed=\1 passed=\1 failed=0 skipped=0 refused=0$",
    result.stdout,
)
if "--seeds" in args:
    seeds = int(args[args.index("--seeds") + 1])
    if not summary or summary[1] != "1" or f"pass cases={seeds}\n" not in result.stdout:
        sys.exit(f"Expected one generated games test with {seeds} passing seeds")
elif not summary or int(summary[1]) < 45:
    sys.exit("Expected at least 45 passing Blood tests with no skips")
