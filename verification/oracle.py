"""Generate deterministic reference lines with the optional chess 1.11.2 package."""

import random
import chess


def encode(move):
    # python-chess numbers from a1. Rook numbers from a8.
    return f"{move.from_square ^ 56}:{move.to_square ^ 56}:{move.promotion or 0}"


rng = random.Random(20261229)
for game in range(50):
    board = chess.Board()
    print("start")
    for _ in range(200):
        if board.is_game_over():
            break
        moves = list(board.legal_moves)
        move = rng.choice(moves)
        if game % 2:
            special = (
                m
                for m in moves
                if board.is_castling(m) or board.is_en_passant(m) or m.promotion
            )
            move = next(special, move)
        dots = "." if board.turn else "..."
        print(
            f"{board.fullmove_number}{dots}",
            board.san(move),
            *encode(move).split(":"),
            ",".join(sorted(map(encode, moves))),
        )
        board.push(move)
