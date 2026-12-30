# Differential verification

- `direnv exec . make differential` uses the flake’s Python with `chess`. Keep `build/oracle` off `PYTHONPATH`: an old pip install there can shadow the version pinned by `flake.lock`.
- Keep `rook.oracle.main` outside `tests/`. Blood 0.0.26 can show the symbol there while `blood run` fails with “expected exactly one build entry”.
- `oracle.py` converts both endpoints from python-chess’s a1 origin to Rook’s a8 origin with `^ 56`. Keep promotion codes and the six-field record format aligned with `oracle.blood`.
- `oracle.blood` checks exact game and ply totals to catch truncated input. When changing the seed, move selection or reference version, verify the new totals before updating that guard.
