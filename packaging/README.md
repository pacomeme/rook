# Build Rook’s native packages

From the repository root, build the private test packages for this machine:

```sh
python3 packaging/build.py
```

Use `python packaging/build.py` on Windows. On macOS with the project’s Nix environment, use `direnv exec . make package` or `nix develop --command python3 packaging/build.py`.

| Build host | Files in `build/dist/` |
| --- | --- |
| Apple silicon Mac | `Rook-macos-arm64.dmg` |
| Windows 10/11 x64 | `Rook-windows-x64.zip`, `Rook-windows-x64.exe` |
| Debian-family Linux x64 | `Rook-linux-x64.AppImage`, `Rook-linux-x64.deb` |

The script uses the `major.minor.patch` version in `package.blood` and verifies the packages before replacing the previous output. It needs Python 3.9+, Git, the Blood toolchain pinned in `package.blood` already on `PATH`, and network access for uncached Blood dependencies. It does not publish the packages.

## Set up the build host

- **macOS:** macOS 15+, Apple silicon, and Xcode Command Line Tools 16.3+ (`clang`, `lipo`, `otool`). macOS supplies `codesign` and `hdiutil`; the Nix shell supplies the project’s Blood and Clang configuration. The default bundle uses an ad hoc signature for local launch.
- **Windows:** use an **x64 Native Tools Command Prompt** or a PowerShell session initialized for x64 Visual Studio C++ tools. Install or provision Visual Studio C++ Build Tools with a Windows 10/11 SDK, LLVM Clang 19+ and `lld-link`, and [Inno Setup 6](https://jrsoftware.org/isinfo.php) (6.3 or newer). The script looks for `ISCC.exe` on `PATH` and under `%ProgramFiles(x86)%\Inno Setup 6`; `ROOK_ISCC` can point at the exact compiler executable. The installer is unsigned and installs per user, with a Start menu shortcut and an uninstaller.
- **Linux:** use Ubuntu 24.04 x64 as the CI build baseline. Build against the desktop libraries on that baseline; an AppImage built on a newer host can require a newer glibc. The script uses `clang` on `PATH` unless `BLOOD_CC` names another Clang. Use the matching LLVM shared library via `BLOOD_LIBLLVM` if Blood cannot find it.

Linux CI dependencies (install in the CI runner or a disposable build environment):

```sh
sudo apt-get install --no-install-recommends \
  python3 git clang-20 lld-20 libclang-rt-20-dev libllvm20 \
  libwayland-dev libxkbcommon-dev libxcb1-dev libxcb-randr0-dev \
  libfontconfig-dev libfreetype-dev libharfbuzz-dev libglib2.0-dev \
  dpkg-dev patchelf desktop-file-utils pkg-config
export BLOOD_CC=/usr/bin/clang-20
export BLOOD_GIT=/usr/bin/git
export BLOOD_LIBLLVM=/usr/lib/x86_64-linux-gnu/libLLVM.so.20.1
export PATH="/usr/lib/llvm-20/bin:$PATH"
python3 packaging/build.py
```

Blood UI in `package.lock` uses **wgpu-native v29** and Vulkan. The script downloads the checksum-pinned wgpu-native headers and shared library, appimagetool, and AppImage runtime listed in [`linux-tools.json`](linux-tools.json) into temporary staging. No wgpu-native system installation, FUSE mount, or root access is needed to package. The build rejects a headless-only Blood UI executable and verifies that the loader resolves the packaged GPU library. Both Linux packages bundle that library; the system supplies the Vulkan loader and driver, desktop and font libraries, and fonts. For an Ubuntu launch test without a hardware GPU, install `libvulkan1 mesa-vulkan-drivers` and use a display session or `xvfb` with `xauth`. To launch an AppImage without FUSE, use the extraction command below.

On Linux Rook also uses GIO/GObject from the host. The Clang wrapper forwards `pkg-config --cflags gio-2.0`; at runtime, Rook reads the GNOME `org.gnome.desktop.interface` GSettings schema to honor disabled animations. The schema is available from `gsettings-desktop-schemas` on Ubuntu. If it is absent, Rook uses its normal animations. On Wayland compositors that do not supply server-side decorations, Rook has no fallback client-side title bar or window controls. Test on X11 or a compositor that supplies decorations if you need to exercise those controls.

## Sign and notarize a Mac test build

With a Developer ID Application certificate in the keychain and credentials stored in a `notarytool` keychain profile, pass the actual identity and profile:

```sh
python3 packaging/build.py \
  --mac-sign-identity 'Developer ID Application: YOUR NAME (TEAMID)' \
  --mac-notary-profile YOUR_PROFILE
```

This signs the bundle and the disk image, submits the image to Apple and staples its accepted ticket before delivery. Omit both options for private CI. A Developer ID signature alone can be produced by supplying only `--mac-sign-identity`.

## Smoke-test the packaged app

Run script tests with `python3 -B -m unittest discover -s packaging` (use `python` on Windows). The packaging command also mounts or extracts the resulting DMG, ZIP, AppImage and deb and checks their contents against the staged payload. It checks the Windows installer’s executable format; use a Windows session for the installer smoke test.

On each installed or extracted copy, check that Rook opens directly to a playable board. Move `e2` to `e4`, wait for the computer’s reply, resize to the minimum window size, then quit and reopen.

- **macOS:** Open the DMG in Finder, drag `Rook.app` to Applications, and run that copy. For a notarized build, `xcrun stapler validate build/dist/Rook-macos-arm64.dmg` checks the delivered ticket.
- **Windows:** Extract the ZIP and launch `Rook\Rook.exe`. Run the EXE installer, launch Rook from the Start menu, and verify the installed `Rook.exe` and `THIRD-PARTY-NOTICES.txt` are in `%LOCALAPPDATA%\Programs\Rook`. Uninstall using Settings → Apps.
- **Linux:** Open the AppImage or run the FUSE-free command below. For the deb, launch the extracted executable without installing, or in a disposable Debian-family desktop use `sudo apt install ./build/dist/Rook-linux-x64.deb`, launch Rook from the application menu, and remove it with `sudo apt remove rook`.

```sh
chmod +x build/dist/Rook-linux-x64.AppImage
build/dist/Rook-linux-x64.AppImage --appimage-extract-and-run

smoke_dir=$(mktemp -d)
dpkg-deb --extract build/dist/Rook-linux-x64.deb "$smoke_dir"
"$smoke_dir/usr/bin/rook"
```

## Third-party notices

Every package includes `THIRD-PARTY-NOTICES.txt`. Linux packages add the wgpu-native license texts; the AppImage also includes the runtime’s license and upstream component links under `usr/share/doc/rook`. These are private test packages. Before redistributing the Linux binaries, review the notices for the statically linked dependencies and the corresponding source requirements for the [AppImage runtime and its embedded libraries](https://github.com/AppImage/type2-runtime/blob/20251108/LICENSE).
