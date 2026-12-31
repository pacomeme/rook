"""Paired Rook matches; run with the Python environment containing python-chess.

Build each revision with the same strength.blood adapter, for example:
    blood build rook.strength.main --release -o /path/to/engine
    python verification/strength.py --a /path/to/new --b /path/to/old \
        --nodes 10000 --pairs 8 --pgn matches.pgn

The adapter is a deliberately small one-shot protocol, not UCI. Each request
replays the entire game through Position.commit before calling Search.
"""

import argparse
import random
import statistics
import subprocess
import time
from pathlib import Path

import chess
import chess.pgn


OPENINGS = (
    "e2e4 e7e5 g1f3 b8c6",
    "d2d4 d7d5 c2c4 e7e6",
    "e2e4 c7c5 g1f3 d7d6",
    "d2d4 g8f6 c2c4 e7e6",
    "c2c4 e7e5 b1c3 g8f6",
    "g1f3 d7d5 d2d4 g8f6",
    "e2e4 e7e6 d2d4 d7d5",
    "e2e4 c7c6 d2d4 d7d5",
)


def encode(move):
    return f"{move.from_square ^ 56}:{move.to_square ^ 56}:{move.promotion or 0}"


def request(binary, level, seed, nodes, moves, timeout):
    data = " ".join((level, str(seed), str(nodes), *(encode(m) for m in moves)))
    started = time.monotonic()
    result = subprocess.run(
        [binary],
        input=data + "\n",
        text=True,
        capture_output=True,
        timeout=timeout,
        check=True,
    )
    elapsed = time.monotonic() - started
    response = result.stdout.strip()
    if response in ("white", "black", "draw"):
        return response, elapsed
    try:
        origin, target, promotion = map(int, response.split(":"))
        move = chess.Move(origin ^ 56, target ^ 56, promotion or None)
    except (ValueError, TypeError) as exc:
        raise ValueError(f"{binary}: invalid response {response!r}") from exc
    return move, elapsed


def paired_interval(completed, seed):
    # Both colors stay together. Repeated seeds from the same opening also
    # stay together, so cycling a short book cannot inflate the sample size.
    groups = list(completed.values())
    if len(groups) < 2 or len({statistics.mean(group) for group in groups}) < 2:
        return None
    rng = random.Random(seed)
    estimates = sorted(
        statistics.mean(
            score for group in rng.choices(groups, k=len(groups)) for score in group
        )
        for _ in range(2_000)
    )
    return estimates[50], estimates[1949]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--a", required=True, help="candidate adapter executable")
    parser.add_argument("--b", required=True, help="baseline adapter executable")
    parser.add_argument(
        "--level-a", choices=("easy", "normal", "hard"), default="normal"
    )
    parser.add_argument(
        "--level-b", choices=("easy", "normal", "hard"), default="normal"
    )
    parser.add_argument("--pairs", type=int, default=8)
    parser.add_argument(
        "--openings",
        type=Path,
        help="opening moves in UCI notation, one line per opening",
    )
    parser.add_argument("--seed", type=int, default=20261231)
    parser.add_argument(
        "--nodes",
        type=int,
        default=10000,
        help="visits per turn; 0 uses production time limits",
    )
    parser.add_argument(
        "--max-plies",
        type=int,
        default=300,
        help="unfinished games are excluded, never scored as draws",
    )
    parser.add_argument("--timeout", type=float, default=30)
    parser.add_argument("--pgn", required=True)
    args = parser.parse_args()
    if (
        args.pairs < 1
        or not 0 <= args.nodes < 2**64
        or not 0 < args.max_plies <= 4096
        or not 0 <= args.seed < 2**64
        or args.timeout <= 0
    ):
        parser.error("invalid pairs, nodes, max-plies, seed, or timeout")

    openings = OPENINGS
    if args.openings is not None:
        openings = tuple(
            " ".join(line.split())
            for line in args.openings.read_text().splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        )
    if not openings or any(len(line.split()) >= args.max_plies for line in openings):
        parser.error("provide at least one opening with fewer moves than --max-plies")

    rng = random.Random(args.seed)
    pair_scores = {}
    counts = {"win": 0, "draw": 0, "loss": 0, "unfinished": 0}
    elapsed = {"A": [], "B": []}
    with open(args.pgn, "w", encoding="utf-8") as log:
        for pair in range(args.pairs):
            opening = openings[pair % len(openings)]
            pair_seed = rng.getrandbits(64)
            scores = []
            for reverse in (False, True):
                board = chess.Board()
                game = chess.pgn.Game()
                game.headers.update(
                    {
                        "Event": "Rook paired calibration",
                        "Round": f"{pair + 1}.{1 + reverse}",
                        "White": "B" if reverse else "A",
                        "Black": "A" if reverse else "B",
                        "Seed": str(pair_seed),
                        "Nodes": str(args.nodes),
                        "LevelA": args.level_a,
                        "LevelB": args.level_b,
                    }
                )
                node = game
                for uci in opening.split():
                    move = board.parse_uci(uci)
                    board.push(move)
                    node = node.add_variation(move)
                result = None
                reason = "ply limit"
                while board.ply() < args.max_plies:
                    player = "B" if board.turn == reverse else "A"
                    binary = args.a if player == "A" else args.b
                    level = args.level_a if player == "A" else args.level_b
                    # Identical seed at each ply in both games; independent of process timing.
                    seed = (pair_seed + board.ply()) % 2**64
                    response, seconds = request(
                        binary, level, seed, args.nodes, board.move_stack, args.timeout
                    )
                    elapsed[player].append(seconds)
                    if isinstance(response, str):
                        result = {"white": "1-0", "black": "0-1", "draw": "1/2-1/2"}[
                            response
                        ]
                        reason = "Rook adjudication"
                        break
                    if response not in board.legal_moves:
                        raise ValueError(
                            f"{player} returned illegal {response} at {board.fen()}"
                        )
                    board.push(response)
                    node = node.add_variation(response)
                    outcome = board.outcome()
                    if outcome:
                        result = outcome.result()
                        reason = outcome.termination.name
                        break
                game.headers["Result"] = result or "*"
                game.headers["Termination"] = reason
                print(game, file=log, end="\n\n", flush=True)
                if result is None:
                    counts["unfinished"] += 1
                else:
                    score = (
                        0.5
                        if result == "1/2-1/2"
                        else float((result == "1-0") != reverse)
                    )
                    counts[{1.0: "win", 0.5: "draw", 0.0: "loss"}[score]] += 1
                    scores.append(score)
                print(
                    f"pair {pair + 1} {'reversed' if reverse else 'original'}: {result or '*'} ({reason})",
                    flush=True,
                )
            if len(scores) == 2:
                pair_scores.setdefault(opening, []).append(statistics.mean(scores))

    print(
        f"A W/D/L: {counts['win']}/{counts['draw']}/{counts['loss']}; unfinished: {counts['unfinished']}"
    )
    if pair_scores:
        scores = [score for group in pair_scores.values() for score in group]
        print(
            f"complete pairs: {len(scores)} ({len(pair_scores)} distinct openings), A score: {statistics.mean(scores):.3f}"
        )
        interval = paired_interval(pair_scores, args.seed)
        if interval is None or len(pair_scores) < 8:
            print("Too few distinct outcomes or openings for a useful interval.")
        else:
            print(
                f"Approximate 95% opening-bootstrap interval: [{interval[0]:.3f}, {interval[1]:.3f}]"
            )
        if counts["unfinished"]:
            print("Pairs with an unfinished game are excluded from the paired score.")
    for player, times in elapsed.items():
        if times:
            print(
                f"{player} turn wall time (includes startup and history replay): "
                f"mean {statistics.mean(times):.3f}s, max {max(times):.3f}s"
            )


if __name__ == "__main__":
    main()
