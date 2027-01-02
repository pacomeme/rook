"""python-chess moves in the colon-delimited verification protocol."""

import chess


def flip_square(square):
    # python-chess uses a1 = 0; Rook uses a8 = 0. The operation is its own inverse.
    return square ^ 56


def encode(move):
    # This protocol uses python-chess piece types, not R2's promotion codes.
    return f"{flip_square(move.from_square)}:{flip_square(move.to_square)}:{move.promotion or 0}"


def decode(text):
    origin, target, promotion = map(int, text.split(":"))
    if not (0 <= origin < 64 and 0 <= target < 64):
        raise ValueError("move square outside 0..63")
    if promotion not in (0, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
        raise ValueError("invalid promotion piece type")
    return chess.Move(flip_square(origin), flip_square(target), promotion or None)
