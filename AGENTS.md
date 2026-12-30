# Rook

## Nix and Blood

- When bumping Blood, update `package.blood`’s `toolchain` and the platform checksums in `blood-archives.json`. Nix and `ci/install-blood.py` read both. `.Blood` dependencies follow the compiler tag, so refresh `package.lock` and review `THIRD-PARTY-NOTICES.txt`.
- Keep `BLOOD_GIT` and `BLOOD_LIBLLVM` explicit. Blood probes `/usr/bin/git` and host LLVM locations even when Nix tools come first on `PATH`.
- Keep the macOS SDK in `mkShell.buildInputs`. Putting it in `packages` left `SDKROOT` pointing at the older default SDK. Check with `direnv exec . printenv SDKROOT`.
- If Blood refuses `ui` headers as “outside package root”, check the `rook-clang` wrapper’s `lib` and `include` links for Clang and CUPS. Run `direnv exec . make app`; `nix flake check` misses native link failures.
- Blood rejects `BLOOD_CACHE_DIR` and `BLOOD_PKG_CACHE` inside the checkout, even under `.blood/`. Use an external temporary cache for cold builds; run `blood pkg fetch` before `--frozen` on an empty cache.
- `chess/`, `play/`, `art/`, and `native/` share the `rook` namespace in one package. Keep tests beside their owners and executable verification tools in `verification/`. Update the explicit staging list in `web/build.mjs` when moving or adding shared sources.

## Chess engine

- Keep `Layout.after` allocation-free. Previews, intended claims and perft share it; actual play goes through `Position.commit` for game-over checks, history and notation.
- `Layout.allows` uses a queen to test promotion legality. Enumerate all four choices in `Layout.moves`; keep the original board intact until `Game.command` receives the choice.
- `Position.history` holds repetition keys since the last irreversible change. A quiet move that loses castling rights clears it while the quiet counter advances. Use `scoresheet` for the full game.
- `Layout.impossible` returning `false` can mean the search hit a limit. Changes affect dead draws and one-sided resignation or flag-fall decisions; test both paths in `chess/adjudication_tests.blood`.

## Offline opponent

- `Game.opening()` creates a two-player game. `Game.computer_opening()` in `play/session.blood` sets the launch default for both desktop and web. Reset `Game.position` in place so New Game preserves the opponent and difficulty.
- `Search.fivefold` already counts the root through `Position.history`. Skip stack frame zero and exclude the saved history once `reversible_from` advances.
- `Search.start` trusts the committed `Position.outcome`. Inside the tree, use `Layout.insufficient()` for material draws; running `Layout.dead()` at every node would nest a second search.
- Blood UI delivers `cmds.after` on display ticks. A 1 ms delay can cost a full frame, so bound each `Search.advance` by both elapsed time and nodes, and measure replies in the native window.
- Each `Think` timer gets a fresh generation. Recheck it even if the ply matches: reopening play after a menu or restart can leave an old timer queued for the same ply.
- For reproducible tactical tests, pass `std.u64.MAX` to both `Search.start` and `Search.advance` and bound work by nodes. A zero slice deadline yields immediately; expiring the total deadline ends the search.

## Blood UI and verification

- `HEIGHT` and `MIN_HEIGHT` exclude the title bar. `title_height()` adds 40 points only on macOS. Subtract it before `Grid.fit` and add it back to `grid.y`; `verification/capture.blood`’s `click` and `resize` already apply the inset.
- A promotion button takes focus before its click arrives. Gate board blur cancellation on a held gesture or the panel disappears before the choice commits.
- In `verification/capture.blood`, `scene.input` takes logical points; `window.post_event` takes sixteenths of a point. After changing a fixture directly, invalidate and step the scene before clicking its new controls.
- For automated replies, follow `await_reply`: keep polling and presenting with `scene.wants_frame()` until the ply advances and the scene goes idle. A finished human glide can still have a search timer pending.
- `make verify` captures presented Metal frames in `build/` without screen-recording access. Use a macOS window capture to check the native traffic lights; they sit outside the Metal frame.
- `make harden` selects the property test by `-k 'generated games'`. Update the Makefile if renaming it; `--seeds` skips unseeded tests, so keep the full test run separate.
