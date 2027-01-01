# Release Rook on GitHub

Use [Release Rook](../.github/workflows/release.yml) to publish the five
desktop packages and the offline game from one green `main` push. The
[Pages site](../ci/README.md#github-pages) deploys separately on `main`.

1. **Choose a version in a PR.** Use `major.minor.patch` in `package.blood`.
   Review changes since the last release, bump the patch for fixes, minor for
   features or major for breaking changes, and add `release/notes/<version>.md`
   with the user impact, migration steps and signing status. Queue the PR
   for squash merge.
2. **Find the green push.** From the repository root, check the policy and
   resolve remote `main`. These commands use `gh` with repository admin access.

   ```sh
   python3 ci/policy.py check
   sha=$(gh api repos/pacomeme/rook/commits/main --jq .sha)
   gh run list -R pacomeme/rook -w build.yml --branch main --event push \
     --commit "$sha" --status success --json databaseId,headSha,url
   ```

   Stop if there is no matching run. In **Actions → Build and verify Rook**,
   open that run and download `candidate` within seven days. Keep the archive.
3. **Test the candidate.** Open `Rook.html` offline and follow the
   [desktop smoke tests](../packaging/README.md#smoke-test-the-packaged-app)
   for each package. Match `BUILD.txt` to the commit and version. Record
   the manifest digest, platform, install, launch, play and security prompts.
   Review redistribution requirements for the bundled Linux libraries.
   Skip the release if any result or the signing status is unacceptable.
4. **Request approval.** In **Actions → Release Rook → Run workflow**, choose
   `main` and enter the build's numeric `databaseId`. Review and publication
   both require a successful `build.yml` push from this repository at the
   selected commit. They download the candidate by artifact ID and verify
   GitHub’s SHA-256 digest before extraction. The review job rehashes each
   file and prints the version, notes, SHA and manifest digest. Compare
   them with the tested archive. Only approve the
   `release` environment when you intend to publish those bytes publicly.
   The environment allows `main` only and requires `@Tomperez98`; self-review
   is enabled for the sole maintainer.
5. **Verify the release.** The approved job rechecks the run and digest,
   stages a draft, checks GitHub's asset digests and publishes `v<version>`
   at the frozen SHA. Only that job has `contents: write`. The separate
    verification job uses a read-only token for GitHub API metadata, downloads
    the public files without credentials, checks the latest tag and hashes,
    and plays `1. e4` in the embedded engine.
   It also runs on Mondays. To repeat it locally with the same Nix-provided Node:

   ```sh
   nix develop .#release --command node release/github.mjs verify
   ```

## Recover a failed release

- **Stale or failed build:** fix the failure through a PR and select a fresh
  `main` push. A PR, manual build or tag run cannot authorize a release.
- **Interrupted upload:** rerun the failed release jobs with the original
  candidate. Matching draft assets are reused. Never rebuild during a retry.
  An unexpected file, different digest, conflicting tag or expired artifact
  requires investigation. Leave conflicting drafts alone and use a higher
  version for changed bytes.
- **Verification failed after publication:** check GitHub availability and
  rerun the verification job. If the verifier is wrong, fix it via PR and
  check the public files again. A matching published release needs no writes.
- **Bad package:** warn users in the release notes and a pinned issue, link
  the last safe version, then release a fix at a higher version. Published
  assets and version tags are immutable. Never move a tag or replace a file.

The [private Cloudflare procedure](cloudflare.md) is separate from this workflow.
