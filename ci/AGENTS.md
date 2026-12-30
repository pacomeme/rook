# CI checks

- `policy.py`’s `CHECKS` uses the display name of `build.yml`’s `verify` job. Confirm the new name passes on GitHub before changing the live ruleset. Older PRs can show all green checks and still be blocked until they pick up the new workflow.
- Use `python3 -B -m unittest discover -s ci -p 'test_*.py'`. Default discovery imports `ci/test.py`, which immediately runs Blood with the discovery arguments.
