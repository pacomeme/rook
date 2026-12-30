.PHONY: app run verify harden differential

app:
	mkdir -p build/Rook.app/Contents/MacOS
	cp mac/Info.plist build/Rook.app/Contents/
	blood build -o build/Rook.app/Contents/MacOS/Rook
	codesign --force --sign - build/Rook.app

run: app
	open build/Rook.app

verify:
	blood check
	blood lint
	blood test
	mkdir -p build
	blood run rook.capture.main --release

harden: verify
	blood test --release --guard
	blood test -k 'generated games' --release --guard --seeds 64

# Optional oracle, isolated from the application and the offline verification gate.
differential:
	mkdir -p build
	PYTHONPATH=build/oracle python3 verification/oracle.py > build/expected.txt
	blood run rook.oracle.main --release < build/expected.txt
