# GitHub Actions

- Keep `build.yml` triggered for every PR and merge group. Workflow-level `paths-ignore` can leave `Rook CI` pending. Select jobs through `ci/checks.py` and keep `verify` on `always()`.
- `verify` passes its direct `needs` to `check_results()`, which compares the exact job IDs and results, including skips. Change `verify.needs`, `ci/checks.py` and `ci/test_checks.py` together.
- A failed-job rerun can reuse successful `plan` or `web` jobs from an earlier attempt. Use their emitted artifact names rather than the consumer job's `GITHUB_RUN_ATTEMPT`.
- Queue bundles are optional and tied to a successful `Rook CI` attempt. A public main push may reuse one only through `ci/reuse.py`. Keep its allowed site files in sync with `web/build.mjs`. Reused Pages waits for the push's own verdict; full builds still deploy the tested web artifact independently.
