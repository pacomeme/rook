# Play and verify an offline game

Open Rook and move a white piece. In a new game, Rook plays Black by default and replies automatically. An unfinished game resumes on launch when local storage is available. Both the computer opponent and two-player games are untimed and run entirely on your device.

Rook uses the [FIDE Laws of Chess effective 1 January 2023](https://handbook.fide.com/chapter/E012023) for standard chess. See [Rule coverage](#rule-coverage) for the limits of automatic adjudication.

## Choose an opponent

Click **Rook · Adaptive** below the board or press **P** to open **Play options**. Pick a difficulty or select **Two players** to share the board. Use the arrow keys and Return to choose, or Escape to cancel.

Changing difficulty keeps your position. Under **Play as**, choose **White**, **Random** or **Black**. Changing opponents or color starts a fresh game. **Random** starts a fresh game even if you get the same color. Rook asks for confirmation before replacing a game in progress and makes the opening move when you play Black. **New game** keeps your opponent, color and difficulty.

**Easy** leaves more chances to recover by sometimes choosing a plausible alternative. **Normal** plays a steadier practice game. **Hard** searches deeper for tactics and defenses. Rook can draw on a small offline opening book. Its [search](chess/engine.blood) works within a time limit and yields so the board stays responsive. Opening a menu interrupts the search; closing it resumes play. The levels have no assigned Elo ratings.

## Play a move

Click the piece and its destination, drag it, or use Tab, the arrow keys and Space or Return. For castling, move the king two squares. For en passant, move to the empty square behind the pawn. To promote, choose Queen, Rook, Bishop or Knight. Escape cancels a selection or pending promotion. The board changes only after a complete legal move.

Use **More** (the three dots, or **M**) to claim a draw or resign. Choose **New game** in the browser header or in **More** on desktop. Desktop also supports **⌘N** on Mac (**Ctrl+N** on Windows or Linux). Confirm before replacing an unfinished game.

Use **Undo**, **Hint** and **Flip** below the board. Undo against the computer takes you back to your previous turn. Open **Settings** to preview coordinates, legal-move markers, animation and move sounds; sounds are off by default. **Done** saves the choices when storage is available.

A number such as **+3** beside a player shows their material advantage in pawn units. Near the last move, **2×** means the position has occurred twice. **30/50** counts progress toward a fifty-move draw claim. A pawn move or capture resets that count.

Open **Games** to revisit a game on this device. Desktop keeps up to 50 recent games. The browser resumes the latest unfinished game on launch. If browser storage is blocked or full, games may only remain in the current tab. Export a PGN to keep a copy. A downloaded `Rook.html` can also use **More → Save game** and **Open game…** for a portable `.rook` file, even when storage for local pages is blocked.

In two-player games, the player who just moved can offer a draw after both players have moved. The other player can accept, decline or play a move to decline. Resignation applies to the player whose turn it is.

## Review, practice and share

Select the last move to open the timeline. Drag the slider, select a move or step through the line with Left and Right. **More → Moves** opens the full scoresheet. On desktop, **R** also opens it. In the browser, Shift+Left or Shift+Right starts review from the board.

Play another move to try a variation, or choose **Play Rook** to practice from that position. **Return to game** restores the original game and board orientation. On desktop, Escape also returns when no piece, hint or menu is active.

**Hint** offers a clue. Choose **Show move** for an arrow and an explanation. Play the suggestion, choose a different move or press Escape to dismiss the hint.

After a game, choose **Review** to inspect the whole game. The timeline chart shows how Rook estimates White’s chances changed. Analysis runs locally and can take a moment. Select a marker to revisit a key position.

When Rook identifies a mistake to retry, choose **Retry** beside the result. For example, after `1. f3 e5 2. g4 Qh4#`, retrying White’s second move takes you back to the position after `1... e5`. Try a different move on the board. If it still allows mate, try again or reveal the suggestion. Rook can accept more than one move. These are quick estimates and can miss stronger lines. Returning restores the finished game and its original score.

Choose **Learn** or press **L** to practice without starting a new game. On your first visit, try a mate in one. You can also browse puzzles, explore opening plans, follow a master game or practice an endgame. Rook saves mistakes from games against the computer on this device. When a position is due for practice, it appears first in Learn. Return from a lesson to continue your original game.

Open **Commands** with **⌘K** or **Ctrl+K**. In the browser, type a feature name to find it. Press **?** for shortcuts.

On desktop, **More → Tools** offers undo, flip, hint, analysis, PGN and FEN actions. Shortcuts: **H** hint, **A** turning point, **Shift+P** practice, **G** games, **F** flip, **M** More and **P** play options. Use **⌘Z/O/S/C/V** on Mac, or **Ctrl+Z/O/S/C/V** on Windows and Linux, to undo, open PGN, export PGN, copy FEN or paste FEN. **⌘,** or **Ctrl+,** opens settings; **⌘Shift+N** or **Ctrl+Shift+N** opens another window.

Desktop opens UTF-8 PGN files up to 256 KiB and copies or pastes FEN through the clipboard. The browser opens `.rook`, `.pgn` or `.fen` files, or pasted PGN/FEN; it exports PGN and copies FEN. PGN import supports up to 256 KiB and 4,096 half-moves; unsupported or invalid games are rejected. PGN is an interchange format, not a substitute for the portable `.rook` file’s game settings.

PGN exchange keeps the main line, starting position and result. For recognized openings, Rook shows the opening name and ECO code in **Moves** and adds them to exported PGN. Comments, variations and player metadata are omitted. When the moves alone don’t establish the reported result, Rook displays a win as a resignation and a draw as an agreement. In review, export PGN to keep the line through the displayed move before returning. The Linux file picker needs Zenity or KDialog. On macOS you can also open a PGN with Rook from Finder.

## Claim a draw

In two-player mode, play `1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1`. Black can now choose **More → Claim draw with Ng8**. This declares the intended move and ends the game with the knight still on f6. If Black plays `Ng8` instead, White can claim on the resulting position. Rook shows one qualifying intended move when several would work.

| Condition | Result |
| --- | --- |
| Third occurrence or 100 consecutive half-moves without a pawn move or capture | The player on turn can claim now or declare a qualifying next move. |
| Fifth occurrence or 150 such half-moves | Automatic draw. Checkmate on the last move takes precedence. |
| No legal move | Checkmate if in check; otherwise stalemate. |
| Neither side can ever deliver mate | Automatic draw when Rook can establish that the position is dead. See limits below. |

The opening counts as an occurrence. Occurrences can be separated by other positions. The comparison includes piece placement, turn, castling rights and **legal** en passant availability. A pinned pawn that cannot capture en passant adds no right.

## Rule coverage

- **Articles 1–3:** [layout.blood](chess/layout.blood) separates attacks from legal moves. Pinned pieces still attack. The engine tests the moving king after all captures, rook movement and promotion. Castling also checks the start and transit squares.
- **Articles 4 and 7:** selection and dragging are reversible digital gestures. Rook rejects illegal attempts before committing them. Physical touch-move, clock presses and arbiter penalties apply to other settings.
- **Articles 5, 6.9 and 9:** [position.blood](chess/position.blood) tracks results, claims and offers. The engine accepts a flag-fall result for a specified side; the local app has no running clock. Resignation and flag fall produce a draw if the opponent cannot possibly mate.
- **Article 8 and Appendix C:** [notation.blood](chess/notation.blood) generates English standard algebraic notation. The scoresheet is available for review and saved with game history when storage is available. The strip shows the last move when space allows.
- **Articles 10–12, appendices and guidelines:** local results identify the winner or draw. Event scoring, conduct, arbitration, time controls, adjournment, Chess960 and other competition procedures are outside this mode. The separate [Online Chess Regulations](https://handbook.fide.com/chapter/OnlineChessRegulations) have different automatic draw thresholds (§5.4).

### Limit of dead-position detection

FIDE asks whether **any** legal continuation could lead to mate, even with cooperation. For example, two knights against a bare king can still mate. [endgame.blood](chess/endgame.blood) checks material, bishop square colours, sealed pawn walls and constrained continuations. It explores up to eight plies and 48 branching positions, stopping at more than three replies or a promotion. An inconclusive search leaves play open. Rare dead positions can therefore continue, and a resignation or flag fall in a position with no mating sequence can incorrectly award a win. This is a limit on full adjudication.

## Share the browser game

Serve `build/site/` on a static host. Choose **Play in browser** on the homepage to focus on the board. Move a white piece or pick a suggested opening to play the first move. Returning to the homepage keeps the game in progress.

For offline testing, open `build/Rook.html` directly in a browser with JavaScript, WebAssembly and `DecompressionStream` (gzip) support. Whether games persist between visits depends on the browser's storage policy for local files.

To build and test the page, use the development shell described below:

```sh
make web-check
```

`make web` builds the page alone. `make web-check` also runs the WebAssembly tests, including the same 50 reference games and six draw scenarios as `make differential`. It runs eight seeded action sequences against the browser API. A failure prints its actions and a replay command. After building the page, replay seed 42 with:

```sh
ROOK_FUZZ_SEED=42 ROOK_FUZZ_STEPS=160 node --test web/engine.fuzz.test.mjs
```

Set `ROOK_FUZZ_TRACE=1` to print the actions on success too. `make web-serve` builds the page and previews it at <http://127.0.0.1:8080/>. Stop the preview with Ctrl+C.

For the optional browser interaction check, build the page first and run `node verification/browser-flows.cjs` with `playwright-core` and its Chromium headless shell available. The check uses disposable browser profiles, serves the built homepage through local request interception, and opens `Rook.html` offline. It exercises touch and mouse input, learning, retry, review and saved games. Screenshots go to `build/browser-flows/`.

## Build and verify

On Apple Silicon with macOS 15 or later, run `direnv allow` once in the checkout with the direnv shell hook enabled, or enter `nix develop`. The flake supplies Blood 0.0.26, the macOS SDK, Clang, LLVM, Git, Make, Python with `chess`, Node.js, esbuild, wasm-ld and Binaryen’s `wasm-opt`. macOS provides `codesign` and `open`.

```sh
make run
make harden
make differential
```

`make run` builds and opens `build/Rook.app`. The first build needs network access to cache the Blood dependencies pinned in `package.lock`.

`make harden` runs checking, lint, tests, native interactions, guarded release tests and 64 seeds of generated games. The native checks open a window and write screenshots to `build/`. [rules_tests.blood](chess/rules_tests.blood) counts legal move trees, including 197,281 leaves at depth four from the start and 97,862 at depth three from Kiwipete. [verify_tests.blood](chess/verify_tests.blood) checks a 26-state, 78-transition repetition model using a fixed four-ply cycle.

[timer_tests.blood](native/timer_tests.blood) checks 1,040 states and 8,017 transitions against the native board's timer handling. The model allows old and duplicate callbacks in any order and bounds each trace to one restart, one menu visit, one partial search slice, and one intermediate frame per glide. It supplies deterministic search-slice results; the native capture checks exercise the real search and window on macOS.

`make differential` compares every legal move, the played move's notation, and the resulting board state and automatic outcome against Python's `chess` 1.11.2 at 9,801 plies in 50 deterministic games. The board check includes the side to move, castling rights, en passant target, and halfmove clock. Six additional scenarios cover intended threefold, automatic fivefold, claims at 99 and 100 halfmoves, and the automatic draw at 150 halfmoves with checkmate precedence. Claims leave the board and scoresheet unchanged. Python generates test data; the app runs offline.

`make endgame-differential` checks seven positions separately. It compares Rook's dead-position and one-sided mating decisions with a search of legal continuations in python-chess. For three fixtures the search exhausts the reachable layout graph; for the other four it finds a cooperative mate in one or two plies. This check ignores repetition and halfmove counters and applies only to the listed positions. It fails if a search reaches its 20,000-layout limit without a result.

See [difficulty calibration](verification/DIFFICULTY.md) for paired matches, tactical benchmarks, latency probes and the player study protocol.
