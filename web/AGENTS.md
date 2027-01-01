# WebAssembly build and bridge

- `build.mjs` copies an explicit list of shared `chess/` and `play/` sources into a separate package and renames `bridge.blood.in` there. Update the staging list when moving or adding shared sources; `blood check` at the repo root misses this build.
- Keep `ROOK_WASM_CC` scoped to the staged build. The Nix native Clang wrapper adds `-fzero-call-used-regs=used-gpr`, which Wasm rejects. `rook.art.main` still runs under the native toolchain.
- For `rook.art.main`, `build.mjs` removes the staged bridge, adds `art/graphite.blood`, `art/sets.blood` and `web/art.blood`, and writes a `.Stdio` manifest. Keep texture upload and SVG rasterization in `native/textures.blood`; the web runner has no desktop SDK.
- On `wasm32-unknown-unknown`, `std.perf.now_ns()` returns zero. `site/engine.mjs` samples `performance.now()` between 16-node batches; `WebGame.step` converts the `Level.limits()` duration from nanoseconds to milliseconds.
- Serialize `promotion` on `refutation` moves (not just `suggestion`) in `web/bridge.blood.in` coaching JSON (`write_advice`, `rook_check_blunder`, `rook_check_retry`), or browser line previews animate unpromoted pawns onto the back rank.
- Undo and saved games replay `Position.played` through `Position.commit`. The log records committed moves, including promotion choices and computer replies. A successful `rook_move` can open promotion without advancing the ply. Against Rook, undo returns to the human’s turn and never removes the computer’s opening move when the human plays Black.

## Page assembly

- `build.mjs` builds the standalone game from `site/index.html` first, then wraps it with `site/home.html` split at `<!-- board -->`. Guard homepage-only DOM access in the shared `site/app.mjs` so `play.html` still works.
- `ROOK_DOWNLOADS_JSON` is a build-time file path. With nonempty metadata over HTTP, `prepareDownloads()` moves `#download` from the game footer to `#desktop` on the homepage. Rebuild without the variable after testing mock links.
