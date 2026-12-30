[![Rook — Chess without the cloud](site/rook.png)](https://pacomeme.github.io/rook/)

# Rook

Rook is a native chess app for macOS, Windows and Linux, written in [Blood](https://blood-lang.org/). Play against the computer or take turns with a friend on one device. Games are untimed and the engine runs offline.

**[Play in your browser](https://pacomeme.github.io/rook/#play)** · Free, no account or installation needed.

## Rook for desktop

[Build Rook from source](packaging/README.md) or check [GitHub Releases](https://github.com/pacomeme/rook/releases) for published downloads and signing information.

| Platform | Build output |
| --- | --- |
| **macOS 15+**, Apple silicon | Disk image (`.dmg`) |
| **Windows 10 or 11**, x64 | Installer (`.exe`) and portable ZIP |
| **Debian or Ubuntu**, x64 | AppImage and Debian package (`.deb`) |

## What’s inside

- **Play Rook.** Move a white piece. Press **P** to choose Easy, Normal or Hard, even midgame.
- **Share the board.** Choose **Two players** to play a friend. Click, drag or use the arrow keys and Return.
- **Try an opening.** In the browser, pick `1. e4`, `1. d4` or `1. Nf3` and watch Rook reply. Press **M** to review moves, undo a turn or flip the board.
- **Local play.** Your moves stay on your device. Closing the app or reloading the page starts a fresh game.

## Build the browser game

On Apple silicon with macOS 15+, Xcode Command Line Tools 16.3+ and [Nix with flakes enabled](https://nix.dev/concepts/flakes.html), run:

```sh
git clone https://github.com/pacomeme/rook.git
cd rook
nix develop
blood pkg fetch
make web-check
make web-serve
```

Open <http://127.0.0.1:8080/> and move the pawn from e2 to e4. Rook plays Black. Stop the server with Ctrl+C.

`make web-check` compares legal moves with [python-chess across 50 games](RULES.md#build-and-verify). It also builds `build/Rook.html`, a standalone game you can open offline. To run the native Mac app, use `make run`.

## Docs

[Rules and verification](RULES.md) · [Desktop builds](packaging/README.md) · [CI and GitHub Pages](ci/README.md) · [Release checklist](release/README.md)

Pull requests are limited to repository collaborators. Anyone can [report a bug](https://github.com/pacomeme/rook/issues).

## License

[MIT](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.txt) for bundled components.
