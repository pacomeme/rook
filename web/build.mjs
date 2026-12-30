// Build a single page that works on a static host and directly from disk.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { ROOK_WASM_CC, BLOOD_WASM_LD } = process.env;
if (!ROOK_WASM_CC || !BLOOD_WASM_LD) {
  throw Error('Use direnv exec . make web to load Clang and wasm-ld.');
}

// Keep the Mac UI and its native FFI out of the freestanding Wasm package.
const stage = mkdtempSync(join(tmpdir(), 'rook-web-'));
try {
  const sources = ['position', 'game', 'notation', 'endgame', 'evaluation', 'engine', 'input', 'grid', 'commands'];
  for (const name of sources) copyFileSync(`${name}.blood`, join(stage, `${name}.blood`));
  copyFileSync('web/bridge.blood.in', join(stage, 'bridge.blood'));
  writeFileSync(join(stage, 'package.blood'), `Package {
    name: "rook"
    ffi: Ffi { symbols: ["rook_*"] }
  }\n`);
  const target = { cwd: stage, env: { ...process.env, BLOOD_CC: ROOK_WASM_CC }, stdio: 'inherit' };
  execFileSync('blood', ['check'], target);
  execFileSync('blood', ['lint'], target);
  execFileSync('blood', ['build', 'rook', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown',
    '--opt', 'z', '-o', 'rook.wasm'], target);
  mkdirSync('build/site', { recursive: true });
  copyFileSync(join(stage, 'rook.wasm'), 'build/rook.wasm');
  const art = execFileSync('blood', ['run', 'rook.art.main', '--release']);
  writeFileSync(join(stage, 'pieces.mjs'), art);
  for (const name of ['app', 'board', 'strip', 'engine']) {
    copyFileSync(`site/${name}.mjs`, join(stage, `${name}.mjs`));
  }
  const js = execFileSync('esbuild', ['app.mjs', '--bundle', '--loader:.wasm=binary', '--minify'],
    { cwd: stage, encoding: 'utf8' });
  const css = execFileSync('esbuild', ['site/page.css', '--bundle', '--minify'], { encoding: 'utf8' });
  const page = readFileSync('site/index.html', 'utf8')
    .replace('/* styles */', () => css)
    .replace('/* script */', () => js);
  writeFileSync('build/site/index.html', page);
  copyFileSync('build/site/index.html', 'build/Rook.html');
  console.log(`Built build/site/index.html (${Buffer.byteLength(page)} bytes)`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
