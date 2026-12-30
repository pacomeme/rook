# GitHub Actions

- Keep `build.yml` triggered for every PR and merge group. Workflow-level `paths-ignore` can leave `Rook CI` pending. Select jobs through `ci/checks.py` and keep `verify` on `always()`.
- `verify` passes its direct `needs` to `check_results()`, which compares the exact job IDs and results, including skips. Change `verify.needs`, `ci/checks.py` and `ci/test_checks.py` together.
- A failed-job rerun can reuse a successful `web` job from an earlier attempt. Deploy `needs.web.outputs.site`; rebuilding the Pages artifact name from the deploy job’s `GITHUB_RUN_ATTEMPT` can select a nonexistent artifact.
