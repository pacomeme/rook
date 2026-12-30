#!/usr/bin/env bash
# Pull the private builder in a separate Actions step before running the flake.
set -euo pipefail

image=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["builder"] or "")' < "$1")
if [[ -z $image ]]; then
    exit 0
fi
if [[ ! $image =~ ^ghcr\.io/pacomeme/rook-builder@sha256:[0-9a-f]{64}$ ]]; then
    echo "Expected a digest-pinned ghcr.io/pacomeme/rook-builder in $1" >&2
    exit 1
fi

DOCKER_CONFIG=$(mktemp -d)
export DOCKER_CONFIG
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin <<< "$GH_TOKEN"
unset GH_TOKEN
time docker pull --platform linux/amd64 "$image"
echo "image=$image" >> "$GITHUB_OUTPUT"
