[![Rook — Chess without the cloud](site/rook.png)](https://pacomeme.github.io/rook/)

# Rook

Rook is a native chess app for macOS, Windows and Linux, written in [Blood](https://blood-lang.org/). Play against the computer or take turns with a friend on one device. Games are untimed and the engine runs offline.

**[Play in your browser](https://pacomeme.github.io/rook/#play)** · [Download `Rook.html` for offline play](https://github.com/pacomeme/rook/releases/latest/download/Rook.html) · No account needed.

## Rook for desktop

[Build Rook from source](packaging/README.md) or check [GitHub Releases](https://github.com/pacomeme/rook/releases) for published downloads and signing information.

| Platform | Build output |
| --- | --- |
| **macOS 15+**, Apple silicon | Disk image (`.dmg`) |
| **Windows 10 or 11**, x64 | Installer (`.exe`) and portable ZIP |
| **Debian or Ubuntu**, x64 | AppImage and Debian package (`.deb`) |

## What’s inside

- **Play Rook.** Move a white piece to start. Choose **Rook · Adaptive** or press **P** to change difficulty or pick White, Random or Black.
- **Share the board.** Choose **Two players** to play a friend. Click, drag or use the arrow keys and Return.
- **Get a hint.** Choose **Hint** to see a suggested move, the squares it affects and the idea behind it. Follow the arrow or play any other legal move.
- **Review and practice.** Select the last move to see the timeline. Jump to a marked moment, try a variation or play Rook from there. **Return to game** brings back the original game.
- **Retry a move.** When Rook finds a turning point after a game, choose **Retry** to play from the position before the mistake. Try another move or reveal the idea. Return to see the original result.
- **Learn.** Start with a puzzle, explore an opening, play an endgame or follow a master game. Revisit positions saved from your own games when they come up for practice.
- **Continue a game.** Rook resumes an unfinished game on launch when local storage is available. Open **Games** to revisit saved games; export PGN to keep a portable copy.

See [play and review](RULES.md) for shortcuts, storage details and import limits.

## Build the browser game

On Apple silicon with macOS 15+, Xcode Command Line Tools 16.3+ and [Nix with flakes enabled](https://nix.dev/concepts/flakes.html), run:

```sh
git clone https://github.com/pacomeme/rook.git
cd rook
nix develop
blood pkg fetch
make web-check web-serve
```

Open <http://127.0.0.1:8080/> and move the pawn from e2 to e4. Rook plays Black. Stop the server with Ctrl+C.

`make web-check` compares legal moves with [python-chess across 50 games](RULES.md#build-and-verify). It also builds `build/Rook.html`, a standalone game you can open offline. To run the native Mac app, use `make run`.

## Find a component

| To change… | Start here | Check it with |
| --- | --- | --- |
| Chess rules, notation, or opponent search | [`chess/`](chess/) | `make test differential` |
| Opponent choice, commands, gestures, or portable saves | [`play/`](play/) | `make test web-check` |
| Desktop window, board, settings, or autosave | [`native/`](native/) | `make app verify` |
| Piece artwork | [`art/`](art/) | `make capture web-check` |
| Browser interface or Wasm integration | [`site/`](site/) for the UI; [`web/`](web/) for the bridge and build | `make web-check` |
| Independent chess oracles or native capture scenarios | [`verification/`](verification/) | `make differential capture` |
| Tooling, packaging, or release | [`flake.nix`](flake.nix), [`ci/`](ci/), [`packaging/`](packaging/), [`release/`](release/) | `make ci-static ci-web package-check` |

The Blood components share one package and keep tests beside the code they cover.
On x64 Linux with a Haswell, Zen, or newer CPU, run
`nix develop .#web --command make web-check` for the browser build.
With a running Docker daemon, `nix run .#linux` builds and launches both
Ubuntu packages. See the [desktop build guide](packaging/README.md) for
requirements and the native Windows build.

## Docs

[Rules and verification](RULES.md) · [Desktop builds](packaging/README.md) · [CI and GitHub Pages](ci/README.md) · [Release checklist](release/README.md)

Pull requests are limited to repository collaborators. Anyone can [report a bug](https://github.com/pacomeme/rook/issues).

## License

[MIT](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.txt) for bundled components.
