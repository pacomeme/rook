"""Find cooperative mates or exhaust small legal-move graphs with python-chess."""

from collections import deque

import chess


MAX_STATES = 20_000
FIXTURES = (
    ("bare-kings", "4k3/8/8/8/8/8/8/4K3 w - - 0 1", None, False),
    ("sealed-wall", "8/6k1/8/p2p2p1/P2P2P1/8/1K6/8 w - - 0 1", None, False),
    ("forced-capture", "7k/6Q1/8/8/8/8/8/K7 b - - 0 1", chess.WHITE, False),
    # Black can capture the queen or evade and allow mate. One dead branch
    # cannot justify declaring the entire position dead.
    ("optional-capture", "6Q1/7k/8/5K2/8/8/8/8 b - - 0 1", None, True),
    ("two-knights", "8/8/8/8/8/5NK1/8/3N3k w - - 0 1", None, True),
    ("white-can-mate", "8/8/8/8/8/6K1/8/3N2nk w - - 0 1", chess.WHITE, True),
    ("black-can-mate", "3n2NK/8/6k1/8/8/8/8/8 b - - 0 1", chess.BLACK, True),
)


def cooperative_mate(start, attacker):
    """Return a mate line, or None only if the entire layout graph is exhausted."""
    # EPD keys include turn, castling rights and legal en passant. Search bare
    # layout transitions: repetition and move-count adjudication live elsewhere.
    pending = deque([(start, ())])
    seen = {start.epd()}
    while pending:
        board, line = pending.popleft()
        moves = list(board.legal_moves)
        if (
            not moves
            and board.is_check()
            and (attacker is None or board.turn != attacker)
        ):
            return line, len(seen)
        for move in moves:
            child = board.copy(stack=False)
            child.push(move)
            key = child.epd()
            if key in seen:
                continue
            if len(seen) == MAX_STATES:
                raise ValueError(
                    f"inconclusive after {MAX_STATES} layouts: {start.fen()}"
                )
            seen.add(key)
            pending.append((child, (*line, move.uci())))
    return None, len(seen)


def main():
    for name, fen, attacker, has_mate in FIXTURES:
        board = chess.Board(fen)
        if not board.is_valid() or board.castling_rights or board.ep_square is not None:
            raise ValueError(
                f"invalid fixture or unsupported initial rights: {name}: {fen}"
            )
        line, states = cooperative_mate(board, attacker)
        if (line is not None) != has_mate:
            raise ValueError(
                f"{name}: expected mate reachable={has_mate}, got {line!r}"
            )
        placement = "".join(
            piece.symbol() if (piece := board.piece_at(square ^ 56)) else "."
            for square in chess.SQUARES
        )
        target = "any" if attacker is None else "w" if attacker == chess.WHITE else "b"
        evidence = (
            "mate:" + (",".join(line) or "initial")
            if line is not None
            else f"exhausted:{states}"
        )
        print(name, placement, "w" if board.turn else "b", target, evidence)


if __name__ == "__main__":
    main()
