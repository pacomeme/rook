import unittest
from unittest.mock import patch

import chess

if __package__:
    from . import oracle, strength, tactics
    from .move_codec import encode, flip_square
else:
    import oracle
    import strength
    import tactics
    from move_codec import encode, flip_square


class MoveCodecTests(unittest.TestCase):
    def test_square_flip_and_promotions(self):
        for square in chess.SQUARES:
            self.assertEqual(flip_square(flip_square(square)), square)
            self.assertEqual(
                flip_square(square),
                (7 - chess.square_rank(square)) * 8 + chess.square_file(square),
            )
        self.assertEqual(encode(chess.Move.from_uci("a2a4")), "48:32:0")
        for suffix, piece_type in (("q", 5), ("r", 4), ("b", 3), ("n", 2)):
            move = chess.Move.from_uci("a7a8" + suffix)
            expected = f"8:0:{piece_type}"
            for encoder in (encode, oracle.encode, strength.encode, tactics.code):
                self.assertEqual(encoder(move), expected)

    @patch.object(strength.subprocess, "run")
    def test_strength_response_uses_verification_codes(self, run):
        for text, uci in (
            ("52:36:0", "e2e4"),
            ("8:0:5", "a7a8q"),
            ("8:0:4", "a7a8r"),
            ("8:0:3", "a7a8b"),
            ("8:0:2", "a7a8n"),
        ):
            with self.subTest(response=text):
                run.return_value.stdout = text + "\n"
                move, _ = strength.request("rook-strength", "normal", 7, 10, (), 1)
                self.assertEqual(move, chess.Move.from_uci(uci))

    @patch.object(strength.subprocess, "run")
    def test_strength_rejects_malformed_wire_responses(self, run):
        for text in ("8:0", "8:0:1", "8:0:6", "64:0:0", "8:-1:0"):
            with self.subTest(response=text):
                run.return_value.stdout = text + "\n"
                with self.assertRaisesRegex(
                    ValueError, "rook-strength: invalid response"
                ):
                    strength.request("rook-strength", "normal", 7, 10, (), 1)


if __name__ == "__main__":
    unittest.main()
