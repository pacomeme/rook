# Release checks

- Renaming a package touches `packaging/build.py`’s `ARTIFACTS`, `web/downloads.mjs`’s `packages` and the upload paths in `.github/workflows/build.yml`. The Windows installer also sets `OutputBaseFilename` in `packaging/rook.iss`.
- `verifyCI` resolves `build.yml` by filename and accepts only a successful `push` to `main` at the candidate SHA. A green manual or pull-request run cannot authorize publication. Keep workflow renames and trigger changes in sync with this check.
