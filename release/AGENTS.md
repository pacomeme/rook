# Release checks

- Renaming a package touches `packaging/build.py`’s `ARTIFACTS`, `web/downloads.mjs`’s `packages` and the upload paths in `.github/workflows/build.yml`. The Windows installer also sets `OutputBaseFilename` in `packaging/rook.iss`.
- Both `github.mjs`’s `promote`/`checkRun` and `publish.mjs`’s `verifyCI` depend on `build.yml` and a successful `push` to `main` at the candidate SHA. Update both paths when changing the workflow filename or triggers.
- `github.mjs` regenerates `manifest.json` from the checked-out release notes and downloaded assets, then compares bytes. Reordering fields or changing whitespace, including the final newline, changes the approval digest.
