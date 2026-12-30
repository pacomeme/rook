# Browser play

- Add new JS modules to the copy list in `web/build.mjs` so esbuild can resolve them in staging. The build generates `pieces.mjs` from `web/art.blood` and `downloads.mjs` from metadata; `web/downloads.mjs` is the build-time validator.
- Keep the `commands` array in `engine.mjs` in the numeric order of `rook_command` in `web/bridge.blood.in`. `rook_choose` instead indexes the current `Game.choices()`; browser-only menu rows must preserve those indices.
- Moves and Settings keep Blood’s `More` panel open to pause the opponent. Standalone dialogs must also cancel the queued frame, block `schedule()` while open and resume on close, including after a tab visibility change.
- Promotion opens on `pointerup`. The following synthetic click can reach `strip.mjs`’s outside-click handler and immediately cancel it. Keep the one-shot capture guard in `board.mjs` and test both tap and drag promotion.
