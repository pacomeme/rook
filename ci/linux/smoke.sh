#!/usr/bin/env bash
# Exercise a shipped Linux artifact in a fresh Ubuntu 24.04 container.
set -euo pipefail

if [[ $# != 1 || ( $1 != deb && $1 != appimage ) ]]; then
    echo "Usage: bash /smoke.sh deb|appimage" >&2
    exit 2
fi

export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=3 -o APT::Update::Error-Mode=any update
# Xvfb and xdotool are test tools; Mesa supplies the software Vulkan driver.
apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
    xvfb xauth xdotool mesa-vulkan-drivers fonts-dejavu-core

case "$1" in
    deb)
        apt-get -o Acquire::Retries=3 install -y --no-install-recommends /dist/Rook-linux-x64.deb
        executable=/usr/bin/rook
        ;;
    appimage)
        # The AppImage uses the host's desktop, font, and Vulkan libraries.
        apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
            libwayland-client0 libxcb1 libxcb-randr0 libxkbcommon0 \
            libharfbuzz0b libfontconfig1 libfreetype6 libglib2.0-0t64 libvulkan1
        executable=/dist/Rook-linux-x64.AppImage
        ;;
esac

# Mesa packages use either an architecture suffix or an unqualified name.
drivers=(/usr/share/vulkan/icd.d/lvp_icd*.json)
if [[ ${#drivers[@]} != 1 || ! -f ${drivers[0]} ]]; then
    echo "Expected one Mesa software Vulkan driver, found: ${drivers[*]}" >&2
    exit 1
fi
export VK_DRIVER_FILES=${drivers[0]}
export LIBGL_ALWAYS_SOFTWARE=1
XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_RUNTIME_DIR

# A private X server ensures that a matching visible window belongs to this run.
timeout -k 5s 45s xvfb-run -a -s '-screen 0 1280x800x24' bash -s -- "$1" "$executable" <<'SMOKE'
set -euo pipefail
log=$(mktemp)
pid=
cleanup() {
    if [[ -n $pid ]]; then
        kill "$pid" 2>/dev/null || :
        wait "$pid" 2>/dev/null || :
    fi
    rm -f "$log"
}
trap cleanup EXIT

if [[ $1 == appimage ]]; then
    "$2" --appimage-extract-and-run >"$log" 2>&1 &
else
    "$2" >"$log" 2>&1 &
fi
pid=$!
for ((attempt = 0; attempt < 30; attempt++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
        echo "Rook exited before opening a window:" >&2
        cat "$log" >&2
        exit 1
    fi
    if xdotool search --onlyvisible --name '^Rook$' >/dev/null 2>&1; then
        echo "Rook opened a visible window ($1, software Vulkan)."
        exit 0
    fi
    sleep 1
done
echo "Rook did not open a visible window within 30 seconds:" >&2
cat "$log" >&2
exit 1
SMOKE
