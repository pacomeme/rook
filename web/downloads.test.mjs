import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadsModule } from './downloads.mjs';

const diskImage = {
  platform: 'macos', format: 'dmg', arch: 'arm64',
  url: 'https://download.example.com/releases/0.1.0/Rook-macos-arm64.dmg',
  bytes: 100, version: '0.1.0',
};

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
