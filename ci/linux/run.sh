#!/usr/bin/env bash
# The flake supplies Docker, the minimal build context and the Ubuntu pins.
set -euo pipefail

if [[ $# -gt 1 || ( $# == 1 && $1 != --rebuild ) ]]; then
    echo "Usage: nix run .#linux [-- --rebuild]" >&2
    exit 2
fi
test -f ci/linux/build.sh || { echo "Run from the Rook checkout root" >&2; exit 2; }
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

if [[ -n ${ROOK_PULLED_BUILDER:-} && $# == 0 ]]; then
    if [[ $ROOK_PULLED_BUILDER != "$ROOK_BUILDER" ]]; then
        echo "Pulled builder does not match the digest in ci/linux/ubuntu.json" >&2
        exit 1
    fi
    image=$ROOK_BUILDER
else
    echo "Building Ubuntu $ROOK_BASE from snapshot $ROOK_SNAPSHOT"
    time docker build --platform linux/amd64 --iidfile "$scratch/id" \
        --build-arg "BASE=$ROOK_BASE" --build-arg "SNAPSHOT=$ROOK_SNAPSHOT" \
        --label "io.rook.recipe=$ROOK_RECIPE" "$ROOK_CONTEXT"
    image=$(<"$scratch/id")
fi
label=$(docker image inspect --format '{{index .Config.Labels "io.rook.recipe"}}' "$image")
if [[ $label != "$ROOK_RECIPE" ]]; then
    echo "Builder $image does not match the checked-in recipe. Rebuild and update ci/linux/ubuntu.json." >&2
    exit 1
fi
echo "Linux builder: $image (recipe $ROOK_RECIPE)"

if [[ -z ${ROOK_ORACLE_DIR:-} ]]; then
    make oracle-fixtures
    ROOK_ORACLE_DIR=$PWD/build
fi
downloads=${ROOK_DOWNLOAD_CACHE:-$scratch/downloads}
packages=${BLOOD_PKG_CACHE:-$scratch/packages}
mkdir -p "$downloads" "$packages"
for cache in "$downloads" "$packages"; do
    if [[ $(realpath "$cache")/ == "$(pwd -P)/"* ]]; then
        echo "Cache must be outside the checkout: $cache" >&2
        exit 1
    fi
done
time docker run --rm --platform linux/amd64 --pull never \
    --user "$(id -u):$(id -g)" --workdir /rook \
    --mount "type=bind,src=$PWD,dst=/rook" \
    --mount "type=bind,src=$(realpath "$ROOK_ORACLE_DIR"),dst=/oracles,readonly" \
    --mount "type=bind,src=$(realpath "$downloads"),dst=/downloads" \
    --mount "type=bind,src=$(realpath "$packages"),dst=/packages" \
    -e CI -e GITHUB_SHA -e ROOK_CI_TIME \
    -e ROOK_ORACLE_DIR=/oracles -e ROOK_DOWNLOAD_CACHE=/downloads -e BLOOD_PKG_CACHE=/packages \
    "$image" bash ci/linux/build.sh

for format in deb appimage; do
    echo "Checking $format on clean Ubuntu 24.04"
    time docker run --rm --platform linux/amd64 \
        --mount "type=bind,src=$PWD/build/dist,dst=/dist,readonly" \
        --mount "type=bind,src=$PWD/ci/linux/smoke.sh,dst=/smoke.sh,readonly" \
        "$ROOK_BASE" bash /smoke.sh "$format"
done

if [[ $# == 1 && -n ${GITHUB_OUTPUT:-} ]]; then
    echo "builder=$image" >> "$GITHUB_OUTPUT"
fi
