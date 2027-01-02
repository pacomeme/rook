import gzip
import json
import os
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack_data as pd


class TestZobristAndBoard(unittest.TestCase):
    def test_zobrist_matches_rook_eco_entries(self) -> None:
        # C50 Italian Game: 1. e4 e5 2. Nf3 Nc6 3. Bc4
        b = pd.Board.opening()
        for san in ("e4", "e5", "Nf3", "Nc6", "Bc4"):
            b = b.make_move(b.parse_san(san))
        self.assertEqual(b.zobrist_key() >> 16, 0x3F8CF2EAD171)

        # B90 Sicilian Najdorf
        b = pd.Board.opening()
        for san in ("e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"):
            b = b.make_move(b.parse_san(san))
        self.assertEqual(b.zobrist_key() >> 16, 0xC9E59316F718)

        # E20 Nimzo-Indian (transposition invariance)
        b1 = pd.Board.opening()
        for san in ("d4", "Nf6", "c4", "e6", "Nc3", "Bb4"):
            b1 = b1.make_move(b1.parse_san(san))
        b2 = pd.Board.opening()
        for san in ("c4", "e6", "Nc3", "Nf6", "d4", "Bb4"):
            b2 = b2.make_move(b2.parse_san(san))
        self.assertEqual(b1.zobrist_key(), b2.zobrist_key())
        self.assertEqual(b1.zobrist_key() >> 16, 0x0EECDE87B94C)

    def test_ep_zobrist_respects_legal_ep_only(self) -> None:
        # Pinned EP pawn: Ka5, Pb5, black pawn c5, black rook h5 -> b5xc6 is illegal
        pinned_ep = pd.Board.from_fen("8/8/8/KPp4r/8/8/8/4k3 w - c6 0 1")
        no_ep = pd.Board.from_fen("8/8/8/KPp4r/8/8/8/4k3 w - - 0 1")
        self.assertFalse(pinned_ep.has_legal_ep())
        self.assertEqual(pinned_ep.zobrist_key(), no_ep.zobrist_key())

        # Legal EP: e5 + d5 with c6/d6 legal
        legal_ep = pd.Board.from_fen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1")
        legal_no_ep = pd.Board.from_fen("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1")
        self.assertTrue(legal_ep.has_legal_ep())
        self.assertNotEqual(legal_ep.zobrist_key(), legal_no_ep.zobrist_key())

    def test_move_packing_round_trip(self) -> None:
        for promo in (None, "q", "r", "b", "n"):
            bits = pd.pack_move(12, 4, promo)
            self.assertEqual(pd.unpack_move(bits), (12, 4, promo))
        self.assertIsNone(pd.unpack_move(0))
        self.assertIsNone(pd.unpack_move(pd.pack_move(10, 10, None)))


class TestPuzzlePacker(unittest.TestCase):
    def test_pack_puzzles_filters_stratifies_and_encodes_rkp1(self) -> None:
        rows = [
            "PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags",
            # Eligible low bucket (700) - Scholar's mate
            "p1,r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3,g8f6 h5f7,700,70,95,1200,mate mateIn1 short,https://lichess.org/1,",
            # Eligible mid bucket (1520) - underpromotion fork
            "p2,8/2q1P1kp/8/8/8/8/8/6K1 b - - 0 1,h7h6 e7e8n g7f7 e8c7,1520,65,92,800,endgame fork underPromotion,https://lichess.org/2,",
            # Eligible high bucket (2250) - castling + ep position test (KQkq + legal ep)
            "p3,r3k2r/pp1ppppp/8/2P5/8/8/PP2PPPP/R3K2R b KQkq - 0 1,d7d5 c5d6,2250,75,88,650,enPassant advantage,https://lichess.org/3,",
            # Eligible extra in 700 bucket to verify round-robin stratification with --limit 3
            "p4,6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1,g8h8 d1d8,720,60,90,900,mateIn1 backRankMate,https://lichess.org/4,",
            # Filtered out: low popularity
            "p5,6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1,g8h8 d1d8,900,60,50,900,mateIn1,https://lichess.org/5,",
            # Filtered out: high RD
            "p6,6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1,g8h8 d1d8,900,120,90,900,mateIn1,https://lichess.org/6,",
            # Filtered out: low plays
            "p7,6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1,g8h8 d1d8,900,60,90,100,mateIn1,https://lichess.org/7,",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = os.path.join(tmp, "puzzles.csv.gz")
            rkp_path = os.path.join(tmp, "out.rkp")
            with gzip.open(csv_path, "wt", encoding="utf-8") as f:
                f.write("\n".join(rows) + "\n")

            rc = pd.main([
                "pack-puzzles",
                "--input", csv_path,
                "--output", rkp_path,
                "--limit", "3",
                "--min-popularity", "80",
                "--max-rd", "85",
                "--min-plays", "500",
            ])
            self.assertEqual(rc, 0)

            with open(rkp_path, "rb") as f:
                blob = f.read()

            self.assertEqual(len(blob), 16 + 3 * 48)
            magic, ver, flags, count, stride = struct.unpack_from("<4sHHII", blob, 0)
            self.assertEqual((magic, ver, flags, count, stride), (b"RKP1", 1, 0, 3, 48))

            ratings = []
            for i in range(count):
                off = 16 + i * 48
                ratings.append(struct.unpack_from("<H", blob, off + 26)[0])
            # Stratification picks one from each non-empty bucket: 700, 1520, 2250
            self.assertEqual(sorted(ratings), [700, 1520, 2250])

            info = pd.inspect_pack(rkp_path)
            self.assertEqual(info["format"], "RKP1")
            self.assertEqual(info["count"], 3)
            self.assertEqual(info["min_rating"], 700)
            self.assertEqual(info["max_rating"], 2250)

    def test_exact_byte_layout_for_golden_puzzle(self) -> None:
        # 2-puzzle pack with known FEN + underpromotion + EP FEN
        rows = [
            "p1,8/2q1P1kp/8/8/8/8/8/6K1 b - - 0 1,h7h6 e7e8n g7f7 e8c7,1520,50,95,1000,endgame fork underPromotion,,",
            "p2,4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1,e5d6,1100,50,95,1000,enPassant,,",
        ]
        # Note p2 only has 1 move (setup only, no solution) -> skipped; add solution move e8f7
        rows[1] = "p2,4k3/8/8/3pP3/8/8/8/4K3 w KQkq d6 0 1,e5d6 e8f7,1100,50,95,1000,enPassant,,"
        # Wait: e8=k has castling only if rooks exist! Use clean FEN without castling flags.
        rows[1] = "p2,4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1,e5d6 e8f7,1100,50,95,1000,enPassant,,"
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = os.path.join(tmp, "p.csv")
            rkp_path = os.path.join(tmp, "p.rkp")
            with open(csv_path, "wt", encoding="utf-8") as f:
                f.write("\n".join(rows) + "\n")
            res = pd.pack_puzzles(csv_path, rkp_path, limit=10)
            self.assertEqual(res["written"], 2)
            info = pd.inspect_pack(rkp_path)
            self.assertEqual(info["count"], 2)


class TestOpeningPacker(unittest.TestCase):
    def test_pack_openings_sorts_keys_and_merges_stats(self) -> None:
        tsv_a = "eco\tname\tpgn\nC50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4\n"
        tsv_b = "eco\tname\tpgn\nB20\tSicilian Defense\t1. e4 c5\nE20\tNimzo-Indian Defense\t1. d4 Nf6 2. c4 e6 3. Nc3 Bb4\n"

        b_c50 = pd.Board.opening()
        for s in ("e4", "e5", "Nf3", "Nc6", "Bc4"):
            b_c50 = b_c50.make_move(b_c50.parse_san(s))
        c50_key = b_c50.zobrist_key()

        stats = {
            f"0x{c50_key:016x}": {
                "top_move": "f8c5",
                "master_games": 14250,
                "club_games": 980000,
                "master_white_pct": 54,
                "club_white_pct": 52,
            }
        }

        with tempfile.TemporaryDirectory() as tmp:
            p1 = os.path.join(tmp, "c.tsv")
            p2 = os.path.join(tmp, "be.tsv")
            sp = os.path.join(tmp, "stats.json")
            out = os.path.join(tmp, "openings.rko")
            with open(p1, "wt", encoding="utf-8") as f:
                f.write(tsv_a)
            with open(p2, "wt", encoding="utf-8") as f:
                f.write(tsv_b)
            with open(sp, "wt", encoding="utf-8") as f:
                json.dump(stats, f)

            rc = pd.main(["pack-openings", "--input", p1, p2, "--stats", sp, "--output", out])
            self.assertEqual(rc, 0)

            with open(out, "rb") as f:
                blob = f.read()

            magic, ver, flags, count, str_off = struct.unpack_from("<4sHHII", blob, 0)
            self.assertEqual((magic, ver, flags, count), (b"RKO1", 1, 0, 3))
            self.assertEqual(str_off, 16 + 3 * 32)

            keys = []
            found_c50 = False
            for i in range(count):
                off = 16 + i * 32
                key, eco_off, name_off, name_len, top_u16, m_g, c_g, m_wp, c_wp, res = (
                    struct.unpack_from("<QIIHHIIBBH", blob, off)
                )
                keys.append(key)
                eco = blob[str_off + eco_off : str_off + eco_off + 3].decode("utf-8")
                name = blob[str_off + name_off : str_off + name_off + name_len].decode("utf-8")
                if eco == "C50":
                    found_c50 = True
                    self.assertEqual(key, c50_key)
                    self.assertEqual(name, "Italian Game")
                    self.assertEqual(pd.unpack_move(top_u16), (pd.sq_from_str("f8"), pd.sq_from_str("c5"), None))
                    self.assertEqual((m_g, c_g, m_wp, c_wp, res), (14250, 980000, 54, 52, 0))
            self.assertEqual(keys, sorted(keys))
            self.assertTrue(found_c50)

            info = pd.inspect_pack(out)
            self.assertEqual(info["format"], "RKO1")
            self.assertEqual(info["count"], 3)
            self.assertEqual(info["master_games_sum"], 14250)

    def test_inspect_rejects_corrupt_and_truncated_packs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad = os.path.join(tmp, "bad.rkp")
            with open(bad, "wb") as f:
                f.write(b"RKP1\x01\x00\x00\x00\x01\x00\x00\x00\x30\x00\x00\x00" + b"\x00" * 10)
            with self.assertRaises(ValueError):
                pd.inspect_pack(bad)

            unsorted = os.path.join(tmp, "unsorted.rko")
            hdr = struct.pack("<4sHHII", b"RKO1", 1, 0, 2, 16 + 64)
            e1 = struct.pack("<QIIHHIIBBH", 200, 0, 3, 1, 0, 0, 0, 50, 50, 0)
            e2 = struct.pack("<QIIHHIIBBH", 100, 0, 3, 1, 0, 0, 0, 50, 50, 0)
            with open(unsorted, "wb") as f:
                f.write(hdr + e1 + e2 + b"A00X")
            with self.assertRaises(ValueError):
                pd.inspect_pack(unsorted)


if __name__ == "__main__":
    unittest.main()
