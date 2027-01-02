// The homepage and the offline file share one board and engine.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { downloadsModule } from './downloads.mjs';
import { buildIdentity } from '../release/identity.mjs';

const { ROOK_WASM_CC, BLOOD_WASM_LD, ROOK_DOWNLOADS_JSON } = process.env;
if (!ROOK_WASM_CC || !BLOOD_WASM_LD) {
  throw Error('Use direnv exec . make web to load Clang and wasm-ld.');
}
const downloads = downloadsModule(ROOK_DOWNLOADS_JSON === undefined
  ? []
  : JSON.parse(readFileSync(ROOK_DOWNLOADS_JSON, 'utf8')));
const noticePath = new URL('../THIRD-PARTY-NOTICES.txt', import.meta.url);
if (!existsSync(noticePath)) {
  throw Error('Missing THIRD-PARTY-NOTICES.txt; the standalone HTML must include the Blood runtime notices.');
}
const notices = readFileSync(noticePath, 'utf8').trimEnd().replace(/-{2,}/g, (hyphens) => [...hyphens].join(' '));
if (!notices) throw Error('THIRD-PARTY-NOTICES.txt must not be empty.');
const license = readFileSync('LICENSE', 'utf8').trimEnd();
if (!license) throw Error('LICENSE must not be empty.');

// Allow for the coaching code, Studio UI upgrades (terrain, check-rays, pill),
// Wave 1/Wave 2 modules (stories, puzzles, endgame dojo, opening plans, drills,
// storytelling, profile, etudes, variants, packs), download metadata, and LLVM
// size differences across hosts. Exact built byte sizes are verified at build time.
const MAX_WASM_BYTES = 640 * 1024;
const MAX_HTML_BYTES = 720 * 1024;

// Keep the Mac UI and its native FFI out of the freestanding Wasm package.
const stage = mkdtempSync(join(tmpdir(), 'rook-web-'));
function stageSources(paths) {
  for (const source of paths) {
    mkdirSync(join(stage, dirname(source)), { recursive: true });
    copyFileSync(source, join(stage, source));
  }
}

try {
  stageSources([
    'chess/layout.blood', 'chess/bitboard.blood', 'chess/tt.blood', 'chess/openings.blood',
    'chess/position.blood', 'chess/notation.blood',
    'chess/endgame.blood', 'chess/endgame_dojo.blood', 'chess/evaluation.blood', 'chess/engine.blood',
    'chess/interchange.blood', 'chess/coach.blood', 'chess/stories.blood', 'chess/storytelling.blood',
    'chess/puzzles.blood', 'chess/plans.blood', 'chess/etudes.blood', 'chess/variants.blood',
    'chess/packs.blood', 'play/library.blood', 'play/drills.blood', 'play/profile.blood',
    'play/session.blood', 'play/input.blood', 'play/grid.blood', 'play/commands.blood',
    'play/resume.blood',
  ]);
  copyFileSync('web/bridge.blood.in', join(stage, 'bridge.blood'));
  writeFileSync(join(stage, 'package.blood'), `Package {
    name: "rook"
    ffi: Ffi { symbols: ["rook_*"] }
  }\n`);
  const target = { cwd: stage, env: { ...process.env, BLOOD_CC: ROOK_WASM_CC }, stdio: 'inherit' };
  execFileSync('blood', ['check'], target);
  execFileSync('blood', ['lint'], target);
  execFileSync('blood', ['build', 'rook', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown',
    '--opt', 'z', '--lto', 'full', '-o', 'linked.wasm'], target);
  // Type-check the whole bridge, but don't ship experimental tools with no
  // browser controls. Keep new exports by default, including runtime helpers.
  const deferred = new Set([
    'rook_blind_tactic', 'rook_cct_radar', 'rook_knight_maze', 'rook_coord_prompt',
    'rook_variant_start', 'rook_fog_mask', 'rook_handicap_start', 'rook_short_game_start',
    'rook_validate_setup', 'rook_pack_inspect', 'rook_profile_summary', 'rook_harvest_triumphs',
    'rook_gut_check', 'rook_story_arc',
  ]);
  const linked = new WebAssembly.Module(readFileSync(join(stage, 'linked.wasm')));
  const graph = WebAssembly.Module.exports(linked).map(({ name }) =>
    deferred.has(name) ? { name, export: name } : { name, export: name, root: true });
  writeFileSync(join(stage, 'exports.json'), JSON.stringify(graph));
  // Blood strips the target-features section. Declare the instructions it uses.
  const features = ['--enable-bulk-memory', '--enable-sign-ext', '--enable-simd', '--enable-nontrapping-float-to-int'];
  execFileSync('wasm-metadce', ['linked.wasm', ...features, '-f', 'exports.json', '-o', 'browser.wasm'], { cwd: stage });
  execFileSync('wasm-opt', ['browser.wasm', ...features, '-Oz', '--merge-similar-functions',
    '--reorder-functions', '--converge', '-o', 'rook.wasm'], { cwd: stage, stdio: 'inherit' });
  mkdirSync('build/site', { recursive: true });
  copyFileSync(join(stage, 'rook.wasm'), 'build/rook.wasm');
  const wasmBytes = statSync('build/rook.wasm').size;
  console.log(`Built build/rook.wasm (${wasmBytes} bytes / ${MAX_WASM_BYTES} max)`);
  if (wasmBytes > MAX_WASM_BYTES) {
    throw Error(`build/rook.wasm exceeds byte budget: ${wasmBytes} > ${MAX_WASM_BYTES}`);
  }
  // Reuse the engine sources with the native compiler, without desktop UI or GPU libraries.
  rmSync(join(stage, 'bridge.blood'));
  stageSources(['art/graphite.blood', 'art/sets.blood', 'web/art.blood']);
  writeFileSync(join(stage, 'package.blood'), 'Package { name: "rook", caps: [.Stdio] }\n');
  const art = execFileSync('blood', ['run', 'rook.art.main', '--release'], { cwd: stage });
  writeFileSync(join(stage, 'pieces.mjs'), art);
  writeFileSync(join(stage, 'downloads.mjs'), downloads);
  for (const name of ['app', 'board', 'strip', 'engine', 'platform', 'study']) {
    copyFileSync(`site/${name}.mjs`, join(stage, `${name}.mjs`));
  }
  writeFileSync(join(stage, 'rook.wasm.gz'), gzipSync(readFileSync(join(stage, 'rook.wasm')), { level: 9 }));
  const js = execFileSync('esbuild', ['app.mjs', '--bundle', '--loader:.gz=binary', '--minify'],
    { cwd: stage, encoding: 'utf8' });
  const css = execFileSync('esbuild', ['site/page.css', '--bundle', '--minify'], { encoding: 'utf8' });
  const stamp = process.env.GITHUB_SHA ? `<!-- ${buildIdentity(process.env.GITHUB_SHA)} -->\n` : '';
  const page = readFileSync('site/index.html', 'utf8')
    .replace('/* styles */', () => css)
    .replace('/* script */', () => js)
    .concat(`\n${stamp}<!--\n${license}\n\n${notices}\n-->\n`);
  writeFileSync('build/site/play.html', page);
  copyFileSync('build/site/play.html', 'build/Rook.html');
  const htmlBytes = statSync('build/Rook.html').size;
  console.log(`Built build/site/play.html (${Buffer.byteLength(page)} bytes)`);
  console.log(`Built build/Rook.html (${htmlBytes} bytes / ${MAX_HTML_BYTES} max)`);
  if (htmlBytes > MAX_HTML_BYTES) {
    throw Error(`build/Rook.html exceeds byte budget: ${htmlBytes} > ${MAX_HTML_BYTES}`);
  }
  const layout = readFileSync('site/home.html', 'utf8');
  const [intro, details] = layout.split('<!-- board -->');
  if (!details) throw Error('Missing board slot in site/home.html');
  const home = page
    .replace('<!-- homepage head -->', `<link rel="stylesheet" href="home.css">
  <meta property="og:image" content="https://pacomeme.github.io/rook/rook.png">`)
    .replace('<!-- before game -->', () => intro)
    .replace('<!-- after game -->', () => details);
  writeFileSync('build/site/index.html', home);
  for (const name of ['home.css', 'graphite.webp', 'rook.png']) {
    copyFileSync(`site/${name}`, `build/site/${name}`);
  }
  console.log('Built build/site/index.html');
} finally {
  rmSync(stage, { recursive: true, force: true });
}
