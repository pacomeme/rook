# Calibrate difficulty

Match results measure playing strength under a particular budget. Tactics measure a narrow set of decisions. Player studies measure whether Easy feels forgiving and whether Hard feels meaningfully harder. None yields a human Elo rating.

Run the commands below in the Rook development shell.

## Strength and tactics

```sh
make tactics             # 60,000 visits at most per position and level
python3 verification/tactics.py --wall-clock
make strength-adapter
```

The tactical runner uses 12 calibration and 30 held-out [CC0 Lichess](https://database.lichess.org/#puzzles) positions in `tactics-fixtures.json`. The file includes the original puzzle IDs, FENs, setup moves and recorded solutions. The runner accepts any mate in one where the puzzle calls for it. A different move in another puzzle is an answer mismatch, not proof that the move is unsound. Keep the held-out set frozen and use the calibration set for tuning. Compare both visits and completed depth; depth zero is the legal fallback. FEN alone cannot provide prior repetition history. The engine tests separately cover repetition, legal replies, mate safeguards and interrupted iterations.

`make strength-adapter` and `make uci` build just the chess sources and the selected adapter with `--opt z --lto full`. Optimizing for size can reduce nodes per second. Use the same toolchain and flags for both engines, especially for timed matches.

Build the same `strength.blood` adapter against the baseline revision as a second executable. For older revisions, copy `verification/strength.blood` and `verification/build_engine.py` into an export of that revision and run `python3 verification/build_engine.py strength` there. Then compare, for example:

```sh
python3 verification/strength.py \
  --a ./build/rook-strength --b /path/to/baseline-engine \
  --level-a hard --level-b hard --nodes 45000 --pairs 8 \
  --pgn build/hard-baseline.pgn
```

Use `--nodes 0` for production time limits without UI scheduling. The adapter replays the history through Rook's rules. The runner reverses colors for each opening and writes PGNs with seeds, levels, budgets and termination reasons. A ply-cap result is unfinished: it is reported and the pair is excluded from the paired score. Turn timings include process startup and history replay; use the UI probes for player-visible timings.

The eight built-in openings are for a pilot. For an acceptance run, supply `--openings` with a versioned list of diverse openings (one line of UCI moves each) and settle the sample size after the pilot. Record builds, hardware, seeds and time controls. Start with these proposed gates:

| Comparison | Candidate score target |
| --- | --- |
| Normal vs. new Easy | At least 60% |
| New Hard vs. Normal | At least 60% |
| Previous Easy vs. new Easy | At least 55% |
| New Hard vs. previous Hard | At least 55% |

Score is wins plus half of draws, divided by games. Require a lower 95% interval bound above 50% on the acceptance sample, and examine unfinished games separately. Use nearby, version-pinned external opponents to cross-check results if a UCI match harness is available.

## Reply latency

- **Native:** Run `make latency` with the window visible and leave it undisturbed. It measures 4 reviews of a 14-ply game, 12 hints and 20 replies per level through the native event loop. The CSV separates the presented review, hint or bot commit from the return to idle.
- **Wasm:** After `make web`, run `node verification/performance.mjs` or pass two Wasm paths to alternate builds. It checks a seeded 100-ply PGN and compares the game state and tactical advice. Times exclude rendering and display waits. Hint frames count calls to the current JS scheduler, independent of the Wasm build.
- **Browser:** Build the hosted page and standalone HTML with `make web`. Use a disposable fresh browser profile and run `browser-latency.mjs` in DevTools on each build. It times DOM updates and board animation/paint opportunities and checks that an open dialog pauses play. Keep the page visible. Use a fresh origin or profile for each run.

Use older supported devices as well as a reference desktop, and repeat at 60 Hz and 120 Hz where available. Record browser, build, hardware and refresh rate. Start with p95 human-commit-to-bot-commit targets of **350 ms Easy, 700 ms Normal, 1,300 ms Hard**; trace search slice durations separately if the budget is missed. These targets are proposed, and the opening probes are smoke checks rather than whole-game performance measurements.

## Blinded player study

Recruit 24–36 newer, casual and experienced players for a directional study. Use native and web builds and record device class. Explain what you will record and get consent. Keep an anonymous participant ID and avoid recording moves unless the participant agrees.

1. Give each participant three short games or three comparable starting positions, one per level. Rotate through all six level orders and balance the human color within each cohort. Have a facilitator set up the games and conceal the options strip and level names during this part. Use the same assistance rules in all three games and note any Hint or Undo use. Let players stop early.
2. After each game, ask: “How challenging was that?” and “How fair did it feel?” (1–5); “Did you have a meaningful chance to win material or recover?”; and “Would you play another game at this level?” Ask which moment shaped their answer. Record result or early exit, level code, color and assistance.
3. Reveal the actual controls. Ask players to change difficulty midgame unaided and predict what happens to their position. Record whether they found the control and whether their prediction was correct.
4. Compare each skill cohort separately. Proposed directional gates: at least 70% of newer players report meaningful chances against Easy; at least 70% order each adjacent level pair by challenge as intended; and at least 90% find the selector and understand that it preserves the position. Review fairness, rematch interest and early exits before changing the labels or default.
