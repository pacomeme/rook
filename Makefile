.PHONY: app run verify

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
