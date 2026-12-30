# WebAssembly build and bridge

- `build.mjs` copies an explicit list of Blood sources into a separate package and renames `bridge.blood.in` there. Add new engine modules to `sources`; `blood check` at the repo root misses this build.
- Keep `ROOK_WASM_CC` scoped to the staged build. The Nix native Clang wrapper adds `-fzero-call-used-regs=used-gpr`, which Wasm rejects. `rook.art.main` still runs under the native toolchain.
- `build.mjs` reuses the Wasm staging directory for `rook.art.main`, replacing the bridge with `graphite.blood` and `art.blood` under a `.Stdio` manifest. Keep UI and SVG rasterization in `textures.blood`; the web runner has no desktop SDK.
- On `wasm32-unknown-unknown`, `std.perf.now_ns()` returns zero. `site/engine.mjs` samples `performance.now()` between 16-node batches; `WebGame.step` converts the `Level.limits()` duration from nanoseconds to milliseconds.
- Undo and saved games replay `Position.played` through `Position.commit`. The log records committed moves, including promotion choices and computer replies. A successful `rook_move` can open promotion without advancing the ply. Against Rook, undo returns to the human’s turn and never removes the computer’s opening move when the human plays Black.

## Page assembly

- `build.mjs` builds the standalone game from `site/index.html` first, then wraps it with `site/home.html` split at `<!-- board -->`. Guard homepage-only DOM access in the shared `site/app.mjs` so `play.html` still works.
- `ROOK_DOWNLOADS_JSON` is a build-time file path. With nonempty metadata over HTTP, `prepareDownloads()` moves `#download` from the game footer to `#desktop` on the homepage. Rebuild without the variable after testing mock links.
