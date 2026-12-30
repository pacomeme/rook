# Legacy Cloudflare release procedure for private repositories

For the public project, use [GitHub Releases](README.md) and
[GitHub Pages](../ci/README.md#github-pages). This
separate script requires a private repository and publishes the standalone
game only. It does not deploy the project homepage.

Build and review a private release candidate, then publish only its standalone `index.html` to Cloudflare Pages. Desktop publishing is optional: it uploads five verified packages to versioned R2 URLs before replacing the Pages site.

```sh
node --test web/downloads.test.mjs release/publish.test.mjs
```

## Prerequisites

- Use an isolated, clean checkout of a reviewed commit on the private repository's `main` branch. You need its full SHA and the ID of its successful `build.yml` **push** run. The release script checks the run and commit against GitHub via `gh`; authenticate with read access to the private repository and its Actions runs. The script does not use the Actions run as approval to publish.
- Prepare on the macOS arm64 development shell used by `direnv exec . make web-check`. Load it with `direnv allow`. Use Node 22.15+ for the release script. For publication, install [Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/) `4.50.0` on `PATH` (`npm install --global wrangler@4.50.0`), curl 8.4+ with `--aws-sigv4`, and GitHub CLI.
- Use an existing Cloudflare Pages **Direct Upload** project with production branch `main` and an active public domain. Do not connect the private GitHub repository to Pages. Use a short-lived Cloudflare API token restricted to Pages edit access in the intended account.
- For desktop only, use an existing dedicated R2 bucket and its existing public custom domain in the Pages account. Use an R2 S3 access key restricted to object read/write for that bucket. Public URLs must serve exact bytes over HTTPS without redirects. Use the `releases/` prefix only for this process.
- Keep Cloudflare and R2 credentials out of GitHub CI, shell history, and the candidate directory. Set them only in the releasing operator's environment using the team's secret store. Revoke the tokens when no longer needed; replace expired or exposed credentials before rerunning. Assign one release operator at a time so a second Pages deployment cannot race the first.

## 1. Prepare and dry-run a web-only release

The following values are examples; replace them with the approved account, repository, project, and direct public site URL. Use the repository's exact GitHub `owner/name` casing.

```sh
export ROOK_REPOSITORY='owner/Rook'
export CLOUDFLARE_ACCOUNT_ID='0123456789abcdef0123456789abcdef'
export ROOK_PAGES_PROJECT='rook'
export ROOK_SITE_ORIGIN='https://rook.example.com'
node release/publish.mjs prepare web "$(git rev-parse HEAD)"
```

`prepare` runs `make web-check`, builds with empty download metadata, then stages the tested standalone page and a private manifest under `build/release-*`. It does not need publication credentials. Web-only releases omit desktop links, even if previous desktop objects are still available at their original URLs.

Set `STAGE` to the path printed by `prepare`. Recheck it without contacting GitHub or Cloudflare:

```sh
node release/publish.mjs dry-run "$STAGE"
```

Open `$STAGE/pages/index.html` directly in a browser to confirm offline play. Desktop package links are hidden on `file:` URLs. To review the download dialog and native links, serve only the staged HTML directory over loopback:

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$STAGE/pages"
```

Visit `http://127.0.0.1:8080/`. Play a game and check responsive layout. A web-only stage has no download button. For a desktop stage, open **Download Rook** and check each link's platform, version, and destination. Stop the preview server when done. Review the HTML before approval: it intentionally contains compiled Wasm, bundled JavaScript/CSS and the runtime notices. Public client code can be inspected. The candidate manifest and any desktop receipts stay private.

## 2. Stage verified desktop packages instead, if approved for testing

Skip this step for web-only. Retrieve the packages from the selected commit's successful private build run before its artifacts expire. Run the following with `GITHUB_RUN_ID` set to that run's ID and an empty `build/dist/`. Download each artifact separately so its files go directly to `build/dist/`.

```sh
for artifact in rook-macos-arm64 rook-windows-x64 rook-linux-x64; do
  gh run download "$GITHUB_RUN_ID" --repo "$ROOK_REPOSITORY" \
    --name "$artifact" --dir build/dist || break
done
```

If you use packages from approved local builders, follow the [packaging instructions](../packaging/README.md) to run `python3 packaging/build.py` on each target at the same source SHA. Either way, collect these files in the release checkout's `build/dist/`:

| Platform | Files |
| --- | --- |
| macOS arm64 | `Rook-macos-arm64.dmg` |
| Windows x64 | `Rook-windows-x64.zip`, `Rook-windows-x64.exe` |
| Linux x64 | `Rook-linux-x64.AppImage`, `Rook-linux-x64.deb` |

Install or extract each exact package on a clean matching system, confirm its architecture and version against `package.blood`, launch it, and exercise a game. Record the OS/version, installation result, security prompt or blocker, and launch/play result. Evaluate signing and notarization separately for public readiness; a successful build or smoke test makes no signing, notarization, or trust claim. If any package is unverified or unsuitable for distribution, publish web-only.

Keep the verification JSON outside the checkout. It must name the selected `commit` and every allowlisted filename. Under `artifacts`, each filename maps to `{"sha256":"<exact 64-character digest>","passed":true,"approvedForDistribution":true,"smoke":"<observed install, launch and play result>"}`. Compute each digest from the package actually tested, for example with `shasum -a 256 build/dist/Rook-macos-arm64.dmg`. Set `passed` only after the smoke test passes and `approvedForDistribution` only after a reviewer approves those exact bytes for public distribution. Both must be JSON booleans set to `true`; notes alone do not count as a pass or approval.

Set the R2 target and verification path, then prepare and dry-run again using the new candidate path:

```sh
export ROOK_R2_BUCKET='rook-downloads'
export ROOK_DOWNLOAD_ORIGIN='https://downloads.example.com'
export ROOK_DESKTOP_VERIFICATION="$HOME/rook-desktop-verification.json"
node release/publish.mjs prepare desktop "$(git rev-parse HEAD)"
```

The version comes from `package.blood`. The stage contains only the allowlisted files; download entries are generated from those bytes and their final immutable `releases/<version>/<filename>` URLs. The site is tested before those URLs exist, so use the captured package verification results when reviewing it.

For local website development, `ROOK_DOWNLOADS_JSON` can point to a JSON array of `{platform, format, arch, url, bytes, version}` entries. The regular web build defaults to an empty array. Keep test metadata out of public candidates; `prepare` supplies its own manifest-derived entries.

## 3. Approve, publish, and verify

1. Record the current production deployment ID in Cloudflare Pages, or record that this is the first deployment. Review the release notes, private manifest, stage paths, GitHub run, version, target, smoke results, and staged site. Get explicit approval for that manifest SHA-256 and production target before the first upload. For desktop releases use a version greater than the last published desktop version; only resume a partially published version with its original manifest and exact artifacts.
2. Set `APPROVED_MANIFEST_SHA256` to the digest separately approved by the reviewer and `GITHUB_RUN_ID` to the successful Actions run ID. Load `CLOUDFLARE_API_TOKEN`, and for desktop only `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, from the secret store. Run:

   ```sh
   node release/publish.mjs publish "$STAGE" "$APPROVED_MANIFEST_SHA256" "$GITHUB_RUN_ID"
   ```

3. The script rechecks local bytes, the approved destination, the GitHub run, and the Pages project. It checks the public page before uploading anything: `404` can indicate an undeployed site, while `403`, `5xx`, redirects, and transport errors stop the release. For desktop it checks all existing R2 keys, atomically creates missing ones, and verifies their exact bytes from the public domain before deploying Pages. It sends only `pages/index.html` to Pages, then hashes the public response. After deployment it retries only while the public URL still returns the previous HTML or the original `404`, with at most three re-reads. The release is ready when this succeeds and an operator checks the live game and each visible download from a browser. Retain the approved manifest, candidate, and smoke results privately for recovery.

## Retry or roll back

- **Partial R2 upload or temporary verification failure:** wait for the public URLs to become readable and rerun the same command with the same stage and approval. Matching R2 objects are reused. A key with different bytes is a hard stop: investigate and prepare a higher version if necessary. Do not overwrite or delete an existing object to make a retry pass. If Pages already serves the approved HTML, the script skips redeploying it.
- **Incorrect or broken Pages release:** in the Cloudflare dashboard open **Workers & Pages → the Pages project → Deployments**, find the previously recorded production deployment, open its actions menu, and choose **Rollback to this deployment**. If there is no prior deployment, prepare and approve a corrected HTML-only release. Check the production domain again after rollback and verify the links on the restored page. Published package URLs remain available. Rehearse this on an existing nonproduction project before the first production release.
- **Defective or dangerous native package:** roll back Pages or approve a web-only release to remove its links, then build a corrected release under a higher version. A Pages rollback does not recall cached or directly accessed packages; revoking a public object is a separate incident action that needs explicit approval and may also require Cloudflare cache purging.
