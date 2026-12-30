#!/usr/bin/env bash
# Report the tools used by the native build and DMG packaging inside nix develop.
set -euo pipefail

/usr/bin/sw_vers
printf 'Architecture: %s\n' "$(uname -m)"
printf 'Nix SDK: %s\n' "$SDKROOT"
version="$SDKROOT/System/Library/CoreServices/SystemVersion.plist"
printf 'SDK version: %s (build %s)\n' \
    "$(plutil -extract ProductVersion raw "$version")" \
    "$(plutil -extract ProductBuildVersion raw "$version")"
printf 'Clang used by Blood: %s\n' "$BLOOD_CC"
"$BLOOD_CC" --version

# DMG Finder tools explicitly clear these variables before invoking Apple shims.
unset DEVELOPER_DIR SDKROOT
developer=$(/usr/bin/xcode-select -p)
printf 'Host Apple developer directory: %s\n' "$developer"
if [[ -x "$developer/usr/bin/xcodebuild" ]]; then
    /usr/bin/xcodebuild -version
else
    /usr/sbin/pkgutil --pkg-info com.apple.pkg.CLTools_Executables
fi
/usr/bin/xcrun clang --version
for tool in hdiutil codesign lipo otool iconutil; do
    printf '%s: %s\n' "$tool" "$(command -v "$tool")"
done
for tool in SetFile GetFileInfo; do
    printf 'Host %s: ' "$tool"
    /usr/bin/xcrun --find "$tool"
done
