#!/usr/bin/env bash
# Enter the native Ubuntu toolchain with only the caller's selected caches.
set -euo pipefail

HOME=$(mktemp -d)
export HOME
python3 ci/install-blood.py "$HOME/blood"
export PATH="$HOME/blood:/usr/lib/llvm-20/bin:$PATH"
export BLOOD_TOOLCHAIN_AUTO=0
export BLOOD_STD_STORE="$HOME/blood/std-store"
export BLOOD_CC=/usr/bin/clang-20
# dpkg-shlibdeps probes the compiler target via CC.
export CC="$BLOOD_CC"
export BLOOD_GIT=/usr/bin/git
export BLOOD_LIBLLVM=/usr/lib/x86_64-linux-gnu/libLLVM.so.20.1
blood --version
"$BLOOD_CC" --version
python3 packaging/build.py --check-linux
