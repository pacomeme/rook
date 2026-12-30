# Build Rook’s native packages

From the repository root, choose the command for your machine. Each build
replaces `build/dist/` with that platform’s files.

| Build host | Command | Files in `build/dist/` |
| --- | --- | --- |
| Apple silicon Mac | `nix develop --command make package` | `Rook-macos-arm64.dmg` |
| Windows 10/11 x64 | `python packaging/build.py` | `Rook-windows-x64.zip`, `Rook-windows-x64.exe` |
| Linux x64 with Docker | `nix run .#linux` | `Rook-linux-x64.AppImage`, `Rook-linux-x64.deb` |

The packager reads the `major.minor.patch` version from `package.blood` and verifies the packages before replacing the previous output. The Mac shell and Linux builder supply Python, Git and the pinned Blood toolchain. For a direct build, put Python 3.9+, Git and the Blood version from `package.blood` on `PATH`. Uncached dependencies need network access. These commands do not publish packages.

## Set up the build host

- **macOS:** macOS 15+, Apple silicon, and Xcode Command Line Tools 16.3+ (`clang`, `lipo`, `otool`, `SetFile`, `GetFileInfo`). macOS supplies `codesign`, `iconutil` and `hdiutil`; the Nix shell supplies the project’s Blood and Clang configuration. The default bundle uses an ad hoc signature for local launch.
- **Windows:** use an **x64 Native Tools Command Prompt** or a PowerShell session initialized for x64 Visual Studio C++ tools. Install or provision Visual Studio C++ Build Tools with a Windows 10/11 SDK, LLVM Clang 19+ and `lld-link`, and [Inno Setup 6](https://jrsoftware.org/isinfo.php) (6.3 or newer). The script looks for `ISCC.exe` on `PATH` and under `%ProgramFiles(x86)%\Inno Setup 6`; `ROOK_ISCC` can point at the exact compiler executable. The installer is unsigned and installs per user, with a Start menu shortcut and an uninstaller.
- **Linux:** use Nix with flakes and a local Docker daemon accessible to your user. The flake supplies the client and generates the oracle fixtures. The [Ubuntu 24.04 x64 builder](../ci/README.md#refresh-the-ubuntu-builder) installs Blood and links Rook against Ubuntu libraries. Building on a newer host can raise the minimum glibc version. CI also launches each package in its own clean container.

### Debug packaging directly on Ubuntu 24.04

For a local host build without Docker, install the [build dependencies](linux-apt.txt)
and the pinned Blood archive. These commands use the host’s current APT sources.
Use `nix run .#linux` to reproduce CI’s snapshot and launch tests.

```sh
sudo apt-get update
xargs sudo apt-get install -y --no-install-recommends < packaging/linux-apt.txt
tool_dir=$(mktemp -d)
python3 ci/install-blood.py "$tool_dir/blood"
export BLOOD_STD_STORE="$tool_dir/blood/std-store"
export BLOOD_CC=/usr/bin/clang-20
export BLOOD_GIT=/usr/bin/git
export BLOOD_LIBLLVM=/usr/lib/x86_64-linux-gnu/libLLVM.so.20.1
export PATH="$tool_dir/blood:/usr/lib/llvm-20/bin:$PATH"
python3 packaging/build.py
```

Blood UI in `package.lock` uses **wgpu-native v29** and Vulkan. The script downloads the checksum-pinned wgpu-native SDK, appimagetool and AppImage runtime from [`linux-tools.json`](linux-tools.json) into temporary staging. No wgpu-native system installation, FUSE mount or root access is needed to package. The build links `libwgpu_native.a` into the executable, checks for the renderer symbol and rejects missing desktop libraries or a dependency on the shared GPU library. The system supplies the Vulkan loader and driver, desktop and font libraries, and fonts. For an Ubuntu launch test without a hardware GPU, install `libvulkan1 mesa-vulkan-drivers` and use a display session or `xvfb` with `xauth`. To launch an AppImage without FUSE, use the extraction command below.

On Linux Rook also uses GIO/GObject from the host. The Clang wrapper forwards `pkg-config --cflags gio-2.0`; at runtime, Rook reads the GNOME `org.gnome.desktop.interface` GSettings schema to honor disabled animations. The schema is available from `gsettings-desktop-schemas` on Ubuntu. If it is absent, Rook uses its normal animations. On Wayland compositors that do not supply server-side decorations, Rook has no fallback client-side title bar or window controls. Test on X11 or a compositor that supplies decorations if you need to exercise those controls.

## Update the desktop icons

Edit [rook.svg](rook.svg), the Linux icon and source for both native icon sets.
On Apple silicon macOS, use the `.#assets` shell from the repository root.
It supplies uv and Python 3.12; macOS supplies `sips` and `iconutil`.

```sh
nix develop .#assets --command bash -c \
  'uv run --locked --python "$(command -v python3.12)" --script packaging/generate_icons.py'
nix develop .#static --command make package-check
```

When changing a dependency in the script, refresh its lock with
`nix develop .#assets --command uv lock --script packaging/generate_icons.py`.

Review the smallest and largest sizes on light and dark backgrounds. If you
change the mark, [regenerate the Finder artwork](dmg/README.md) too. Commit
`rook.icns`, `rook.ico` and the updated artwork with the SVG. Regular builds
use those files directly and need neither uv nor Pillow.

## Sign and notarize a Mac test build

With a Developer ID Application certificate in the keychain and credentials stored in a `notarytool` keychain profile, pass the actual identity and profile:

```sh
python3 packaging/build.py \
  --mac-sign-identity 'Developer ID Application: YOUR NAME (TEAMID)' \
  --mac-notary-profile YOUR_PROFILE
```

This signs the bundle and the disk image, submits the image to Apple and staples its accepted ticket before delivery. Omit both options for CI. A Developer ID signature alone can be produced by supplying only `--mac-sign-identity`. For a signed public distribution, perform this [Apple distribution step](https://developer.apple.com/documentation/xcode/distributing-your-app-outside-the-app-store) separately and verify the signed, stapled bytes before creating the release manifest. Never replace an approved DMG in place.

## Smoke-test the packaged app

Run script tests with `python3 -B -m unittest discover -s packaging` (use `python` on Windows). The packaging command also mounts or extracts the resulting DMG, ZIP, AppImage and deb and checks their contents against the staged payload.

The same command runs in CI. On macOS it checks the mounted volume icon and
Finder layout files, then extracts all ten app icon sizes and scales with `iconutil`.
On Windows it compares all nine icon images in the portable app and finished
installer with `rook.ico`. Windows CI also installs the app and compares its
executable with the verified portable copy.

On each installed or extracted copy, check that Rook opens directly to a playable board. Move `e2` to `e4`, wait for the computer’s reply, resize to the minimum window size, then quit and reopen.

- **macOS:** Open the DMG in Finder. Check that the arrow points from Rook to Applications and both names are legible. Drag `Rook.app` to Applications and run that copy. Confirm the peach rook appears in Finder and the Dock. For a notarized build, `xcrun stapler validate build/dist/Rook-macos-arm64.dmg` checks the delivered ticket.
- **Windows:** Extract the ZIP and launch `Rook\Rook.exe`. Check the icon on the app and installer in Explorer. Run the EXE installer, launch Rook from its Start menu icon, and verify the installed `Rook.exe` and `THIRD-PARTY-NOTICES.txt` are in `%LOCALAPPDATA%\Programs\Rook`. Uninstall using Settings → Apps.
- **Linux:** Open the AppImage or run the FUSE-free command below. For the deb, launch the extracted executable without installing, or in a disposable Debian-family desktop use `sudo apt install ./build/dist/Rook-linux-x64.deb`, launch Rook from the application menu, and remove it with `sudo apt remove rook`.

```sh
chmod +x build/dist/Rook-linux-x64.AppImage
build/dist/Rook-linux-x64.AppImage --appimage-extract-and-run

smoke_dir=$(mktemp -d)
dpkg-deb --extract build/dist/Rook-linux-x64.deb "$smoke_dir"
"$smoke_dir/usr/bin/rook"
```

## Third-party notices

Every package includes `LICENSE` and `THIRD-PARTY-NOTICES.txt`. Linux packages add the wgpu-native license texts; the AppImage also includes the runtime’s license and upstream component links under `usr/share/doc/rook`. Before redistributing the Linux binaries, review the notices for the statically linked dependencies and the corresponding source requirements for the [AppImage runtime and its embedded libraries](https://github.com/AppImage/type2-runtime/blob/20251108/LICENSE).
