# Play and verify an offline game

Open Rook and move a white piece. Rook plays Black and replies automatically. Both the computer opponent and two-player games run entirely on your device. Games are untimed, with White at the bottom initially.

Rook uses the [FIDE Laws of Chess effective 1 January 2023](https://handbook.fide.com/chapter/E012023) for standard chess. See [Rule coverage](#rule-coverage) for the limits of automatic adjudication.

## Choose an opponent

Click **CPU · Normal** below the board or press **P** to open **Play options**. Choose **Easy**, **Normal** or **Hard**, or select **Two players** to share the board. Use the arrow keys and Return to choose, or Escape to cancel.

Changing difficulty keeps your position. Switching opponents starts a fresh game, with confirmation if the current game is unfinished. **New game** keeps the selected opponent and difficulty. Relaunching starts a new game against Rook on Normal.

The [search](engine.blood) looks ahead up to 2, 3 or 5 half-moves respectively, with extra search for captures, promotions and escapes from check. It yields between short bursts of work so you can still use the menus. Opening a menu interrupts the search; closing it resumes play. The levels have no assigned Elo ratings.

## Play a move

Click the piece and its destination, drag it, or use Tab, the arrow keys and Space or Return. For castling, move the king two squares. For en passant, move to the empty square behind the pawn. To promote, choose Queen, Rook, Bishop or Knight. Escape cancels a selection or pending promotion. The board changes only after a complete legal move.

Use **More** (the three dots, or **M**) to claim a draw, resign or start over. Choose **New game** above the board in the browser or press **⌘N** in the Mac app. Confirm before replacing an unfinished game.

In the browser, **More** also opens the move list, flips the board and lets you undo a move (**⌘Z** or **Ctrl+Z**). Undo against the computer takes you back to your previous turn. Open **Settings** to preview coordinates, move hints and animation. **Done** keeps those choices in this browser when storage is available.

In two-player games, the player who just moved can offer a draw after both players have moved. The other player can accept, decline or play a move to decline. Resignation applies to the player whose turn it is.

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

- **Articles 1–3:** [position.blood](position.blood) separates attacks from legal moves. Pinned pieces still attack. The engine tests the moving king after all captures, rook movement and promotion. Castling also checks the start and transit squares.
- **Articles 4 and 7:** selection and dragging are reversible digital gestures. Rook rejects illegal attempts before committing them. Physical touch-move, clock presses and arbiter penalties apply to other settings.
- **Articles 5, 6.9 and 9:** [game.blood](game.blood) tracks results, claims and offers. The engine accepts a flag-fall result for a specified side; the local app has no running clock. Resignation and flag fall produce a draw if the opponent cannot possibly mate.
- **Article 8 and Appendix C:** [notation.blood](notation.blood) generates English standard algebraic notation. The scoresheet stays in memory for the current game. The strip shows the last move when space allows.
- **Articles 10–12, appendices and guidelines:** local results identify the winner or draw. Event scoring, conduct, arbitration, time controls, adjournment, Chess960 and other competition procedures are outside this mode. The separate [Online Chess Regulations](https://handbook.fide.com/chapter/OnlineChessRegulations) have different automatic draw thresholds (§5.4).

### Limit of dead-position detection

FIDE asks whether **any** legal continuation could lead to mate, even with cooperation. For example, two knights against a bare king can still mate. [endgame.blood](endgame.blood) checks material, bishop square colours, sealed pawn walls and constrained continuations. It explores up to eight plies and 48 branching positions, stopping at more than three replies or a promotion. An inconclusive search leaves play open. Rare dead positions can therefore continue, and a resignation or flag fall in a position with no mating sequence can incorrectly award a win. This is a limit on full adjudication.

## Share the browser game

Serve `build/site/` on a static host. Choose **Play in browser** on the homepage to focus on the board. Move a white piece or pick a suggested opening to play the first move. Returning to the homepage keeps the game in progress.

For offline testing, open `build/Rook.html` directly in a browser with JavaScript and WebAssembly enabled. Each time you open it, you start a fresh game.

To build and test the page, use the development shell described below:

```sh
make web-check
```

`make web` builds the page alone. `make web-check` also runs the WebAssembly tests, including the same 50 reference games as `make differential`. `make web-serve` builds the page and previews it at <http://127.0.0.1:8080/> on this machine. Stop the preview with Ctrl+C.

## Build and verify

On Apple Silicon with macOS 15 or later, run `direnv allow` once in the checkout with the direnv shell hook enabled, or enter `nix develop`. The flake supplies Blood 0.0.26, the macOS SDK, Clang, LLVM, Git, Make, Python with `chess`, Node.js, esbuild and wasm-ld. macOS provides `codesign` and `open`.

```sh
make run
make harden
make differential
```

`make run` builds and opens `build/Rook.app`. The first build needs network access to cache the Blood dependencies pinned in `package.lock`.

`make harden` runs checking, lint, tests, native interactions, guarded release tests and 64 seeds of generated games. The native checks open a window and write screenshots to `build/`. [rules_tests.blood](rules_tests.blood) counts legal move trees, including 197,281 leaves at depth four from the start and 97,862 at depth three from Kiwipete. [verify_tests.blood](verify_tests.blood) checks a 26-state, 78-transition repetition model against the engine. Exhaustiveness applies to that model only.

`make differential` compares every legal move, the played move's notation, and the resulting board state and automatic outcome against Python's `chess` 1.11.2 at 9,801 plies in 50 deterministic games. The board check includes the side to move, castling rights, en passant target, and halfmove clock. The reference detects insufficient material but does not cover Rook's other dead-position rules. Python is used only for generating test data. The app runs offline.
