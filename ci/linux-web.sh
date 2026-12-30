#!/usr/bin/env bash
# Install the standalone esbuild binary and pure Python oracle outside the checkout.
set -euo pipefail
dest=${1:?provide an empty directory for web tools}
mkdir "$dest"
cd "$dest"
curl --fail --silent --show-error --retry 2 --max-time 60 \
  https://registry.npmjs.org/@esbuild/linux-x64/-/linux-x64-0.27.2.tgz -o esbuild.tgz
echo '4ac0a36a8573ef6b612263661e7c77343a38789485344e1875cf33a498292310  esbuild.tgz' | sha256sum -c -
tar -xzf esbuild.tgz --strip-components=2 package/bin/esbuild
curl --fail --silent --show-error --retry 2 --max-time 60 \
  https://files.pythonhosted.org/packages/93/09/7d04d7581ae3bb8b598017941781bceb7959dd1b13e3ebf7b6a2cd843bc9/chess-1.11.2.tar.gz -o chess.tgz
echo 'a8b43e5678fdb3000695bdaa573117ad683761e5ca38e591c4826eba6d25bb39  chess.tgz' | sha256sum -c -
tar -xzf chess.tgz --strip-components=1 chess-1.11.2/chess
