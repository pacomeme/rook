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
- `Search.fivefold` already counts the root through `Position.history`. Skip stack frame zero and exclude the saved history once `reversible_from` advances. Keep FIDE fivefold/75-move adjudication in `Position`, while scoring in-tree repetitions and 50-move draws as `0` in search so the engine sees perpetuals and claimable draws.
- `Search.start` trusts the committed `Position.outcome`. Inside the tree, use `Layout.insufficient()` for material draws; running `Layout.dead()` at every node would nest a second search.
- Keep `SEE_VALUES` equal for bishop and knight (or tolerate minor-piece parity in `see_ge`) so defended `BxN` trades are not pruned from QSearch or ordered behind quiet moves. Handle back-rank promotions in `FastBoard.see`'s recapture loop, and remember `FastBoard.see` ignores pins.
- Apply `personality.contempt` in `FastBoard.evaluate_search` relative to the root side rather than side-to-move; adding it to side-to-move flips sign on odd depths and QSearch plies.
- In `Search`: `improving` narrows the RFP margin to prune *more* aggressively; amortize `std.perf.now_ns()` across batches of nodes instead of checking every visit; prevent TT `same_key` from overwriting deeper `TT_EXACT` entries with depth-0 QSearch bounds; and order root moves with SEE-aware scoring so a depth-0 abort never falls back to a losing MVV-LVA capture.
- Do not rely on `track_second = true` (`pv_node = true`, `margin = 350`) under small node budgets or high/mate `alpha` (it disables ply-1 PVS/LMR/RFP/NMP and inflates fail-high second-best scores). Use an excluded-move second pass with normal pruning for `top_two()` and UCI `MultiPV 2`.
- Blood UI delivers `cmds.after` on display ticks. A 1 ms delay can cost a full frame, so bound each `Search.advance` by both elapsed time and nodes, and measure replies in the native window.
- Each `Think` timer gets a fresh generation. Recheck it even if the ply matches: reopening play after a menu or restart can leave an old timer queued for the same ply.
- For reproducible tactical tests, pass `std.u64.MAX` to both `Search.start` and `Search.advance` and bound work by nodes. A zero slice deadline yields immediately; expiring the total deadline ends the search.

## Coaching, hints and blunder guard

- Base `Position.check_blunder` on search-backed before-vs-after `win_probability_pct()` drops (skipping forced single-move positions and opening book) rather than 1-ply SEE rules. Pure SEE misses minor-vs-pawn (`-220/-230`), exchange (`-170/-180`), already-hanging pieces (`before_see >= 250`), and 2-ply tactics while falsely flagging sacrifices, desperados, and pinned recapturers. Any refutation lookup must respect `in_check()` via legal move generation (not raw `attackers()`).
- Consult `book_move` in `Position.hint` during opening plies and slice hint searches (or budget enough nodes to match opponent depth); a synchronous 2,400-node cap collapses to depth 1–2 while Rook plays at depth 5–24. During Stage-1 nudges (`hint_nudged` / `nudgeOnly`), hide `focal` squares equal to `suggestion.target` and omit SAN from fallback titles.
- Gate `classify_move` motifs on real tactical impact: exclude two-pawn forks, trivial pawn pins, skewers where the front piece is not actually threatened, and `detect_trapped` when the attacker can be blocked/captured or the target defended. Distinguish defensive/saving moves from generic fallbacks and avoid warning copy on normal defended squares.
- Do not let `Position.turning_point`'s 1-ply `fast_tactic` short-circuit `GameReview` on routine trades or recaptures (e.g. `Qxd8+ Kxd8`, `2. exd5 Qxd5`). Never draw a `ply + 1` refutation arrow on the pre-blunder board at `ply`—show refutations only in preview after animating `played` or on `ply + 1`.
- In `GameReview` and `check_retry`, attribute checkmate turning points to the blunder *before* mate (scoring the final mate `10,000` deletes that blunder via 6-ply NMS), filter/prioritize the human's side against Rook, exclude routine recaptures from `ResourcefulSave`, and do not let `check_retry`'s 5% win-probability window accept a non-mating move when a forced mate is available.

## Blood UI and verification

- `HEIGHT` and `MIN_HEIGHT` exclude the title bar. `title_height()` adds 40 points only on macOS. Subtract it before `Grid.fit` and add it back to `grid.y`; `verification/capture.blood`’s `click` and `resize` already apply the inset.
- A promotion button takes focus before its click arrives. Gate board blur cancellation on a held gesture or the panel disappears before the choice commits.
- In `verification/capture.blood`, `scene.input` takes logical points; `window.post_event` takes sixteenths of a point. After changing a fixture directly, invalidate and step the scene before clicking its new controls.
- For automated replies, follow `await_reply`: keep polling and presenting with `scene.wants_frame()` until the ply advances and the scene goes idle. A finished human glide can still have a search timer pending.
- `make verify` captures presented Metal frames in `build/` without screen-recording access. Use a macOS window capture to check the native traffic lights; they sit outside the Metal frame.
- `make harden` selects the property test by `-k 'generated games'`. Update the Makefile if renaming it; `--seeds` skips unseeded tests, so keep the full test run separate.
