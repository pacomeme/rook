# Browser play

- Add new JS modules to the copy list in `web/build.mjs` so esbuild can resolve them in staging. The build generates `pieces.mjs` from `web/art.blood` and `downloads.mjs` from metadata; `web/downloads.mjs` is the build-time validator.
- Keep the `commands` array in `engine.mjs` in the numeric order of `rook_command` in `web/bridge.blood.in`. `rook_choose` instead indexes the current `Game.choices()`; browser-only menu rows must preserve those indices.
- Moves and Settings keep Blood’s `More` panel open to pause the opponent. Standalone dialogs must also cancel the queued frame, block `schedule()` while open and resume on close, including after a tab visibility change.
- Promotion opens on `pointerup`. The following synthetic click can reach `strip.mjs`’s outside-click handler and immediately cancel it. Keep the one-shot capture guard in `board.mjs` and test both tap and drag promotion.
- Keep Blunder Guard visuals distinct from Hints on the web (warning heading color, muted attempted-move arrow without a Hint source box) and check move legality in `applyPreviewMove` before animating refutation steps. Keep Stage-1 `nudgeOnly` hints from rendering `focal` rings on the destination square.

## Homepage and browser checks

- `#play` switches layouts on the same board. Reload between independent browser tests; navigating back to `#play` can retain the previous game and hide the opening buttons.
- Scope the homepage return link to `#play > .back`. A descendant selector also matches `strip.mjs`’s “Back to More” button inside Moves and Settings.
- `web/engine.test.mjs` parses exactly three opening buttons with adjacent `data-from` and `data-to` attributes followed by a `<code>` label. Update the matcher and count when changing that markup.
- If OpenCode’s workspace preview says “Rook couldn’t start”, check the console for a CSP rejection of `WebAssembly.instantiate()`. Test via `direnv exec . make web-serve` or open `build/Rook.html` in a regular browser.
