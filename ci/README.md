# Build and download Rook in Actions

Open **Actions → Build and verify Rook** and select a completed run. CI
artifacts expire after seven days. For published downloads, see
[GitHub Releases](https://github.com/pacomeme/rook/releases).

| Event | Checks | Outputs |
| --- | --- | --- |
| Markdown-only PR | Markdown files and local links, workflow lint, CI selection tests | None |
| Other PR | Above plus Linux engine and packages, Windows build and installer, WebAssembly and offline game smoke test | `rook-web` |
| Merge queue or manual build | All PR checks plus Mac app, Metal capture, DMG and complete manifest | All four platform artifacts |
| Push to `main` | Same as merge queue | Platform artifacts, `candidate` with all six files and `manifest.json`, Pages site |

| Artifact | Download contents |
| --- | --- |
| `rook-macos-arm64` | `Rook-macos-arm64.dmg` |
| `rook-windows-x64` | `Rook-windows-x64.zip`, `Rook-windows-x64.exe` |
| `rook-linux-x64` | `Rook-linux-x64.AppImage`, `Rook-linux-x64.deb` |
| `rook-web` | `Rook.html` — open directly in a browser |

The [build workflow](../.github/workflows/build.yml) uses read-only checkout
tokens. The Mac app is ad hoc signed, the DMG is unnotarized and the Windows
installer is unsigned. Rerunning a build can replace the candidate. Preserve
the original run during [release review](../release/README.md).

## Protect main

Run `python3 ci/policy.py check` with an authenticated GitHub CLI and repository
admin access. Review drift before running `python3 ci/policy.py apply`. It
updates PR access, the two named rulesets and release immutability. Other
rulesets are reported and left alone. Repair the `release` environment in
Settings → Environments if its reviewer or branch restriction changes.

Only collaborators can open PRs. Resolve conversations and queue the PR for
squash merge. The queue tests one proposed merge at a time. Direct pushes,
force pushes and deletion of `main` are blocked, including for admins. The
sole maintainer can merge without a second reviewer. Revisit the approval
count when another maintainer joins. Revert a broken merge through the queue.

The required GitHub Actions check is `Rook CI`. It runs on Ubuntu even when
an earlier job fails or is skipped. It checks the expected results and plays
a move using the downloaded game whenever the web job is required. Only
superseded PR runs are cancelled.

The lightweight path applies only to PRs changing `.md` files outside
`.github/` and `release/notes/`. The comparison includes both paths of a
rename. Every merge group, `main` push and manual run requires all platforms,
including `Metal capture and DMG` on Blacksmith's `blacksmith-6vcpu-macos-15`
runner. Linux, Windows and Pages use GitHub-hosted runners. If a PR
predates the `Rook CI` check, update it with `main` after the workflow lands.

Full builds require the Blacksmith GitHub App to have access to the repository
and consume Blacksmith minutes. Keep the Mac runner label in sync with
[actionlint's allowlist](../.github/actionlint.yaml).

## GitHub Pages

In `pacomeme/rook`, set **Settings → Pages → Build and deployment → Source**
to **GitHub Actions**. Restrict the `github-pages` environment to `main`.
On a push to `main`, the Ubuntu web job tests the site and stages only
`build/site/` for Pages. Deployment can proceed while desktop jobs are
running. It checks that the commit is still the tip of `main` and uses the
Pages and OIDC permissions to deploy that run's artifact. Forks, pull requests
and manual runs cannot deploy. A release still requires the entire `main`
workflow to succeed.

Check [the homepage](https://pacomeme.github.io/rook/), choose **Play in browser**,
select `1. e4` and confirm a reply. Open `Rook.html` from the `rook-web`
artifact and play the same move offline. If the site fails, revert the
offending change through a pull request and let the next `main` build redeploy.
To retry a deployment after correcting Pages settings, rerun the failed job
while its artifact is available (one day), or rerun all jobs on the same push.

## Reproduce the checks

Run these commands from the repository root on ARM64 macOS with Nix:

```sh
nix develop --no-update-lock-file --command bash -euo pipefail -c '
  blood --version
  blood pkg fetch
  make ci capture app package
'
```

`make ci` runs `ci-static`, `ci-native` and `ci-web`. Linux CI runs
`ci-native` inside `python3 packaging/build.py --check-linux` so Blood can
find the pinned GPU library and desktop headers. `ci-web` builds the engine
and generates piece artwork in a temporary package without desktop libraries.
See the [Linux setup action](../.github/actions/linux/action.yml) for compiler
paths and `ci/linux-web.sh` for the checksum-verified esbuild and chess archives.
The native checks include guarded chess tests. The web
checks exercise the WebAssembly engine, compare it with the chess oracle, and
verify that the tested engine is embedded in the page. The copy uploaded as
`Rook.html` must match `build/site/play.html` byte for byte.

See [the packaging instructions](../packaging/README.md) for local Windows and
Linux build prerequisites. CI uses `windows-2025` with x64 Visual Studio Build
Tools, the Windows SDK, LLVM's Clang and `lld-link`, and Inno Setup. After
packaging it runs the installer in a temporary directory and compares the
installed executable with the portable ZIP. Linux uses `ubuntu-24.04` with
Clang/LLD 20 (the UI uses C23 `#embed`), Wayland/XCB/XKB headers, the
HarfBuzz/FreeType/Fontconfig text stack, GLib/GIO headers and `pkg-config` for
reduced-motion preferences, and wgpu-native v29 with Vulkan.

The macOS Blood archive is pinned in `flake.nix`. The Linux and Windows
archives in [`install-blood.py`](install-blood.py) are SHA-256 pinned and must
match the `package.blood` toolchain version. Update those pins alongside
`flake.nix` and `package.lock` when bumping Blood. Linux links the
[pinned static wgpu-native archive](../packaging/linux-tools.json) into the
native tests and app. Blood's isolated tests clear `LD_LIBRARY_PATH`. Packaging
checks the renderer symbol and rejects a dependency on `libwgpu_native.so`.

To check workflow syntax locally with actionlint 1.7.12:

```sh
actionlint .github/workflows/*.yml
```
