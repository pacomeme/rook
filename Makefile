.PHONY: app run verify harden test capture guard ci ci-native ci-web ci-static oracle oracle-fixtures differential endgame-oracle endgame-differential web web-check web-serve package package-check tactics strength-adapter latency uci

oracle_dir := $(or $(ROOK_ORACLE_DIR),build)

app:
	python3 packaging/mac_bundle.py
	codesign --force --sign - build/Rook.app

run: app
	open build/Rook.app

package:
	python3 packaging/build.py

package-check:
	$(ROOK_CI_TIME) python3 -B -m unittest discover -s packaging

web:
	$(ROOK_CI_TIME) node web/build.mjs

web-check: web oracle
	ROOK_ORACLE_DIR="$(oracle_dir)" $(ROOK_CI_TIME) node --test web/engine.test.mjs web/engine.fuzz.test.mjs web/study.test.mjs

web-serve: web
	python3 -m http.server 8080 --bind 127.0.0.1 --directory build/site

test:
	$(ROOK_CI_TIME) blood check
	$(ROOK_CI_TIME) blood lint
	$(ROOK_CI_TIME) python3 ci/test.py

capture:
	mkdir -p build
	blood run rook.capture.main --release

verify: test capture

tactics:
	python3 verification/tactics.py

strength-adapter:
	mkdir -p build
	blood build rook.strength.main --release -o build/rook-strength

latency:
	blood run rook.latency.main --release

uci:
	mkdir -p build
	blood build rook.uci.main --release -o build/rook-uci

guard:
	$(ROOK_CI_TIME) python3 ci/test.py --release --guard
	$(ROOK_CI_TIME) python3 ci/test.py -k 'generated games' --release --guard --seeds 64

harden: verify guard

ci-static:
	python3 -B -m unittest discover -s ci -p 'test_*.py'
	python3 -B ci/checks.py docs

ci-native: test guard differential package-check

ci-web: web-check
	node --test web/downloads.test.mjs release/*.test.mjs
	test -s build/Rook.html
	cmp build/site/play.html build/Rook.html

ci: ci-static ci-native ci-web

# Optional oracle, isolated from the application and the offline verification gate.
ifdef ROOK_ORACLE_DIR
oracle:
	test -s "$(oracle_dir)/expected.txt"

endgame-oracle:
	test -s "$(oracle_dir)/endgame-expected.txt"
else
oracle:
	mkdir -p build
	$(ROOK_CI_TIME) python3 verification/oracle.py > build/expected.txt

endgame-oracle:
	mkdir -p build
	$(ROOK_CI_TIME) python3 verification/endgame.py > build/endgame-expected.txt
endif

oracle-fixtures: oracle endgame-oracle

differential: oracle endgame-differential
	$(ROOK_CI_TIME) blood run rook.oracle.main --release < "$(oracle_dir)/expected.txt"

endgame-differential: endgame-oracle
	$(ROOK_CI_TIME) blood run rook.endgame_oracle.main --release < "$(oracle_dir)/endgame-expected.txt"
