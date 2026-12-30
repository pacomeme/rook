import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createEngine } from '../site/engine.mjs';
import { packages } from './downloads.mjs';

const bytes = readFileSync('build/rook.wasm');

async function opening(t, opponent) {
  const game = await createEngine(bytes);
  t.after(() => game.dispose());
  if (opponent) {
    assert.ok(game.command('Options'));
    assert.ok(game.choose(game.state().choices.indexOf(opponent)));
  }
  return game;
}

test('the page contains the tested engine and needs no Wasm imports', () => {
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const page = readFileSync('build/site/play.html', 'utf8');
  assert.ok(page.includes(bytes.toString('base64')));
  assert.ok(page.includes(readFileSync('LICENSE', 'utf8').trim()));
  assert.equal(page, readFileSync('build/Rook.html', 'utf8'));
  assert.doesNotMatch(page, /<script[^>]*\bsrc=|rel="stylesheet"/i);
});

test('Pages links directly to every latest desktop package, even without JavaScript', () => {
  const home = readFileSync('build/site/index.html', 'utf8').split('<script>')[0];
  const prefix = 'https://github.com/pacomeme/rook/releases/latest/download/';
  const links = [...home.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links.filter(url => url.startsWith(prefix)).sort(),
    [...Object.keys(packages), 'manifest.json'].map(name => prefix + name).sort());
  for (const [platform, file] of Object.entries({
    macos: 'Rook-macos-arm64.dmg', windows: 'Rook-windows-x64.exe', linux: 'Rook-linux-x64.AppImage',
  })) {
    const row = home.split(`data-platform="${platform}"`)[1]?.split('</div>')[0];
    assert.equal(row?.match(/href="([^"]+)"/)?.[1], prefix + file);
  }
  assert.ok(!readFileSync('build/Rook.html', 'utf8').includes(prefix));
});

test('Pages offers browser play and desktop builds without an HTML download', () => {
  const home = readFileSync('build/site/index.html', 'utf8');
  assert.ok(home.includes('href="#play"'));
  assert.ok(home.includes('href="#desktop"'));
  for (const file of ['index.html', 'play.html']) {
    assert.ok(!readFileSync(`build/site/${file}`, 'utf8').includes('download="Rook.html"'));
  }
  assert.ok(home.includes(bytes.toString('base64')));
  assert.match(home, /id="board"/);
  assert.doesNotMatch(home, /\{\{\w+\}\}/);
  for (const [, path] of home.split('<script>')[0].matchAll(/\b(?:src|href)="([^"]+)"/g)) {
    if (path.startsWith('https:') || path.startsWith('data:')) continue;
    if (path.startsWith('#')) {
      assert.ok(home.includes(`id="${path.slice(1)}"`), `Missing target ${path}`);
      continue;
    }
    assert.ok(new URL(path, 'https://example.org/rook/').href.startsWith('https://example.org/rook/'), path);
    assert.ok(readFileSync(`build/site/${path}`).length, path);
  }
});

test('each suggested opening plays the advertised move on a fresh board', async t => {
  const home = readFileSync('build/site/index.html', 'utf8');
  const buttons = [...home.matchAll(/data-from="(\d+)" data-to="(\d+)"[^>]*>\s*<code>([^<]+)<\/code>/g)];
  assert.equal(buttons.length, 3);
  for (const [, from, to, notation] of buttons) {
    const game = await opening(t);
    assert.ok(game.move(Number(from), Number(to)));
    assert.deepEqual(game.state().moves, [notation]);
    assert.ok(game.state().bot);
  }
});

test('launch, rejected moves, interrupted reply and restart', async t => {
  const game = await opening(t);
  const start = game.state();
  assert.equal(start.level, 'Normal');
  assert.equal(start.status, 'Your move');
  assert.equal(start.legal.length, 20);
  for (const move of [[52, 28], [12, 28], [52, -1], [52, 64], [52, 36, 'q']]) {
    assert.equal(game.move(...move), false);
  }
  assert.deepEqual(game.state(), start);
  assert.ok(game.move(52, 36));
  assert.equal(game.move(12, 28), false);
  assert.ok(game.command('New'));
  assert.equal(game.state().panel, 'ConfirmNew');
  assert.equal(game.step(), false);
  assert.ok(game.choose(1));
  assert.equal(game.step(), false);
  assert.deepEqual(game.state(), start);
});

for (const level of ['Easy', 'Normal', 'Hard']) {
  test(`${level}: play a legal reply once and undo the pair`, async t => {
    const game = await opening(t, `Computer · ${level}`);
    const before = game.state();
    assert.equal(before.level, level);
    assert.ok(game.move(52, 36));
    const black = game.state();
    assert.ok(black.bot);
    let committed = false;
    for (let i = 0; i < 1024 && !committed; i++) committed = game.step();
    assert.ok(committed);
    assert.equal(game.step(), false);
    const after = game.state();
    assert.ok(black.legal.some(([a, b]) => after.last.from === a && after.last.to === b));
    assert.equal(after.moves.length, 2);
    assert.ok(game.undo());
    assert.deepEqual(game.state(), before);
  });
}

test('a cancelled promotion preserves the board; a knight promotion survives replay', async t => {
  const game = await opening(t, 'Two players');
  for (const move of [[48,32], [15,31], [32,24], [31,39], [24,16], [39,47], [16,9], [47,54]]) {
    assert.ok(game.move(...move));
  }
  const before = game.state();
  assert.ok(game.move(9, 0));
  assert.equal(game.state().promotion, 0);
  assert.deepEqual(game.state().cells, before.cells);
  assert.ok(game.command('Cancel'));
  assert.deepEqual(game.state(), before);
  assert.ok(game.move(9, 0));
  assert.ok(game.choose(game.state().choices.indexOf('Knight')));
  assert.equal(game.state().moves.at(-1), '5. bxa8=N');
  assert.ok(game.move(54, 63, 'r'));
  assert.ok(game.undo());
  assert.equal(game.state().cells[0], 'N');
});

test('both players see the draw offer; acceptance ends play', async t => {
  const game = await opening(t, 'Two players');
  assert.ok(game.move(52, 36));
  assert.ok(game.move(12, 28));
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.indexOf('Offer draw as Black')));
  assert.ok(game.state().offered);
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.indexOf('Accept draw')));
  const result = game.state();
  assert.ok(result.over);
  assert.equal(result.offered, false);
  assert.equal(result.status, 'Draw · Agreement');
  assert.deepEqual(result.legal, []);
});

test('browser moves, notation, pieces and turn match python-chess over 9,801 plies', async t => {
  const game = await opening(t, 'Two players');
  let games = 0;
  let plies = 0;
  for (const line of readFileSync('build/expected.txt', 'utf8').trim().split('\n')) {
    if (line === 'start') {
      assert.ok(game.command('New'));
      if (game.state().panel === 'ConfirmNew') assert.ok(game.choose(1));
      games++;
      continue;
    }
    const [number, san, from, to, promotion, legal, placement, turn] = line.split(' ');
    // The board presents four promotion choices at one legal destination.
    const expected = new Set(legal.split(',').map(m => m.slice(0, m.lastIndexOf(':'))));
    assert.deepEqual(new Set(game.state().legal.map(pair => pair.join(':'))), expected, line);
    assert.ok(game.move(Number(from), Number(to), ['', '', 'n', 'b', 'r', 'q'][promotion]), line);
    const after = game.state();
    assert.equal(after.moves.at(-1), `${number} ${san}`);
    const expectedBoard = placement.replaceAll('/', '').replace(/\d/g, n => '.'.repeat(Number(n)));
    assert.equal(after.cells.map(piece => piece || '.').join(''), expectedBoard);
    assert.equal(after.turn[0], turn);
    plies++;
  }
  assert.equal(games, 50);
  assert.equal(plies, 9801);
});
