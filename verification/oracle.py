"""Generate the game corpus and named draw scenarios with pinned chess 1.11.2."""

import random

import chess


def encode(move):
    # python-chess numbers from a1. Rook numbers from a8.
    return f"{move.from_square ^ 56}:{move.to_square ^ 56}:{move.promotion or 0}"


def result_name(outcome):
    if outcome is None:
        return "playing"
    result = outcome.termination.name.lower()
    if outcome.winner is not None:
        result += ":white" if outcome.winner == chess.WHITE else ":black"
    return result


def emit_ply(board, move, legal):
    dots = "." if board.turn else "..."
    move_number = f"{board.fullmove_number}{dots}"
    san = board.san(move)
    board.push(move)
    outcome = board.outcome()
    print(
        move_number,
        san,
        *encode(move).split(":"),
        ",".join(sorted(map(encode, legal))),
        # Rook stores the target of every double push, even if no capture is legal.
        *board.fen(en_passant="fen").split()[:5],
        result_name(outcome),
    )
    return outcome


def games():
    rng = random.Random(20261229)
    for game in range(50):
        board = chess.Board()
        print("start")
        for _ in range(200):
            moves = list(board.legal_moves)
            move = rng.choice(moves)
            if game % 2:
                special = (
                    m
                    for m in moves
                    if board.is_castling(m) or board.is_en_passant(m) or m.promotion
                )
                move = next(special, move)
            if emit_ply(board, move, moves):
                break


def emit_claim(board, result, mode):
    # The claim-draw outcome includes both immediate and intended claims. Check
    # the current position separately, and enumerate witnesses without playing one.
    assert result_name(board.outcome()) == "playing", board.fen()
    assert result_name(board.outcome(claim_draw=True)) == result, board.fen()
    eligible = {
        "threefold_repetition": lambda b: b.is_repetition(3),
        "fifty_moves": chess.Board.is_fifty_moves,
    }[result]
    if result == "fifty_moves":
        assert not board.can_claim_threefold_repetition(), board.fen()
    assert eligible(board) == (mode == "current"), (mode, board.fen())
    if mode == "current":
        print("claim", result, "current")
        return

    witnesses = []
    for move in board.legal_moves:
        after = board.copy()
        after.push(move)
        if eligible(after):
            # The claim menu uses SAN without a check or mate suffix.
            witnesses.append(f"{encode(move)}={board.san(move).rstrip('+#')}")
    assert witnesses, (mode, board.fen())
    print("claim", result, *witnesses)


def draw_case(name, moves, expected, *, quiet, claim=None):
    print()
    print(name)
    board = chess.Board()
    for uci in moves:
        assert board.outcome() is None, (name, uci, board.fen())
        emit_ply(board, board.parse_uci(uci), list(board.legal_moves))
    assert board.halfmove_clock == quiet, (name, board.fen())
    if claim:
        emit_claim(board, expected, claim)
    else:
        assert result_name(board.outcome()) == expected, (name, board.fen())


def draws():
    repeat = "g1f3 g8f6 f3g1 f6g8".split()
    draw_case(
        "intended-threefold",
        (repeat * 2)[:-1],
        "threefold_repetition",
        quiet=7,
        claim="intended",
    )
    draw_case("automatic-fivefold", repeat * 4, "fivefold_repetition", quiet=16)

    # Leave Qh5# available for White. The knight loops first return to their
    # joint position after 120 plies, keeping repetition out of the fifty claims.
    prefix = "b1c3 f7f6 e2e4 g7g5 a2a3".split()
    black = "b8 a6 c5 e6 g7 f5 d6 f7 e5 c6".split()
    white = "c3 a2 b4 d3 f4 e2 d4 b3 a5 c4 e3 d5".split()
    quiet = [
        path[i % len(path)] + path[(i + 1) % len(path)]
        for i in range(75)
        for path in (black, white)
    ]
    draw_case(
        "intended-fifty-at-99",
        prefix + quiet[:99],
        "fifty_moves",
        quiet=99,
        claim="intended",
    )
    draw_case(
        "current-fifty-at-100",
        prefix + quiet[:100],
        "fifty_moves",
        quiet=100,
        claim="current",
    )
    draw_case(
        "automatic-seventyfive-at-150", prefix + quiet, "seventyfive_moves", quiet=150
    )
    draw_case(
        "mate-precedes-seventyfive",
        prefix + quiet[:149] + ["d1h5"],
        "checkmate:white",
        quiet=150,
    )


if __name__ == "__main__":
    games()
    draws()
