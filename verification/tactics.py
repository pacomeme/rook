"""Tactical calibration against pinned CC0 puzzles.

Run: direnv exec . python3 verification/tactics.py [visit-budget]
Use --wall-clock to exercise production deadlines without UI scheduling.
Requires python-chess, as do the other optional verification oracles.
The split is deterministic, not a statistical random sample. Non-mate-in-one
misses mean "not the recorded move", not necessarily objectively wrong. FEN
cannot reconstruct repetition history: only the post-setup position is seeded.
"""

import argparse
import collections
import json
from pathlib import Path
import subprocess

import chess

if __package__:
    from .move_codec import encode as code
else:
    from move_codec import encode as code


HERE = Path(__file__).resolve().parent
SEED = 7


def fixture(record):
    board = chess.Board(record["FEN"])
    if not board.is_valid():
        raise ValueError(f"{record['PuzzleId']}: invalid starting FEN")
    moves = [chess.Move.from_uci(m) for m in record["Moves"].split()]
    if len(moves) < 2:
        raise ValueError(f"{record['PuzzleId']}: missing setup or answer")
    # Lichess stores the position BEFORE the opponent's setup move.
    for move in moves:
        if move not in board.legal_moves:
            raise ValueError(f"{record['PuzzleId']}: illegal line move {move}")
        board.push(move)
    board = chess.Board(record["FEN"])
    board.push(moves[0])
    answer = moves[1]
    acceptable = {code(answer)}
    if "mateIn1" in record["Themes"]:
        acceptable = set()
        for candidate in board.legal_moves:
            board.push(candidate)
            if board.is_checkmate():
                acceptable.add(code(candidate))
            board.pop()
        if code(answer) not in acceptable:
            raise ValueError(f"{record['PuzzleId']}: answer is not mate")
    return board, acceptable


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("visits", nargs="?", type=int)
    parser.add_argument("--wall-clock", action="store_true")
    args = parser.parse_args()
    if args.visits is not None and (args.visits <= 0 or args.wall_clock):
        parser.error("provide a positive visit budget or --wall-clock")
    budget = 0 if args.wall_clock else (args.visits or 60_000)
    data = json.loads((HERE / "tactics-fixtures.json").read_text())
    records = data["records"]
    if len(records) != 42 or len({r["PuzzleId"] for r in records}) != 42:
        raise ValueError("expected exactly 42 unique fixtures")
    fixtures = {
        record["PuzzleId"]: (index, record) for index, record in enumerate(records)
    }
    parsed = {ident: fixture(record) for ident, (_, record) in fixtures.items()}
    lines = [
        f"{ident}\t{board.fen(en_passant='fen')}\t{board.ply()}\t{budget}\t{SEED}"
        for ident, (board, _) in parsed.items()
    ]
    result = subprocess.run(
        ["blood", "run", "rook.tactics.main", "--release"],
        input="\n".join(lines) + "\n",
        text=True,
        stdout=subprocess.PIPE,
        check=True,
        cwd=HERE.parent,
    )
    totals = collections.defaultdict(lambda: [0, 0])
    seen = set()
    print(
        f"seed={SEED} {f'max_visits={budget}' if budget else 'production deadlines'}; exact recorded answer except all mates in one"
    )
    print("id set side themes level result move visits completed_depth elapsed_ms")
    for line in result.stdout.splitlines():
        ident, level, move, visits, depth, elapsed = line.split()
        key = ident, level
        if (
            key in seen
            or ident not in parsed
            or level not in ("easy", "normal", "hard")
        ):
            raise ValueError(f"unexpected output: {line}")
        seen.add(key)
        idx, record = fixtures[ident]
        board, acceptable = parsed[ident]
        if move == "-" or move not in {code(m) for m in board.legal_moves}:
            raise ValueError(f"{ident} {level}: illegal search result {move}")
        ok = move in acceptable
        group = "calibration" if idx < 12 else "held-out"
        side = "white" if board.turn else "black"
        themes = ",".join(record["Themes"])
        print(
            ident,
            group,
            side,
            themes,
            level,
            "hit" if ok else "miss",
            move,
            visits,
            depth,
            f"{int(elapsed) / 1_000_000:.2f}" if args.wall_clock else "-",
        )
        for category in (group, side, *record["Themes"]):
            totals[level, category][0] += ok
            totals[level, category][1] += 1
    if len(seen) != 3 * len(records):
        raise ValueError(f"incomplete output: {len(seen)} results")
    print("\nsummary (hits/total):")
    for (level, category), (hits, count) in sorted(totals.items()):
        print(f"{level:6} {category:20} {hits}/{count}")


if __name__ == "__main__":
    main()
