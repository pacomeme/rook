[![Rook — Chess without the cloud](site/rook.png)](https://pacomeme.github.io/rook/)

# Rook

Play chess against the computer or take turns with a friend on the same device. Games are untimed and work offline.

[Play in your browser](https://pacomeme.github.io/rook/).

## Download

Choose **Download Rook** on the [website](https://pacomeme.github.io/rook/) and open `Rook.html` in a browser. The whole game fits in one file, under 200 KB. You can play offline on macOS, Windows or Linux.

## What’s inside

- **Computer opponent.** Press **P** to choose Easy, Normal or Hard. Change difficulty without restarting the game.
- **Two players.** Take turns on the same device. Click, drag or use the arrow keys and Return.
- **Move history.** In the browser, press **M** to review the moves, undo a turn or flip the board.
- **Verified engine.** We [check legal moves](RULES.md#build-and-verify) against an independent chess library across 50 test games.

## Build

Rook is written in [Blood](https://blood-lang.org/). On Apple silicon with macOS 15+, Xcode Command Line Tools 16.3+ and [Nix with flakes enabled](https://nix.dev/concepts/flakes.html), run:

```sh
git clone https://github.com/pacomeme/rook.git
cd rook
nix develop
blood pkg fetch
make web-check
```

Open `build/Rook.html` directly or run `make web-serve` to preview the site at <http://127.0.0.1:8080/>. `make run` opens the native Mac app.

## Docs

[Rules and verification](RULES.md) · [Desktop builds](packaging/README.md) · [CI and GitHub Pages](ci/README.md)

## License

[MIT](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.txt) for bundled components.
