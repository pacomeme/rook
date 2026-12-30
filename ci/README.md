# Build and download Rook in Actions

Open **Actions → Build and verify Rook** and select a completed run. The web
artifact lasts seven days. CI builds and checks the desktop packages on every
run but only uploads those test binaries in private repositories.

| Artifact | Download contents |
| --- | --- |
| `rook-macos-arm64` | `Rook-macos-arm64.dmg` |
| `rook-windows-x64` | `Rook-windows-x64.zip`, `Rook-windows-x64.exe` |
| `rook-linux-x64` | `Rook-linux-x64.AppImage`, `Rook-linux-x64.deb` |
| `rook-web` | `Rook.html` — open directly in a browser |

The [workflow](../.github/workflows/build.yml) runs on pull requests, merge
queue entries, pushes to `main`, and manual dispatch. The build jobs use
Actions artifact storage and read-only checkout tokens. No configured secrets
or release signing credentials are required. The macOS app bundle is ad hoc
signed and the DMG is not
notarized. The Windows installer is unsigned. Rerunning a job replaces its
named artifacts within that run.

## GitHub Pages

In `pacomeme/rook`, set **Settings → Pages → Build and deployment → Source**
to **GitHub Actions**. Restrict the `github-pages` environment to `main`.
After the repository is public, a push to `main` stages only `build/site/`.
The deploy job waits for all three platforms, checks that the commit is still
the tip of `main` and uses the Pages and OIDC permissions to deploy that run's
artifact. Forks, pull requests and manual runs cannot deploy.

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
  make harden differential app web-check package-check
  node --test web/downloads.test.mjs release/publish.test.mjs
  test -s build/Rook.html
  cmp build/site/play.html build/Rook.html
'
nix develop --no-update-lock-file --command python3 packaging/build.py
```

The native checks include the Metal capture and guarded chess tests. The web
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
`flake.nix` and `package.lock` when bumping Blood. The Linux packager uses its
[pinned wgpu-native archive](../packaging/linux-tools.json) for both compiling
the desktop renderer and bundling the matching shared library. It also checks
the executable's dependencies and resolves the GPU library from the package.

To check workflow syntax locally with actionlint 1.7.12:

```sh
actionlint .github/workflows/build.yml
```
