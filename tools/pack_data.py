#!/usr/bin/env python3
"""Build-time CC0 data packer and inspector for Rook's RKP1 and RKO1 packs."""

from __future__ import annotations

import argparse
import bz2
import csv
import gzip
import json
import os
import re
import struct
import sys
from dataclasses import dataclass
from typing import Iterable, List, Optional, Sequence, Tuple

MASK64 = 0xFFFFFFFFFFFFFFFF

RKP1_MAGIC = b"RKP1"
RKP1_VERSION = 1
RKP1_HEADER_SIZE = 16
RKP1_ENTRY_SIZE = 48

RKO1_MAGIC = b"RKO1"
RKO1_VERSION = 1
RKO1_HEADER_SIZE = 16
RKO1_ENTRY_SIZE = 32

# Side and piece constants matching chess/bitboard.blood and RKP1 nibble spec.
WHITE = 0
BLACK = 1

PAWN = 0
KNIGHT = 1
BISHOP = 2
ROOK = 3
QUEEN = 4
KING = 5

PIECE_CHAR_TO_CODE = {
    "P": 1, "N": 2, "B": 3, "R": 4, "Q": 5, "K": 6,
    "p": 9, "n": 10, "b": 11, "r": 12, "q": 13, "k": 14,
}
CODE_TO_PIECE_CHAR = {v: k for k, v in PIECE_CHAR_TO_CODE.items()}
PROMO_TO_IDX = {"q": 1, "r": 2, "b": 3, "n": 4}
IDX_TO_PROMO = {1: "q", 2: "r", 3: "b", 4: "n"}
PROMO_TO_KIND = {"q": QUEEN, "r": ROOK, "b": BISHOP, "n": KNIGHT}
KIND_TO_SAN = {PAWN: "", KNIGHT: "N", BISHOP: "B", ROOK: "R", QUEEN: "Q", KING: "K"}
SAN_TO_KIND = {"N": KNIGHT, "B": BISHOP, "R": ROOK, "Q": QUEEN, "K": KING}

# Theme bitmask constants matching chess/puzzles.blood (bits 0..12) + extended Lichess themes.
THEME_BITS = {
    "mateIn1": 1 << 0,
    "mateIn2": 1 << 1,
    "backRankMate": 1 << 2,
    "fork": 1 << 3,
    "pin": 1 << 4,
    "skewer": 1 << 5,
    "smotheredMate": 1 << 6,
    "discoveredAttack": 1 << 7,
    "deflection": 1 << 8,
    "hangingPiece": 1 << 9,
    "promotion": 1 << 10,
    "endgame": 1 << 11,
    "defensiveMove": 1 << 12,
    # Extended Lichess CC0 themes
    "mateIn3": 1 << 13,
    "mateIn4": 1 << 14,
    "mateIn5": 1 << 14,
    "sacrifice": 1 << 15,
    "attraction": 1 << 16,
    "clearance": 1 << 17,
    "interference": 1 << 18,
    "xRayAttack": 1 << 19,
    "zugzwang": 1 << 20,
    "trappedPiece": 1 << 21,
    "doubleCheck": 1 << 22,
    "quietMove": 1 << 23,
    "exposedKing": 1 << 24,
    "castling": 1 << 25,
    "enPassant": 1 << 26,
    "underPromotion": 1 << 27,
    "pawnEndgame": 1 << 28,
    "rookEndgame": 1 << 29,
    "bishopEndgame": 1 << 30,
    "knightEndgame": 1 << 31,
    "queenEndgame": 1 << 32,
    "crushing": 1 << 33,
    "advantage": 1 << 34,
    "equality": 1 << 35,
    "opening": 1 << 36,
    "middlegame": 1 << 37,
    "intermezzo": 1 << 38,
    "arabianMate": 1 << 39,
    "anastasiaMate": 1 << 40,
    "bodenMate": 1 << 41,
    "hookMate": 1 << 42,
    "dovetailMate": 1 << 43,
    "kingsideAttack": 1 << 44,
    "queensideAttack": 1 << 45,
    "discoveredCheck": 1 << 46,
    "perpetualCheck": 1 << 47,
    "stalemate": 1 << 48,
    "capturingDefender": 1 << 49,
    "advancedPawn": 1 << 50,
    "mate": 1 << 51,
}

THEME_NAMES = {}
for _name, _bit in THEME_BITS.items():
    if _bit not in THEME_NAMES:
        THEME_NAMES[_bit] = _name


def splitmix64(x: int) -> int:
    z = (x + 0x9E3779B97F4A7C15) & MASK64
    a = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK64
    b = ((a ^ (a >> 27)) * 0x94D049BB133111EB) & MASK64
    return (b ^ (b >> 31)) & MASK64


def zobrist_piece(side_idx: int, kind_idx: int, sq: int) -> int:
    return splitmix64((side_idx * 6 + kind_idx) * 64 + sq + 1)


def zobrist_castle(wing: int, rook_file: int) -> int:
    return splitmix64(1024 + wing * 8 + rook_file)


def zobrist_ep(file_idx: int) -> int:
    return splitmix64(1100 + file_idx)


def zobrist_side() -> int:
    return splitmix64(1200)


def sq_from_str(s: str) -> int:
    if len(s) != 2 or not ("a" <= s[0] <= "h") or not ("1" <= s[1] <= "8"):
        raise ValueError(f"Invalid square: {s!r}")
    file_idx = ord(s[0]) - ord("a")
    rank_idx = 8 - (ord(s[1]) - ord("0"))
    return rank_idx * 8 + file_idx


def str_from_sq(sq: int) -> str:
    return f"{chr(ord('a') + (sq % 8))}{8 - (sq // 8)}"


def pack_move(origin: int, target: int, promo: Optional[str] = None) -> int:
    p_idx = PROMO_TO_IDX[promo.lower()] if promo else 0
    return (origin & 63) | ((target & 63) << 6) | ((p_idx & 7) << 12)


def unpack_move(bits: int) -> Optional[Tuple[int, int, Optional[str]]]:
    if bits == 0:
        return None
    origin = bits & 63
    target = (bits >> 6) & 63
    if origin == target:
        return None
    p_idx = (bits >> 12) & 7
    if p_idx > 4:
        return None
    return origin, target, IDX_TO_PROMO.get(p_idx)


def encode_themes(themes_str: str) -> int:
    mask = 0
    for tok in themes_str.replace(",", " ").split():
        mask |= THEME_BITS.get(tok, 0)
    return mask


@dataclass(frozen=True)
class Move:
    origin: int
    target: int
    promo: Optional[str] = None

    def uci(self) -> str:
        return f"{str_from_sq(self.origin)}{str_from_sq(self.target)}{self.promo or ''}"

    def packed(self) -> int:
        return pack_move(self.origin, self.target, self.promo)


class Board:
    """Exact Rook-compatible chess board for FEN, UCI/SAN replay, legality, and Zobrist."""

    __slots__ = ("cells", "turn", "rights", "castle_rooks", "ep", "halfmove", "fullmove")

    def __init__(
        self,
        cells: List[int],
        turn: int,
        rights: List[bool],
        castle_rooks: List[int],
        ep: Optional[int],
        halfmove: int = 0,
        fullmove: int = 1,
    ) -> None:
        self.cells = cells
        self.turn = turn
        self.rights = rights
        self.castle_rooks = castle_rooks
        self.ep = ep
        self.halfmove = halfmove
        self.fullmove = fullmove

    @classmethod
    def opening(cls) -> "Board":
        return cls.from_fen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")

    @classmethod
    def from_fen(cls, fen: str) -> "Board":
        fields = fen.strip().split()
        if len(fields) != 6:
            raise ValueError(f"Expected 6 FEN fields: {fen!r}")
        ranks = fields[0].split("/")
        if len(ranks) != 8:
            raise ValueError(f"Expected 8 FEN ranks: {fen!r}")
        cells = [0] * 64
        kings = [0, 0]
        pawns = [0, 0]
        counts = [0, 0]
        king_sqs = [-1, -1]
        for r, rank_str in enumerate(ranks):
            f = 0
            prev_digit = False
            for ch in rank_str:
                if "1" <= ch <= "8":
                    if prev_digit:
                        raise ValueError(f"Adjacent digits in FEN rank: {fen!r}")
                    prev_digit = True
                    f += int(ch)
                else:
                    prev_digit = False
                    code = PIECE_CHAR_TO_CODE.get(ch)
                    if code is None or f >= 8:
                        raise ValueError(f"Invalid FEN piece/file: {fen!r}")
                    side = 0 if code < 8 else 1
                    kind = (code & 7) - 1
                    counts[side] += 1
                    if kind == KING:
                        kings[side] += 1
                        king_sqs[side] = r * 8 + f
                    elif kind == PAWN:
                        if r == 0 or r == 7:
                            raise ValueError(f"Pawn on back rank in FEN: {fen!r}")
                        pawns[side] += 1
                    cells[r * 8 + f] = code
                    f += 1
            if f != 8:
                raise ValueError(f"FEN rank width != 8: {fen!r}")
        if kings != [1, 1] or counts[0] > 16 or counts[1] > 16 or pawns[0] > 8 or pawns[1] > 8:
            raise ValueError(f"Invalid piece counts in FEN: {fen!r}")

        if fields[1] == "w":
            turn = WHITE
        elif fields[1] == "b":
            turn = BLACK
        else:
            raise ValueError(f"Invalid turn in FEN: {fen!r}")

        rights = [False, False, False, False]
        castle_rooks = [0, 7, 0, 7]
        if fields[2] != "-":
            for ch in fields[2]:
                if ch == "K":
                    idx, ksq, rsq, rf, side = 3, 60, 63, 7, WHITE
                elif ch == "Q":
                    idx, ksq, rsq, rf, side = 2, 60, 56, 0, WHITE
                elif ch == "k":
                    idx, ksq, rsq, rf, side = 1, 4, 7, 7, BLACK
                elif ch == "q":
                    idx, ksq, rsq, rf, side = 0, 4, 0, 0, BLACK
                else:
                    raise ValueError(f"Unsupported castling flag {ch!r} in FEN: {fen!r}")
                expected_k = (side << 3) | (KING + 1)
                expected_r = (side << 3) | (ROOK + 1)
                if rights[idx] or cells[ksq] != expected_k or cells[rsq] != expected_r:
                    raise ValueError(f"Inconsistent castling right {ch!r} in FEN: {fen!r}")
                rights[idx] = True
                castle_rooks[idx] = rf

        ep: Optional[int] = None
        if fields[3] != "-":
            ep = sq_from_str(fields[3])
            expected_rank = 2 if turn == WHITE else 5
            if ep // 8 != expected_rank:
                raise ValueError(f"Invalid EP rank in FEN: {fen!r}")
            pawn_sq = ep + 8 if turn == WHITE else ep - 8
            origin_sq = ep - 8 if turn == WHITE else ep + 8
            enemy_pawn = ((turn ^ 1) << 3) | (PAWN + 1)
            if cells[ep] != 0 or cells[origin_sq] != 0 or cells[pawn_sq] != enemy_pawn:
                raise ValueError(f"Inconsistent EP square in FEN: {fen!r}")

        halfmove = int(fields[4])
        fullmove = int(fields[5])
        if halfmove < 0 or fullmove <= 0:
            raise ValueError(f"Invalid move counters in FEN: {fen!r}")
        b = cls(cells, turn, rights, castle_rooks, ep, halfmove, fullmove)
        if b.is_checked(turn ^ 1):
            raise ValueError(f"Non-moving king is in check in FEN: {fen!r}")
        return b

    def clone(self) -> "Board":
        return Board(
            self.cells[:],
            self.turn,
            self.rights[:],
            self.castle_rooks[:],
            self.ep,
            self.halfmove,
            self.fullmove,
        )

    def king_sq(self, side: int) -> int:
        target = (side << 3) | (KING + 1)
        for sq, code in enumerate(self.cells):
            if code == target:
                return sq
        return -1

    def is_attacked(self, sq: int, by_side: int) -> bool:
        r0, f0 = divmod(sq, 8)
        # Pawns
        pawn_code = (by_side << 3) | (PAWN + 1)
        pr = r0 + 1 if by_side == WHITE else r0 - 1
        if 0 <= pr < 8:
            for df in (-1, 1):
                pf = f0 + df
                if 0 <= pf < 8 and self.cells[pr * 8 + pf] == pawn_code:
                    return True
        # Knights
        knight_code = (by_side << 3) | (KNIGHT + 1)
        for dr, df in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
            nr, nf = r0 + dr, f0 + df
            if 0 <= nr < 8 and 0 <= nf < 8 and self.cells[nr * 8 + nf] == knight_code:
                return True
        # Kings
        king_code = (by_side << 3) | (KING + 1)
        for dr in (-1, 0, 1):
            for df in (-1, 0, 1):
                if dr == 0 and df == 0:
                    continue
                kr, kf = r0 + dr, f0 + df
                if 0 <= kr < 8 and 0 <= kf < 8 and self.cells[kr * 8 + kf] == king_code:
                    return True
        # Diagonal sliders
        bishop_code = (by_side << 3) | (BISHOP + 1)
        queen_code = (by_side << 3) | (QUEEN + 1)
        for dr, df in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
            nr, nf = r0 + dr, f0 + df
            while 0 <= nr < 8 and 0 <= nf < 8:
                c = self.cells[nr * 8 + nf]
                if c != 0:
                    if c == bishop_code or c == queen_code:
                        return True
                    break
                nr += dr
                nf += df
        # Orthogonal sliders
        rook_code = (by_side << 3) | (ROOK + 1)
        for dr, df in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nr, nf = r0 + dr, f0 + df
            while 0 <= nr < 8 and 0 <= nf < 8:
                c = self.cells[nr * 8 + nf]
                if c != 0:
                    if c == rook_code or c == queen_code:
                        return True
                    break
                nr += dr
                nf += df
        return False

    def is_checked(self, side: int) -> bool:
        ksq = self.king_sq(side)
        if ksq < 0:
            return True
        return self.is_attacked(ksq, side ^ 1)

    def _apply_unchecked(self, m: Move) -> "Board":
        nxt = self.clone()
        a, t = m.origin, m.target
        us = self.turn
        them = us ^ 1
        code = self.cells[a]
        kind = (code & 7) - 1
        tc = self.cells[t]
        is_castle = kind == KING and (abs(a - t) == 2 or (tc != 0 and (tc >> 3) == us and ((tc & 7) - 1) == ROOK))
        is_ep = kind == PAWN and self.ep is not None and t == self.ep and (a % 8) != (t % 8)

        nxt.ep = None
        nxt.cells[a] = 0
        if is_castle:
            queenside = t < a
            base = 56 if us == WHITE else 0
            q_wing = 2 if us == WHITE else 0
            wing = q_wing if queenside else q_wing + 1
            rook_from = t if (tc != 0 and (tc >> 3) == us and ((tc & 7) - 1) == ROOK) else base + self.castle_rooks[wing]
            king_dest = base + (2 if queenside else 6)
            rook_dest = base + (3 if queenside else 5)
            nxt.cells[rook_from] = 0
            nxt.cells[king_dest] = code
            nxt.cells[rook_dest] = (us << 3) | (ROOK + 1)
        else:
            if is_ep:
                cap_sq = t + 8 if us == WHITE else t - 8
                nxt.cells[cap_sq] = 0
            new_kind = PROMO_TO_KIND[m.promo] if m.promo else kind
            nxt.cells[t] = (us << 3) | (new_kind + 1)
            if kind == PAWN and abs(a - t) == 16:
                nxt.ep = (a + t) // 2

        for w in range(4):
            w_base = 56 if w >= 2 else 0
            rsq = w_base + nxt.castle_rooks[w]
            if a == rsq or t == rsq:
                nxt.rights[w] = False
        if kind == KING:
            q_wing = 2 if us == WHITE else 0
            nxt.rights[q_wing] = False
            nxt.rights[q_wing + 1] = False

        nxt.halfmove = 0 if (kind == PAWN or tc != 0 or is_ep) else self.halfmove + 1
        if us == BLACK:
            nxt.fullmove += 1
        nxt.turn = them
        return nxt

    def pseudo_moves(self) -> List[Move]:
        us = self.turn
        them = us ^ 1
        moves: List[Move] = []
        forward = -1 if us == WHITE else 1
        home_rank = 6 if us == WHITE else 1
        promo_rank = 0 if us == WHITE else 7

        for a, code in enumerate(self.cells):
            if code == 0 or (code >> 3) != us:
                continue
            kind = (code & 7) - 1
            r0, f0 = divmod(a, 8)
            if kind == PAWN:
                r1 = r0 + forward
                if 0 <= r1 < 8:
                    sq1 = r1 * 8 + f0
                    if self.cells[sq1] == 0:
                        if r1 == promo_rank:
                            for p in ("q", "r", "b", "n"):
                                moves.append(Move(a, sq1, p))
                        else:
                            moves.append(Move(a, sq1))
                            if r0 == home_rank:
                                sq2 = (r0 + 2 * forward) * 8 + f0
                                if self.cells[sq2] == 0:
                                    moves.append(Move(a, sq2))
                    for df in (-1, 1):
                        f1 = f0 + df
                        if 0 <= f1 < 8:
                            sqc = r1 * 8 + f1
                            tc = self.cells[sqc]
                            if tc != 0 and (tc >> 3) == them:
                                if r1 == promo_rank:
                                    for p in ("q", "r", "b", "n"):
                                        moves.append(Move(a, sqc, p))
                                else:
                                    moves.append(Move(a, sqc))
                            elif self.ep is not None and sqc == self.ep:
                                cap_sq = sqc + 8 if us == WHITE else sqc - 8
                                if self.cells[cap_sq] == ((them << 3) | (PAWN + 1)):
                                    moves.append(Move(a, sqc))
            elif kind == KNIGHT:
                for dr, df in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
                    nr, nf = r0 + dr, f0 + df
                    if 0 <= nr < 8 and 0 <= nf < 8:
                        t = nr * 8 + nf
                        tc = self.cells[t]
                        if tc == 0 or (tc >> 3) == them:
                            moves.append(Move(a, t))
            elif kind == KING:
                for dr in (-1, 0, 1):
                    for df in (-1, 0, 1):
                        if dr == 0 and df == 0:
                            continue
                        nr, nf = r0 + dr, f0 + df
                        if 0 <= nr < 8 and 0 <= nf < 8:
                            t = nr * 8 + nf
                            tc = self.cells[t]
                            if tc == 0 or (tc >> 3) == them:
                                moves.append(Move(a, t))
                # Standard castling
                base = 56 if us == WHITE else 0
                q_wing = 2 if us == WHITE else 0
                if a == base + 4 and not self.is_checked(us):
                    # Kingside
                    if self.rights[q_wing + 1] and self.cells[base + 7] == ((us << 3) | (ROOK + 1)):
                        if self.cells[base + 5] == 0 and self.cells[base + 6] == 0:
                            if not self.is_attacked(base + 5, them) and not self.is_attacked(base + 6, them):
                                moves.append(Move(a, base + 6))
                    # Queenside
                    if self.rights[q_wing] and self.cells[base] == ((us << 3) | (ROOK + 1)):
                        if self.cells[base + 1] == 0 and self.cells[base + 2] == 0 and self.cells[base + 3] == 0:
                            if not self.is_attacked(base + 3, them) and not self.is_attacked(base + 2, them):
                                moves.append(Move(a, base + 2))
            else:
                dirs = []
                if kind in (BISHOP, QUEEN):
                    dirs.extend(((-1, -1), (-1, 1), (1, -1), (1, 1)))
                if kind in (ROOK, QUEEN):
                    dirs.extend(((-1, 0), (1, 0), (0, -1), (0, 1)))
                for dr, df in dirs:
                    nr, nf = r0 + dr, f0 + df
                    while 0 <= nr < 8 and 0 <= nf < 8:
                        t = nr * 8 + nf
                        tc = self.cells[t]
                        if tc == 0:
                            moves.append(Move(a, t))
                        else:
                            if (tc >> 3) == them:
                                moves.append(Move(a, t))
                            break
                        nr += dr
                        nf += df
        return moves

    def legal_moves(self) -> List[Move]:
        us = self.turn
        out: List[Move] = []
        for m in self.pseudo_moves():
            nxt = self._apply_unchecked(m)
            if not nxt.is_checked(us):
                out.append(m)
        return out

    def make_move(self, m: Move) -> "Board":
        for cand in self.legal_moves():
            if cand == m:
                return self._apply_unchecked(m)
        raise ValueError(f"Illegal move {m.uci()} on board")

    def has_legal_ep(self) -> bool:
        if self.ep is None:
            return False
        us = self.turn
        them = us ^ 1
        ep = self.ep
        pawn_code = (us << 3) | (PAWN + 1)
        for m in self.legal_moves():
            if self.cells[m.origin] == pawn_code and m.target == ep and (m.origin % 8) != (ep % 8):
                return True
        return False

    def zobrist_key(self) -> int:
        h = zobrist_side() if self.turn == BLACK else 0
        for w in range(4):
            if self.rights[w]:
                h ^= zobrist_castle(w, self.castle_rooks[w])
        for sq, code in enumerate(self.cells):
            if code != 0:
                side = code >> 3
                kind = (code & 7) - 1
                h ^= zobrist_piece(side, kind, sq)
        if self.has_legal_ep():
            h ^= zobrist_ep(self.ep % 8)
        return h & MASK64

    def parse_uci(self, uci: str) -> Move:
        s = uci.strip().lower()
        if len(s) not in (4, 5):
            raise ValueError(f"Invalid UCI move: {uci!r}")
        origin = sq_from_str(s[:2])
        target = sq_from_str(s[2:4])
        promo = s[4] if len(s) == 5 else None
        if promo is not None and promo not in PROMO_TO_IDX:
            raise ValueError(f"Invalid promotion in UCI: {uci!r}")
        target_move = Move(origin, target, promo)
        for cand in self.legal_moves():
            if cand == target_move:
                return cand
        raise ValueError(f"Illegal UCI move {uci!r}")

    def parse_san(self, san_raw: str) -> Move:
        san = san_raw.strip()
        while san.endswith(("+", "#", "!", "?")):
            san = san[:-1]
        if san in ("O-O", "0-0"):
            base = 56 if self.turn == WHITE else 0
            target = Move(base + 4, base + 6, None)
            for cand in self.legal_moves():
                if cand == target:
                    return cand
            raise ValueError(f"Illegal O-O: {san_raw!r}")
        if san in ("O-O-O", "0-0-0"):
            base = 56 if self.turn == WHITE else 0
            target = Move(base + 4, base + 2, None)
            for cand in self.legal_moves():
                if cand == target:
                    return cand
            raise ValueError(f"Illegal O-O-O: {san_raw!r}")

        promo: Optional[str] = None
        if "=" in san:
            san, p = san.split("=", 1)
            promo = p.lower()
            if promo not in PROMO_TO_IDX:
                raise ValueError(f"Invalid promotion in SAN: {san_raw!r}")
        elif len(san) >= 3 and san[-1] in ("Q", "R", "B", "N", "q", "r", "b", "n") and san[-2].isdigit():
            promo = san[-1].lower()
            san = san[:-1]

        if san and san[0] in SAN_TO_KIND:
            kind = SAN_TO_KIND[san[0]]
            rest = san[1:]
        else:
            kind = PAWN
            rest = san

        is_capture = "x" in rest
        rest = rest.replace("x", "")
        if len(rest) < 2:
            raise ValueError(f"Malformed SAN: {san_raw!r}")
        dest_sq = sq_from_str(rest[-2:])
        disambig = rest[:-2]
        dis_file: Optional[int] = None
        dis_rank: Optional[int] = None
        for ch in disambig:
            if "a" <= ch <= "h":
                dis_file = ord(ch) - ord("a")
            elif "1" <= ch <= "8":
                dis_rank = 8 - (ord(ch) - ord("0"))
            else:
                raise ValueError(f"Invalid disambiguation in SAN: {san_raw!r}")

        matches: List[Move] = []
        for cand in self.legal_moves():
            code = self.cells[cand.origin]
            if (code & 7) - 1 != kind:
                continue
            if cand.target != dest_sq or cand.promo != promo:
                continue
            if dis_file is not None and (cand.origin % 8) != dis_file:
                continue
            if dis_rank is not None and (cand.origin // 8) != dis_rank:
                continue
            if kind == PAWN and is_capture and (cand.origin % 8) == (cand.target % 8):
                continue
            matches.append(cand)
        if len(matches) != 1:
            raise ValueError(f"SAN {san_raw!r} matched {len(matches)} legal moves")
        return matches[0]


def strip_pgn_movetext(pgn_text: str) -> List[str]:
    """Tokenize simple PGN movetext (comments/variations/NAGs/move numbers stripped)."""
    # Remove brace comments and line comments
    cleaned = re.sub(r"\{[^}]*\}", " ", pgn_text)
    cleaned = re.sub(r";[^\n]*", " ", cleaned)
    # Remove parenthesized variations (supports simple nesting)
    while "(" in cleaned:
        nxt = re.sub(r"\([^()]*\)", " ", cleaned)
        if nxt == cleaned:
            break
        cleaned = nxt
    tokens: List[str] = []
    for raw in cleaned.split():
        if raw in ("*", "1-0", "0-1", "1/2-1/2"):
            break
        if raw.startswith("$"):
            continue
        # Strip leading move numbers like "1.", "12...", "1.e4"
        m = re.match(r"^\d+\.+(.*)$", raw)
        if m:
            raw = m.group(1)
        if not raw:
            continue
        tokens.append(raw)
    return tokens


def encode_rkp1_entry(board: Board, rating: int, themes: int, setup: Move, line: Sequence[Move]) -> bytes:
    if not (1 <= len(line) <= 4):
        raise ValueError(f"Puzzle line length must be 1..4, got {len(line)}")
    occ = 0
    piece_codes: List[int] = []
    for sq, code in enumerate(board.cells):
        if code != 0:
            occ |= 1 << sq
            piece_codes.append(code)
    if len(piece_codes) > 32:
        raise ValueError(f"More than 32 pieces on board: {len(piece_codes)}")
    nibbles = bytearray(16)
    for idx, code in enumerate(piece_codes):
        byte_idx = idx // 2
        if idx % 2 == 0:
            nibbles[byte_idx] |= code & 0x0F
        else:
            nibbles[byte_idx] |= (code & 0x0F) << 4

    meta = board.turn & 1
    if board.rights[3]:
        meta |= 1 << 1  # WK
    if board.rights[2]:
        meta |= 1 << 2  # WQ
    if board.rights[1]:
        meta |= 1 << 3  # BK
    if board.rights[0]:
        meta |= 1 << 4  # BQ
    if board.ep is not None:
        meta |= 1 << 5
        ep_byte = board.ep
    else:
        ep_byte = 255

    clamped_rating = max(0, min(65535, int(rating)))
    line_u16 = [m.packed() for m in line] + [0] * (4 - len(line))
    return struct.pack(
        "<Q16sBBHQHBB4H",
        occ,
        bytes(nibbles),
        meta,
        ep_byte,
        clamped_rating,
        themes & MASK64,
        setup.packed(),
        len(line),
        0,
        *line_u16,
    )


def write_rkp1(path: str, entries: Sequence[bytes]) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    header = struct.pack("<4sHHII", RKP1_MAGIC, RKP1_VERSION, 0, len(entries), RKP1_ENTRY_SIZE)
    with open(path, "wb") as f:
        f.write(header)
        for entry in entries:
            if len(entry) != RKP1_ENTRY_SIZE:
                raise ValueError("Invalid RKP1 entry length")
            f.write(entry)


def _open_text(path: str):
    if path.endswith(".gz"):
        return gzip.open(path, "rt", encoding="utf-8", newline="")
    if path.endswith(".bz2"):
        return bz2.open(path, "rt", encoding="utf-8", newline="")
    return open(path, "rt", encoding="utf-8", newline="")


def pack_puzzles(
    input_path: str,
    output_path: str,
    limit: int = 100000,
    min_popularity: int = 80,
    max_rd: int = 85,
    min_plays: int = 500,
) -> dict:
    # 11 stratified buckets of 200 Elo from 600 to 2800
    buckets: List[List[Tuple[int, bytes]]] = [[] for _ in range(11)]
    seen_total = 0
    accepted_before_limit = 0

    with _open_text(input_path) as f:
        reader = csv.reader(f)
        for row in reader:
            if not row or len(row) < 8:
                continue
            if row[0] == "PuzzleId" and row[1] == "FEN":
                continue
            seen_total += 1
            try:
                fen = row[1].strip()
                uci_moves = row[2].strip().split()
                rating = int(row[3])
                rd = int(row[4])
                popularity = int(row[5])
                plays = int(row[6])
                themes_str = row[7]
            except (ValueError, IndexError):
                continue

            if popularity < min_popularity or rd > max_rd or plays < min_plays:
                continue
            if rating < 600 or rating > 2800:
                continue
            if len(uci_moves) < 2 or len(uci_moves) > 5:
                continue

            try:
                board = Board.from_fen(fen)
                setup = board.parse_uci(uci_moves[0])
                cur = board.make_move(setup)
                line: List[Move] = []
                for u in uci_moves[1:]:
                    mv = cur.parse_uci(u)
                    line.append(mv)
                    cur = cur.make_move(mv)
            except ValueError:
                continue

            themes = encode_themes(themes_str)
            entry_bytes = encode_rkp1_entry(board, rating, themes, setup, line)
            bucket_idx = min(10, (rating - 600) // 200)
            buckets[bucket_idx].append((rating, entry_bytes))
            accepted_before_limit += 1

    # Round-robin stratified selection across the 11 rating buckets
    selected: List[bytes] = []
    if limit > 0:
        offsets = [0] * len(buckets)
        while len(selected) < limit:
            progressed = False
            for b_idx, bucket in enumerate(buckets):
                if offsets[b_idx] < len(bucket):
                    selected.append(bucket[offsets[b_idx]][1])
                    offsets[b_idx] += 1
                    progressed = True
                    if len(selected) >= limit:
                        break
            if not progressed:
                break

    write_rkp1(output_path, selected)
    return {
        "seen": seen_total,
        "eligible": accepted_before_limit,
        "written": len(selected),
        "buckets": [len(b) for b in buckets],
    }


def _load_stats_map(stats_path: Optional[str]) -> dict:
    if not stats_path:
        return {}
    with open(stats_path, "rt", encoding="utf-8") as f:
        raw = json.load(f)
    if isinstance(raw, list):
        out = {}
        for item in raw:
            if isinstance(item, dict) and "key" in item:
                out[str(item["key"]).lower()] = item
        return out
    if isinstance(raw, dict):
        return {str(k).lower(): v for k, v in raw.items()}
    raise ValueError("stats JSON must be an object or list of objects")


def pack_openings(
    input_paths: Sequence[str],
    output_path: str,
    stats_path: Optional[str] = None,
) -> dict:
    stats_map = _load_stats_map(stats_path)
    by_key: dict[int, Tuple[str, str, int, int, int, int, int]] = {}
    parsed_rows = 0

    for path in input_paths:
        with _open_text(path) as f:
            reader = csv.reader(f, delimiter="\t")
            for row in reader:
                if not row or len(row) < 3:
                    continue
                if row[0].lower() == "eco" and row[1].lower() == "name":
                    continue
                eco = row[0].strip()
                name = row[1].strip()
                pgn = row[2].strip()
                if len(eco.encode("utf-8")) != 3 or not name:
                    continue
                tokens = strip_pgn_movetext(pgn)
                if not tokens:
                    continue
                board = Board.opening()
                try:
                    for tok in tokens:
                        mv = board.parse_san(tok)
                        board = board.make_move(mv)
                except ValueError:
                    continue
                parsed_rows += 1
                key = board.zobrist_key()
                if key in by_key:
                    continue

                stat = (
                    stats_map.get(f"0x{key:016x}")
                    or stats_map.get(f"{key:016x}")
                    or stats_map.get(eco.lower())
                    or {}
                )
                top_move_u16 = 0
                top_move_raw = stat.get("top_move")
                if isinstance(top_move_raw, int):
                    top_move_u16 = top_move_raw & 0xFFFF
                elif isinstance(top_move_raw, str) and top_move_raw.strip():
                    try:
                        top_move_u16 = board.parse_uci(top_move_raw.strip()).packed()
                    except ValueError:
                        top_move_u16 = 0

                master_games = max(0, min(0xFFFFFFFF, int(stat.get("master_games", 0))))
                club_games = max(0, min(0xFFFFFFFF, int(stat.get("club_games", 0))))
                master_white_pct = max(0, min(100, round(float(stat.get("master_white_pct", 50)))))
                club_white_pct = max(0, min(100, round(float(stat.get("club_white_pct", 50)))))

                by_key[key] = (
                    eco,
                    name,
                    top_move_u16,
                    master_games,
                    club_games,
                    master_white_pct,
                    club_white_pct,
                )

    sorted_keys = sorted(by_key.keys())
    str_table = bytearray()
    str_cache: dict[bytes, int] = {}

    def intern(s: str) -> Tuple[int, int]:
        raw = s.encode("utf-8")
        off = str_cache.get(raw)
        if off is None:
            off = len(str_table)
            str_table.extend(raw)
            str_cache[raw] = off
        return off, len(raw)

    entries_buf = bytearray()
    for key in sorted_keys:
        eco, name, top_move_u16, master_games, club_games, master_wp, club_wp = by_key[key]
        eco_off, eco_len = intern(eco)
        assert eco_len == 3
        name_off, name_len = intern(name)
        if name_len > 0xFFFF:
            raise ValueError(f"Opening name too long: {name!r}")
        entries_buf.extend(
            struct.pack(
                "<QIIHHIIBBH",
                key,
                eco_off,
                name_off,
                name_len,
                top_move_u16,
                master_games,
                club_games,
                master_wp,
                club_wp,
                0,
            )
        )

    str_table_offset = RKO1_HEADER_SIZE + len(entries_buf)
    header = struct.pack("<4sHHII", RKO1_MAGIC, RKO1_VERSION, 0, len(sorted_keys), str_table_offset)

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "wb") as f:
        f.write(header)
        f.write(entries_buf)
        f.write(str_table)

    return {
        "parsed": parsed_rows,
        "entries": len(sorted_keys),
        "string_table_bytes": len(str_table),
        "total_bytes": RKO1_HEADER_SIZE + len(entries_buf) + len(str_table),
    }


def inspect_pack(path: str) -> dict:
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 16:
        raise ValueError(f"File too small (<16 bytes): {len(data)}")
    magic = data[:4]
    if magic == RKP1_MAGIC:
        _, version, flags, count, stride = struct.unpack_from("<4sHHII", data, 0)
        if version != RKP1_VERSION or flags != 0 or stride != RKP1_ENTRY_SIZE:
            raise ValueError(f"Invalid RKP1 header: version={version}, flags={flags}, stride={stride}")
        expected_size = RKP1_HEADER_SIZE + count * RKP1_ENTRY_SIZE
        if len(data) < expected_size:
            raise ValueError(f"Truncated RKP1 file: {len(data)} < {expected_size}")
        min_r = 65535
        max_r = 0
        rating_sum = 0
        theme_counts: dict[str, int] = {}
        for i in range(count):
            off = RKP1_HEADER_SIZE + i * RKP1_ENTRY_SIZE
            occ, nibbles, meta, ep_sq, rating, themes, setup_u16, line_len, reserved, m0, m1, m2, m3 = (
                struct.unpack_from("<Q16sBBHQHBB4H", data, off)
            )
            pop = bin(occ).count("1")
            if pop > 32 or pop < 2:
                raise ValueError(f"Entry {i}: invalid piece count {pop}")
            if (meta & 0xC0) != 0 or reserved != 0 or not (1 <= line_len <= 4):
                raise ValueError(f"Entry {i}: invalid metadata")
            has_ep = (meta & 0x20) != 0
            if (not has_ep and ep_sq != 255) or (has_ep and ep_sq >= 64):
                raise ValueError(f"Entry {i}: invalid ep_square {ep_sq}")
            # Reconstruct Board and validate legal moves
            cells = [0] * 64
            sq_idx = 0
            for sq in range(64):
                if (occ >> sq) & 1:
                    byte_val = nibbles[sq_idx // 2]
                    code = (byte_val & 0x0F) if (sq_idx % 2 == 0) else ((byte_val >> 4) & 0x0F)
                    if code not in CODE_TO_PIECE_CHAR:
                        raise ValueError(f"Entry {i}: invalid piece code {code}")
                    cells[sq] = code
                    sq_idx += 1
            for rem in range(sq_idx, 32):
                byte_val = nibbles[rem // 2]
                code = (byte_val & 0x0F) if (rem % 2 == 0) else ((byte_val >> 4) & 0x0F)
                if code != 0:
                    raise ValueError(f"Entry {i}: non-zero unused nibble")
            rights = [
                bool(meta & (1 << 4)),  # BQ
                bool(meta & (1 << 3)),  # BK
                bool(meta & (1 << 2)),  # WQ
                bool(meta & (1 << 1)),  # WK
            ]
            board = Board(cells, meta & 1, rights, [0, 7, 0, 7], ep_sq if has_ep else None)
            setup_decoded = unpack_move(setup_u16)
            if setup_decoded is None:
                raise ValueError(f"Entry {i}: invalid setup_move")
            cur = board.make_move(Move(*setup_decoded))
            raw_line = (m0, m1, m2, m3)
            for j in range(line_len):
                dec = unpack_move(raw_line[j])
                if dec is None:
                    raise ValueError(f"Entry {i}: invalid line move {j}")
                cur = cur.make_move(Move(*dec))
            min_r = min(min_r, rating)
            max_r = max(max_r, rating)
            rating_sum += rating
            for bit, name in THEME_NAMES.items():
                if themes & bit:
                    theme_counts[name] = theme_counts.get(name, 0) + 1
        return {
            "format": "RKP1",
            "version": version,
            "count": count,
            "bytes": len(data),
            "min_rating": min_r if count else 0,
            "max_rating": max_r if count else 0,
            "avg_rating": round(rating_sum / count, 1) if count else 0,
            "themes": dict(sorted(theme_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        }

    if magic == RKO1_MAGIC:
        _, version, flags, count, str_off = struct.unpack_from("<4sHHII", data, 0)
        if version != RKO1_VERSION or flags != 0:
            raise ValueError(f"Invalid RKO1 header: version={version}, flags={flags}")
        table_end = RKO1_HEADER_SIZE + count * RKO1_ENTRY_SIZE
        if str_off < table_end or str_off > len(data):
            raise ValueError(f"Invalid RKO1 string_table_offset={str_off} (table_end={table_end}, len={len(data)})")
        prev_key: Optional[int] = None
        master_total = 0
        club_total = 0
        for i in range(count):
            off = RKO1_HEADER_SIZE + i * RKO1_ENTRY_SIZE
            key, eco_off, name_off, name_len, top_u16, m_games, c_games, m_wp, c_wp, res = (
                struct.unpack_from("<QIIHHIIBBH", data, off)
            )
            if prev_key is not None and key <= prev_key:
                raise ValueError(f"Entry {i}: keys not strictly ascending")
            prev_key = key
            if res != 0 or m_wp > 100 or c_wp > 100:
                raise ValueError(f"Entry {i}: invalid stats/reserved field")
            if str_off + eco_off + 3 > len(data) or str_off + name_off + name_len > len(data):
                raise ValueError(f"Entry {i}: string offset out of bounds")
            _ = data[str_off + eco_off : str_off + eco_off + 3].decode("utf-8")
            _ = data[str_off + name_off : str_off + name_off + name_len].decode("utf-8")
            if top_u16 != 0 and unpack_move(top_u16) is None:
                raise ValueError(f"Entry {i}: invalid top_move")
            master_total += m_games
            club_total += c_games
        return {
            "format": "RKO1",
            "version": version,
            "count": count,
            "bytes": len(data),
            "string_table_bytes": len(data) - str_off,
            "master_games_sum": master_total,
            "club_games_sum": club_total,
        }

    raise ValueError(f"Unknown magic: {magic!r}")


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Pack CC0 puzzle/opening datasets for Rook.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_puz = sub.add_parser("pack-puzzles", help="Pack Lichess CC0 puzzle CSV into RKP1.")
    p_puz.add_argument("--input", required=True, help="Input Lichess CSV (.csv, .csv.gz, .csv.bz2)")
    p_puz.add_argument("--output", required=True, help="Output .rkp file")
    p_puz.add_argument("--limit", type=int, default=100000)
    p_puz.add_argument("--min-popularity", type=int, default=80)
    p_puz.add_argument("--max-rd", type=int, default=85)
    p_puz.add_argument("--min-plays", type=int, default=500)

    p_op = sub.add_parser("pack-openings", help="Pack lichess-org/chess-openings TSVs into RKO1.")
    p_op.add_argument("--input", nargs="+", required=True, help="Input ECO TSV file(s)")
    p_op.add_argument("--stats", default=None, help="Optional master/club frequency JSON")
    p_op.add_argument("--output", required=True, help="Output .rko file")

    p_insp = sub.add_parser("inspect", help="Validate and inspect a .rkp or .rko binary pack.")
    p_insp.add_argument("file", help="Path to .rkp or .rko file")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "pack-puzzles":
            summary = pack_puzzles(
                args.input,
                args.output,
                limit=args.limit,
                min_popularity=args.min_popularity,
                max_rd=args.max_rd,
                min_plays=args.min_plays,
            )
            print(json.dumps(summary, indent=2))
            return 0
        if args.command == "pack-openings":
            summary = pack_openings(args.input, args.output, stats_path=args.stats)
            print(json.dumps(summary, indent=2))
            return 0
        if args.command == "inspect":
            summary = inspect_pack(args.file)
            print(json.dumps(summary, indent=2))
            return 0
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
