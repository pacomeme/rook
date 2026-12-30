# Build and download Rook in Actions

Open **Actions → Build and verify Rook** and select a completed run. CI
artifacts expire after seven days. For published downloads, see
[GitHub Releases](https://github.com/pacomeme/rook/releases).

| Event | Checks | Outputs |
| --- | --- | --- |
| Markdown-only PR | Markdown files and local links, workflow lint, CI selection tests | None |
| Other PR | Above plus Linux engine and packages, Windows build and installer, WebAssembly and offline game smoke test | `rook-web` |
| Merge queue or manual build | All PR checks plus Mac app, Metal capture, DMG and complete manifest | All four platform artifacts |
| Push to `main` | Full checks or [verified queue reuse](#pilot-merge-queue-reuse) | `candidate` with all six files and `manifest.json`, Pages site, and separate platform artifacts on full builds |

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
rename. Every merge group, manual run, and full `main` build requires all platforms,
including `Metal capture and DMG` on Blacksmith's `blacksmith-6vcpu-macos-15`
runner. Linux, Windows and Pages use GitHub-hosted runners. If a PR
predates the `Rook CI` check, update it with `main` after the workflow lands.

Full builds require the Blacksmith GitHub App to have access to the repository
and consume Blacksmith minutes. Keep the Mac runner label in sync with
[actionlint's allowlist](../.github/actionlint.yaml).

## GitHub Pages

In `pacomeme/rook`, set **Settings → Pages → Build and deployment → Source**
to **GitHub Actions**. Restrict the `github-pages` environment to `main`.
On a push to `main`, the web job stages the tested `build/site/` for Pages,
or the plan job stages that directory from a verified queue run. Deployment
can proceed while desktop jobs are running. It checks that the commit is still
the tip of `main` and uses Pages and OIDC permissions to deploy that run's
artifact. Forks, pull requests and manual runs cannot deploy. A release still
requires the entire `main` workflow to succeed.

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
  bash ci/macos-tools.sh
  blood --version
  blood pkg fetch
  make ci capture package
'
```

`make ci` runs `ci-static`, `ci-native` and `ci-web`. On Apple silicon or x64
Linux, run just the portable browser checks with:

```sh
nix develop .#web --command make ci-web
```

The plan job generates the chess oracle fixtures with `make oracle-fixtures`
in `.#static`. The parallel native Linux and web jobs test against that
same-run artifact. Rerun all jobs if that artifact has expired. Local builds
generate their own fixtures. `ci-web` builds
the Wasm engine and piece artwork in a temporary package and checks that the
tested engine is embedded in the page. `Rook.html` must match
`build/site/play.html` byte for byte.

On x64 Linux with Nix and a running Docker daemon, build the Ubuntu image
locally and run both package checks without registry credentials:

```sh
nix run --no-update-lock-file .#linux
```

The flake generates local oracle fixtures unless `ROOK_ORACLE_DIR` points
to an existing fixture directory, then runs
`python3 packaging/build.py --check-linux` in the Ubuntu builder. This
runs `ci-native` with the pinned GPU library and desktop headers, including
guarded chess tests and both differential oracles. Ubuntu’s `dpkg-shlibdeps`
generates the Debian dependencies.

Before upload, [the launch test](linux/smoke.sh) starts two fresh Ubuntu
24.04 containers. One installs the deb with APT. The other installs only the
AppImage’s host libraries and test tools, then runs the AppImage without
FUSE. Each must open a visible Rook window under Xvfb with software Vulkan.
Neither container mounts the checkout, Nix store or build caches. Runtime
tests use current Ubuntu 24.04 updates to exercise what users install.

See [the packaging instructions](../packaging/README.md) for local Windows and
Linux build prerequisites. CI uses `windows-2025` with x64 Visual Studio Build
Tools, the Windows SDK, LLVM's Clang and `lld-link`, and Inno Setup. After
packaging it runs the installer in a temporary directory and compares the
installed executable with the portable ZIP. Linux uses `ubuntu-24.04` with
Clang/LLD 20 (the UI uses C23 `#embed`), Wayland/XCB/XKB headers, the
HarfBuzz/FreeType/Fontconfig text stack, GLib/GIO headers and `pkg-config` for
reduced-motion preferences, and wgpu-native v29 with Vulkan.

The Mac job logs the runner OS, Nix SDK and Clang, and host Apple tools
before Metal capture and DMG verification. The Windows job logs the selected
Visual Studio, MSVC, Windows SDK, LLVM and Inno Setup versions. Compare those
logs when diagnosing runner changes.

[`blood-archives.json`](../blood-archives.json) pins every platform's Blood
archive. Nix and [`install-blood.py`](install-blood.py) select it with the
`package.blood` toolchain version. Update the archive catalog and
`package.lock` when bumping Blood. Linux links the
[pinned static wgpu-native archive](../packaging/linux-tools.json) into the
native tests and app. Blood's isolated tests clear `LD_LIBRARY_PATH`. Packaging
checks the renderer symbol and rejects a dependency on `libwgpu_native.so`.

To check workflow syntax with the same actionlint as CI:

```sh
nix develop .#static --command actionlint .github/workflows/*.yml
```

## Refresh the Ubuntu builder

[ubuntu.json](linux/ubuntu.json) pins the amd64 Ubuntu base and UTC APT
snapshot. The [Dockerfile](linux/Dockerfile) uses only that snapshot for
the [package list](../packaging/linux-apt.txt). The flake supplies CA roots
for the first HTTPS request. Ubuntu archive signature checks stay enabled.

The Linux job in `pacomeme/rook` pulls the private builder by digest with
`packages: read` on its `GITHUB_TOKEN`. [The pull step](linux/pull.sh)
deletes its temporary Docker credentials before the build. Fork and
Dependabot PRs run the same steps without package permission and skip the
pull. Like local builds, they build the image from the pinned recipe and
run it by Docker image ID. Both paths check the recipe label.

To refresh the image:

1. Run [Publish Ubuntu builder](../.github/workflows/builder.yml) manually
   from canonical `main`. Review the commit before approving the `release`
   environment. It runs `nix run .#linux -- --rebuild`, tests both packages,
   then pushes the tested image to GHCR and checks the pull by digest.
2. Keep `ghcr.io/pacomeme/rook-builder` private and grant `pacomeme/rook`
   read access under **Package settings → Manage Actions access** if needed.
   Keep the publisher’s write access. Copy the full `@sha256:` reference
   from the workflow summary into `builder` in a PR. Never use a tag or the
   local Docker image ID as the registry pin.
3. Check the PR’s Linux job. A failed pull or mismatched recipe label fails
   the build. For a refresh, change the base, snapshot or package list and
   set `builder` to `null` in the same PR, then repeat the publication steps.
   To roll back, revert the recipe and pin together.

## Dependency reuse

Nix substitutes portable tools from its signed binary cache. Native Linux and
Windows restore checksum-pinned archives outside the checkout under
`ROOK_DOWNLOAD_CACHE`; both rehash each archive before using it. Native jobs
also restore `BLOOD_PKG_CACHE` using exact platform, compiler, and lockfile
inputs. Successful build jobs on canonical `main` seed the Actions caches.
A miss runs the normal fetch. For local cold checks, use empty external
directories or leave the cache variables unset.

Compare setup, build and total runner time for full builds before and after
warming the caches. Logs time Nix shell entry, builder setup, launch tests,
the oracle generators, Blood checks, and Linux packaging separately.

## Pilot merge-queue reuse

Set the repository Actions variable `ROOK_REUSE_QUEUE_ARTIFACTS` to `1` to
trial reuse, starting with the next full merge-queue run. A public canonical
`main` push accepts only the exact SHA from a successful same-repository
merge-group run, with a successful `Rook CI` verdict and a matching artifact
digest. The bundle contains the six platform files and the full tested Pages
site. A missing or ineligible bundle triggers a full platform build.

On a hit, the push still runs `Rook CI`, smoke-tests the imported offline
game, writes and uploads its own candidate manifest, and stages Pages.
Release still requires the successful push run. Compare latency and runner
minutes for hits and misses. Unset the variable to return to full builds.
