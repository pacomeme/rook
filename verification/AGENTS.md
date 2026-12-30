# Verification executables

- `direnv exec . make differential` uses the flake’s Python with `chess`. Keep `build/oracle` off `PYTHONPATH`: an old pip install there can shadow the version pinned by `flake.lock`.
- Keep the capture and differential executables here. Under `tests/`, Blood 0.0.26 can show an executable symbol while `blood run` fails with “expected exactly one build entry”.
- `oracle.py` converts both endpoints from python-chess’s a1 origin to Rook’s a8 origin with `^ 56`. Keep promotion codes and the ply record aligned with `oracle.blood`: move number, SAN, origin, target, promotion, legal moves, five post-move FEN fields, and outcome. Use the raw en passant target, including when no capture is legal.
- `oracle.blood` and `web/engine.test.mjs` independently guard against truncated input. Verify new totals with `make differential web-check` after generator changes. The browser compares only placement and turn after each move and groups promotion variants by destination.
