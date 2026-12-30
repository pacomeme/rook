.PHONY: app run verify harden test capture guard ci oracle differential web web-check web-serve package package-check

app:
	mkdir -p build/Rook.app/Contents/MacOS
	cp mac/Info.plist build/Rook.app/Contents/
	blood build -o build/Rook.app/Contents/MacOS/Rook
	codesign --force --sign - build/Rook.app

run: app
	open build/Rook.app

package:
	python3 packaging/build.py

package-check:
	python3 -B -m unittest discover -s packaging

web:
	node web/build.mjs

web-check: web oracle
	node --test web/engine.test.mjs

web-serve: web
	python3 -m http.server 8080 --bind 127.0.0.1 --directory build/site

test:
	blood check
	blood lint
	python3 ci/test.py

capture:
	mkdir -p build
	blood run rook.capture.main --release

verify: test capture

guard:
	python3 ci/test.py --release --guard
	python3 ci/test.py -k 'generated games' --release --guard --seeds 64

harden: verify guard

ci: test guard differential web-check package-check
	node --test web/downloads.test.mjs release/*.test.mjs
	test -s build/Rook.html
	cmp build/site/play.html build/Rook.html

# Optional oracle, isolated from the application and the offline verification gate.
oracle:
	mkdir -p build
	python3 verification/oracle.py > build/expected.txt

differential: oracle
	blood run rook.oracle.main --release < build/expected.txt
