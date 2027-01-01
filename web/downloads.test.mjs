import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadsModule, packages } from './downloads.mjs';
import { desktopPlatform } from '../site/platform.mjs';

test('desktop OS detection respects mobile, iPadOS and unsupported Linux architectures', () => {
  const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  assert.equal(desktopPlatform({ userAgent: safari, maxTouchPoints: 0 }), 'macos');
  assert.equal(desktopPlatform({ userAgent: safari, maxTouchPoints: 5 }), undefined);
  assert.equal(desktopPlatform({ userAgent: 'Windows NT 10.0; Win64; x64' }), 'windows');
  assert.equal(desktopPlatform({ userAgent: 'X11; Linux x86_64' }), 'linux');
  assert.equal(desktopPlatform({ userAgent: 'X11; Linux' }), 'linux');
  for (const userAgent of ['Linux; Android', 'X11; CrOS', 'Linux aarch64', 'unknown']) {
    assert.equal(desktopPlatform({ userAgent, maxTouchPoints: 5 }), undefined);
  }
  assert.equal(desktopPlatform({ userAgentData: { platform: 'Linux', mobile: true } }), undefined);
});

const diskImage = {
  platform: 'macos', format: 'dmg', arch: 'arm64',
  url: 'https://download.example.com/releases/0.1.0/Rook-macos-arm64.dmg',
  bytes: 100, version: '0.1.0',
};

test('published desktop metadata preserves the release manifest order', () => {
  assert.deepEqual(Object.entries(packages), [
    ['Rook-macos-arm64.dmg', ['macos', 'dmg', 'arm64']],
    ['Rook-windows-x64.zip', ['windows', 'zip', 'x64']],
    ['Rook-windows-x64.exe', ['windows', 'exe', 'x64']],
    ['Rook-linux-x64.AppImage', ['linux', 'AppImage', 'x64']],
    ['Rook-linux-x64.deb', ['linux', 'deb', 'x64']],
  ]);
});

test('missing downloads produce the static import contract', () => {
  assert.equal(downloadsModule([]), 'export const downloads = [];\n');
});

test('validated metadata retains only public fields', async () => {
  const generated = downloadsModule([{ ...diskImage, privatePath: '/private/ci/build' }]);
  const { downloads } = await import(`data:text/javascript,${encodeURIComponent(generated)}`);
  assert.deepEqual(downloads, [diskImage]);
});

test('invalid or duplicate downloads stop the build', () => {
  for (const fields of [
    { format: 'exe' }, { arch: 'x64' }, { bytes: 0 }, { bytes: 1.5 }, { version: '../current' },
    { url: '/local/file.dmg' }, { url: 'http://download.example.com/file.dmg' },
    { url: 'https://username:token@download.example.com/file.dmg' },
    { url: 'https://download.example.com/file.dmg?token=secret' },
  ]) {
    assert.throws(() => downloadsModule([{ ...diskImage, ...fields }]), /invalid or duplicate/);
  }
  assert.throws(() => downloadsModule([diskImage, diskImage]), /duplicate/);
});
