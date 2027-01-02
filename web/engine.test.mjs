import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createEngine, unpackEngine } from '../site/engine.mjs';
import { packages } from './downloads.mjs';
import { smoke } from '../release/github.mjs';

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

async function checkEmbeddedEngine(page) {
  const matches = page.match(/H4sIAAAAAAA[A-Za-z0-9+/=]+/g);
  assert.equal(matches?.length, 1, 'expected one gzip-compressed engine');
  const compressed = Buffer.from(matches[0], 'base64');
  assert.deepEqual(Buffer.from(await unpackEngine(compressed)), bytes);
}

test('the page contains the tested engine and needs no Wasm imports', async () => {
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const page = readFileSync('build/site/play.html', 'utf8');
  await checkEmbeddedEngine(page);
  await smoke(page);
  assert.ok(page.includes(readFileSync('LICENSE', 'utf8').trim()));
  assert.equal(page, readFileSync('build/Rook.html', 'utf8'));
  assert.doesNotMatch(page, /<script[^>]*\bsrc=|rel="stylesheet"/i);
});

test('Pages links directly to every latest download, even without JavaScript', () => {
  const home = readFileSync('build/site/index.html', 'utf8').split('<script>')[0];
  const prefix = 'https://github.com/pacomeme/rook/releases/latest/download/';
  const links = [...home.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links.filter(url => url.startsWith(prefix)).sort(),
    [...Object.keys(packages), 'Rook.html', 'manifest.json'].map(name => prefix + name).sort());
  for (const [platform, file] of Object.entries({
    macos: 'Rook-macos-arm64.dmg', windows: 'Rook-windows-x64.exe', linux: 'Rook-linux-x64.AppImage',
  })) {
    const row = home.split(`data-platform="${platform}"`)[1]?.split('</div>')[0];
    assert.equal(row?.match(/href="([^"]+)"/)?.[1], prefix + file);
  }
  assert.ok(!readFileSync('build/Rook.html', 'utf8').includes(prefix));
});

test('Pages offers browser play, desktop builds and a standalone download', async () => {
  const home = readFileSync('build/site/index.html', 'utf8');
  assert.ok(home.includes('href="#play"'));
  assert.ok(home.includes('href="#desktop"'));
  assert.ok(home.includes('href="https://github.com/pacomeme/rook/releases/latest/download/Rook.html"'));
  await checkEmbeddedEngine(home);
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

for (const path of ['build/Rook.html', 'build/site/index.html']) {
  test(`${path} exposes labeled navigation and connects each header dialog`, () => {
    const page = readFileSync(path, 'utf8').split('<script>')[0];
    const header = page.match(/<main><header>([\s\S]*?)<\/header>/)?.[1];
    assert.ok(header, 'missing game header');
    const nav = header.match(/<nav\b[^>]*aria-label="[^"]+"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(nav, 'the game header should have its own navigation landmark');
    const destinations = [...nav.matchAll(/<button\b[^>]*id="([^"]+)"[^>]*aria-controls="([^"]+)"[^>]*>([^<]+)/g)];
    assert.deepEqual(destinations.map(match => match.slice(1)), [
      ['play-nav', 'board', 'Play'],
      ['drills-btn', 'drills', 'Learn'],
      ['games', 'library', 'Games'],
    ]);
    assert.match(page, /<div id="board">/);
    const dialogs = [...header.matchAll(/<button\b[^>]*aria-haspopup="dialog"[^>]*aria-controls="([^"]+)"/g)]
      .map(match => match[1]);
    assert.deepEqual(dialogs.sort(), ['drills', 'instructions', 'library', 'palette', 'shortcuts']);
    for (const id of dialogs) assert.match(page, new RegExp(`<dialog id="${id}" aria-labelledby=`));
  });
}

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
  assert.equal(start.level, 'Adaptive');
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

test('snapshot repetition treats only legal en passant and retained castling rights as distinct', async t => {
  const game = await opening(t, 'Two players');
  const knightCycle = [[62, 45], [6, 21], [45, 62], [21, 6]];
  for (const [backRank, expected] of [['4k1n1', 1], ['k3r1n1', 2]]) {
    assert.ok(game.importFen(`${backRank}/8/8/3pP3/8/8/8/4K1N1 w - d6 0 1`));
    assert.equal(game.state().reps, 1);
    for (const [from, to] of knightCycle) assert.ok(game.move(from, to));
    assert.equal(game.state().reps, expected);
  }

  assert.ok(game.importFen('4k1n1/8/8/8/8/8/8/4K2R w K - 0 1'));
  const rookCycle = [[63, 55], [6, 21], [55, 63], [21, 6]];
  for (const [from, to] of rookCycle) assert.ok(game.move(from, to));
  assert.equal(game.state().reps, 1);
  assert.equal(game.state().quiet, 4);
  for (const [from, to] of rookCycle) assert.ok(game.move(from, to));
  assert.equal(game.state().reps, 2);
});

for (const level of ['Beginner', 'Easy', 'Normal', 'Hard', 'Adaptive']) {
  test(`${level}: play a legal reply once and undo the pair`, async t => {
    const game = await opening(t, `Computer · ${level}`);
    const before = game.state();
    assert.equal(before.level, level);
    assert.ok(game.move(52, 36));
    reply(game);
    assert.ok(game.undo());
    assert.deepEqual(game.state(), before);
  });
}

function reply(game) {
  const before = game.state();
  assert.ok(before.bot);
  let committed = false;
  for (let i = 0; i < 1024 && !committed; i++) committed = game.step();
  assert.ok(committed);
  const after = game.state();
  assert.equal(after.moves.length, before.moves.length + 1);
  assert.ok(before.legal.some(([from, to]) => from === after.last.from && to === after.last.to));
  assert.equal(game.step(), false);
  return after;
}

test('suspending a Hard reply discards its deadline without changing the game', async t => {
  const game = await opening(t, 'Computer · Hard');
  // 1.Nh3 leaves the opening book. A book reply to 1.e4 can finish in one frame.
  assert.ok(game.move(62, 47));
  const before = game.state();
  const saved = game.save();
  const clock = globalThis.performance;
  let now = 100;
  Object.defineProperty(globalThis, 'performance', {
    configurable: true, value: { now: () => (now += 0.1) },
  });
  t.after(() => Object.defineProperty(globalThis, 'performance', { configurable: true, value: clock }));

  // Suspend before any search work, then after one or more frames of search.
  for (const steps of [0, 1, 8]) {
    for (let i = 0; i < steps; i++) assert.equal(game.step(), false);
    game.suspend();
    assert.deepEqual(game.state(), before);
    assert.deepEqual(game.save(), saved);
    now += 60000;
    assert.equal(game.step(), false, 'resume must start a fresh search, not play an expired fallback');
    assert.deepEqual(game.state(), before);
  }
  reply(game);
  assert.ok(game.undo());
  assert.equal(game.state().level, 'Hard');
  assert.equal(game.state().moves.length, 0);
});

test('records and interchange round-trip without replacing a game on bad input', async t => {
  const game = await opening(t, 'Two players');
  assert.ok(game.move(52, 36));
  assert.ok(game.move(12, 28));
  const record = game.record();
  const pgn = game.pgn();
  const fen = game.fen();
  const loaded = await opening(t);
  assert.ok(loaded.loadRecord(record));
  assert.equal(loaded.record(), record);
  assert.deepEqual(loaded.state(), game.state());
  for (const method of ['loadRecord', 'importPgn', 'importFen']) {
    for (const input of ['', 'not a valid game', null, 'x'.repeat(1048577), 'é'.repeat(524289)]) {
      assert.equal(loaded[method](input), false, method);
      assert.equal(loaded.record(), record, `${method} changed the game`);
    }
  }
  assert.ok(loaded.importPgn(pgn));
  assert.equal(loaded.fen(), fen);
  assert.ok(loaded.importFen(fen));
  assert.equal(loaded.fen(), fen);
});

test('analysis truncates locally, practice takes the side to move and rematch resets a finished game', async t => {
  const game = await opening(t, 'Two players');
  assert.ok(game.move(52, 36));
  assert.ok(game.move(12, 28));
  const record = game.record();
  assert.equal(game.seek(3), false);
  assert.equal(game.seek(-1), false);
  assert.equal(game.record(), record);
  assert.ok(game.seek(1));
  assert.equal(game.state().moves.length, 1);
  assert.equal(game.state().level, 'Local');
  assert.ok(game.practice());
  assert.equal(game.state().human, 'black');
  assert.equal(game.state().bot, false);
  assert.equal(game.rematch(), false);
  assert.ok(game.loadRecord(record));
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.indexOf('Offer draw as Black')));
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.indexOf('Accept draw')));
  assert.ok(game.state().over);
  assert.ok(game.rematch());
  assert.equal(game.state().moves.length, 0);
  assert.equal(game.state().over, false);
});

test('advice returns null or structured advice', async t => {
  const game = await opening(t, 'Two players');
  const openingHint = game.advice(false);
  assert.equal(openingHint.ply, 0);
  assert.ok(openingHint.title === 'Opening book' || openingHint.title === 'Develop a piece' || openingHint.title === 'Take the center');
  assert.ok(openingHint.detail.length > 0);
  assert.equal(game.advice(true), null);
  assert.ok(game.importFen('4k3/8/8/8/8/8/4q3/4R1K1 w - - 0 1'));
  const advice = game.advice(false);
  assert.ok(advice);
  assert.equal(typeof advice.ply, 'number');
  assert.equal(typeof advice.title, 'string');
  assert.equal(typeof advice.detail, 'string');
});

test('a Black seat starts with a computer move and undo returns to the Black turn', async t => {
  const game = await opening(t);
  assert.ok(game.command('Options'));
  assert.ok(game.choose(game.state().choices.indexOf('Play as Black…')));
  const start = game.state();
  assert.equal(start.human, 'black');
  assert.equal(start.turn, 'white');
  assert.equal(start.panel, 'Closed');
  assert.ok(start.bot);
  assert.equal(start.undo, false);
  assert.equal(game.move(52, 36), false);

  const before = reply(game);
  assert.equal(before.turn, 'black');
  assert.equal(before.undo, false);
  assert.equal(game.undo(), false, 'Cannot undo the computer’s opening move');
  const [from, to] = before.legal[0];
  assert.ok(game.move(from, to));
  assert.equal(game.state().undo, true);
  const saved = game.save();
  const loaded = await opening(t);
  assert.equal(loaded.restore(saved), true);
  assert.deepEqual(loaded.state(), game.state());
  const after = reply(loaded);
  assert.equal(after.turn, 'black');
  assert.equal(after.undo, true);
  assert.ok(loaded.undo());
  assert.deepEqual(loaded.state(), before);
});

test('the Rook shortcut can recover the difficulty from a saved local game', async t => {
  const game = await opening(t, 'Computer · Hard');
  assert.ok(game.command('Options'));
  assert.ok(game.choose(0));
  const restored = await opening(t);
  assert.ok(restored.loadRecord(game.record()));
  assert.equal(restored.state().level, 'Local');
  assert.equal(restored.state().difficulty, 'Hard');
});

test('play options list all modes and seats, and random always confirms replacing an active game', async t => {
  for (const opponent of ['Two players', 'Computer · Adaptive']) {
    const game = await opening(t, opponent);
    assert.ok(game.command('Options'));
    assert.deepEqual(game.state().choices, [
      'Two players', 'Computer · Adaptive', 'Computer · Beginner', 'Computer · Easy',
      'Computer · Normal', 'Computer · Hard',
      'Style · Balanced', 'Style · Tactician', 'Style · Positional', 'Style · Greedy',
      'Play as White…', 'Random side…', 'Play as Black…', 'New game',
    ]);
    assert.ok(game.choose(10));
    assert.equal(game.state().level, 'Adaptive');
    assert.equal(game.state().human, 'white');
    assert.ok(game.move(52, 36));
    assert.ok(game.command('Options'));
    assert.ok(game.choose(7)); // Style · Tactician preserves position
    assert.equal(game.state().style, 'Tactician');
    assert.equal(game.state().moves.length, 1);
    assert.ok(game.command('Options'));
    assert.ok(game.choose(11));
    assert.equal(game.state().panel, 'ConfirmMode');
    assert.equal(game.state().moves.length, 1);
    assert.ok(game.choose(0));
    assert.equal(game.state().moves.length, 1);
    assert.ok(game.command('Options'));
    assert.ok(game.choose(11));
    assert.ok(game.choose(1));
    const fresh = game.state();
    assert.equal(fresh.level, 'Adaptive');
    assert.ok(['white', 'black'].includes(fresh.human));
    assert.equal(fresh.moves.length, 0);
    assert.equal(fresh.bot, fresh.human === 'black');
    assert.ok(game.command('New'));
    assert.equal(game.state().human, fresh.human);
  }
});

test('versioned save and restore keep difficulty and restart a pending computer reply', async t => {
  const game = await opening(t);
  assert.equal(game.save(), null);
  assert.ok(game.move(52, 36));
  assert.ok(game.command('Options'));
  assert.ok(game.choose(game.state().choices.indexOf('Computer · Hard')));
  const target = game.state();
  const saved = game.save();
  assert.ok(saved instanceof Uint8Array && saved.length <= game.maxSaveBytes);
  assert.deepEqual([...saved.slice(0, 5)], [82, 79, 79, 75, 1]);
  assert.ok(game.command('More'));
  assert.deepEqual(game.save(), saved, 'Menus do not change the save');

  const loaded = await opening(t);
  assert.ok(loaded.move(51, 35));
  loaded.step();
  const before = loaded.state();
  assert.ok(loaded.canRestore(saved));
  assert.deepEqual(loaded.state(), before, 'Probing a save does not replace the board');
  const corrupt = saved.slice();
  corrupt[5] ^= 1;
  for (const bad of [null, saved.subarray(0, -1), corrupt, new Uint8Array(loaded.maxSaveBytes + 1)]) {
    assert.equal(loaded.canRestore(bad), false);
    assert.equal(loaded.restore(bad), false);
    assert.deepEqual(loaded.state(), before, 'Invalid input does not replace the board');
  }
  assert.ok(loaded.restore(saved));
  assert.deepEqual(loaded.state(), target);
  assert.deepEqual(loaded.save(), saved);
  reply(loaded);
  assert.ok(loaded.undo());
  assert.equal(loaded.state().level, 'Hard');
  assert.equal(loaded.save(), null);
});

test('a cancelled promotion preserves the board; a knight promotion survives replay', async t => {
  const game = await opening(t, 'Two players');
  for (const move of [[48,32], [15,31], [32,24], [31,39], [24,16], [39,47], [16,9], [47,54]]) {
    assert.ok(game.move(...move));
  }
  const before = game.state();
  const prePromotion = game.save();
  assert.ok(game.move(9, 0));
  assert.equal(game.state().promotion, 0);
  assert.deepEqual(game.state().cells, before.cells);
  assert.deepEqual(game.save(), prePromotion);
  assert.ok(game.command('Cancel'));
  assert.deepEqual(game.state(), before);
  assert.ok(game.move(9, 0));
  assert.ok(game.choose(game.state().choices.indexOf('Knight')));
  assert.equal(game.state().moves.at(-1), '5. bxa8=N');
  const loaded = await opening(t);
  assert.ok(loaded.restore(game.save()));
  assert.deepEqual(loaded.state(), game.state());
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
  const loaded = await opening(t);
  assert.ok(loaded.restore(game.save()));
  assert.deepEqual(loaded.state(), game.state());
  assert.ok(loaded.command('More'));
  assert.ok(loaded.choose(loaded.state().choices.indexOf('Decline draw')));
  assert.ok(loaded.restore(loaded.save()));
  assert.ok(loaded.command('More'));
  assert.ok(!loaded.state().choices.includes('Offer draw as Black'));
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.indexOf('Accept draw')));
  const result = game.state();
  assert.ok(result.over);
  assert.equal(result.offered, false);
  assert.equal(result.status, 'Draw · Agreement');
  assert.deepEqual(result.legal, []);
  assert.equal(game.save(), null);
});

function oracleBlocks() {
  const path = join(process.env.ROOK_ORACLE_DIR || 'build', 'expected.txt');
  return readFileSync(path, 'utf8').trimEnd().split('\n\n');
}

function oraclePly(game, line, context) {
  const [number, san, from, to, promotion, legal, placement, turn, , , , result] = line.split(' ');
  // The board presents four promotion choices at one legal destination.
  const expected = new Set(legal.split(',').map(m => m.slice(0, m.lastIndexOf(':'))));
  assert.deepEqual(new Set(game.state().legal.map(pair => pair.join(':'))), expected, context);
  assert.ok(game.move(Number(from), Number(to), ['', '', 'n', 'b', 'r', 'q'][promotion]), context);
  const after = game.state();
  assert.equal(after.moves.at(-1), `${number} ${san}`, context);
  const expectedBoard = placement.replaceAll('/', '').replace(/\d/g, n => '.'.repeat(Number(n)));
  assert.equal(after.cells.map(piece => piece || '.').join(''), expectedBoard, context);
  assert.equal(after.turn[0], turn, context);
  return { after, result };
}

test('browser moves, notation, pieces, turn and outcomes match python-chess over 9,801 plies', async t => {
  const game = await opening(t, 'Two players');
  const [corpus] = oracleBlocks();
  let games = 0;
  let plies = 0;
  for (const line of corpus.split('\n')) {
    if (line === 'start') {
      assert.ok(game.command('New'));
      if (game.state().panel === 'ConfirmNew') assert.ok(game.choose(1));
      games++;
      continue;
    }
    const { after, result } = oraclePly(game, line, line);
    oracleOutcome(after, result, line);
    plies++;
  }
  assert.equal(games, 50);
  assert.equal(plies, 9801);
});

const oracleStatuses = {
  threefold_repetition: 'Draw · Threefold repetition',
  fivefold_repetition: 'Draw · Fivefold repetition',
  fifty_moves: 'Draw · 50 moves',
  seventyfive_moves: 'Draw · 75 moves',
  'checkmate:white': 'White wins · Checkmate',
  'checkmate:black': 'Black wins · Checkmate',
  insufficient_material: 'Draw · Dead position',
  stalemate: 'Draw · Stalemate',
};

function oracleOutcome(state, result, context) {
  assert.equal(state.over, result !== 'playing', context);
  if (state.over) {
    assert.equal(state.status, oracleStatuses[result], context);
    assert.deepEqual(state.legal, [], context);
  } else {
    const side = state.turn === 'white' ? 'White' : 'Black';
    assert.equal(state.status, `${side} ${state.check ? 'in check' : 'to move'}`, context);
    assert.ok(state.legal.length > 0, context);
  }
}

function oracleClaim(game, witnesses, context) {
  const before = game.state();
  assert.ok(game.command('More'), context);
  const { choices } = game.state();
  const claims = choices.filter(choice => choice.startsWith('Claim draw'));
  assert.equal(claims.length, 1, context);
  const allowed = witnesses[0] === 'current' ? ['Claim draw'] :
    witnesses.map(witness => `Claim draw with ${witness.split('=')[1]}`);
  assert.ok(allowed.includes(claims[0]), `${context}: expected one of ${allowed}, got ${claims[0]}`);
  assert.ok(game.choose(choices.indexOf(claims[0])), context);
  const after = game.state();
  for (const field of ['cells', 'turn', 'moves', 'last', 'check']) {
    assert.deepEqual(after[field], before[field], `${context}: claim changed ${field}`);
  }
}

test('browser draw scenarios match python-chess', async t => {
  const [, ...blocks] = oracleBlocks();
  const fixtures = [
    ['intended-threefold', 7],
    ['automatic-fivefold', 16],
    ['intended-fifty-at-99', 104],
    ['current-fifty-at-100', 105],
    ['automatic-seventyfive-at-150', 155],
    ['mate-precedes-seventyfive', 155],
  ];
  assert.equal(blocks.length, fixtures.length, 'Incomplete draw oracle');
  for (const [block, [name, plies]] of fixtures.entries()) {
    await t.test(name, async t => {
      const [label, ...lines] = blocks[block].split('\n');
      assert.equal(label, name);
      const game = await opening(t, 'Two players');
      for (const [i, line] of lines.entries()) {
        const [action, expected, ...witnesses] = line.split(' ');
        const context = `${name}, action ${i + 1}: ${action} ${expected}`;
        if (action === 'claim') {
          oracleClaim(game, witnesses, context);
          oracleOutcome(game.state(), expected, context);
        } else {
          const { after, result } = oraclePly(game, line, context);
          oracleOutcome(after, result, context);
        }
      }
      const after = game.state();
      assert.equal(after.moves.length, plies, `${name}: incomplete move line`);
      assert.equal(after.over, true, `${name}: missing final outcome`);
    });
  }
});

test('king-on-rook castling, captured pieces, adaptive rating, and blunder guard work via Wasm', async t => {
  const game = await opening(t, 'Two players');
  assert.ok(game.importFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'));
  // King e1 (60) onto rook h1 (63) castles kingside.
  assert.ok(game.move(60, 63));
  assert.equal(game.state().moves.at(-1), '1. O-O');
  // Black king e8 (4) onto rook a8 (0) castles queenside.
  assert.ok(game.move(4, 0));
  assert.equal(game.state().moves.at(-1), '1... O-O-O');

  // Captured pieces snapshot after 1. e4 d5 2. exd5
  const cap = await opening(t, 'Two players');
  assert.deepEqual(cap.state().captured, { white: '', black: '' });
  assert.ok(cap.move(52, 36));
  assert.ok(cap.move(11, 27));
  assert.ok(cap.move(36, 27));
  assert.deepEqual(cap.state().captured, { white: 'p', black: '' });

  // Adaptive rating clamps to [0, 1000] and survives record reload / save restore.
  assert.equal(cap.setAdaptive(750), 750);
  assert.equal(cap.state().adaptive, 750);
  const rec = cap.record();
  const saved = cap.save();
  assert.ok(cap.loadRecord(rec));
  assert.equal(cap.state().adaptive, 750);
  assert.ok(saved && cap.restore(saved));
  assert.equal(cap.state().adaptive, 750);
  assert.equal(cap.setAdaptive(2000), 1000);

  // Blunder guard flags Fool's Mate and hanging pieces without committing the move.
  const guard = await opening(t, 'Two players');
  assert.ok(guard.move(53, 45)); // f3
  assert.ok(guard.move(12, 28)); // e5
  const warn = guard.checkBlunder(54, 38); // g4?
  assert.ok(warn);
  assert.equal(warn.title, 'Checkmate threat');
  assert.deepEqual(warn.refutation, { from: 3, to: 39 });
  assert.equal(guard.state().moves.length, 2, 'checkBlunder must not mutate position');
  assert.equal(guard.checkBlunder(52, 36), null);

  // hasGuardableBlunder reports whether the human blundered in a computer game.
  const blundered = await opening(t, 'Computer · Easy');
  assert.equal(blundered.hasGuardableBlunder(), false);
  assert.ok(blundered.importPgn('1. f3 e5 2. g4 Qh4# 0-1'));
  // Imported PGN loads as local mode; switching to computer via record preserves moves.
  assert.equal(blundered.hasGuardableBlunder(), false);
  const compRec = blundered.record().replace('|L|', '|C|');
  assert.ok(blundered.loadRecord(compRec));
  assert.equal(blundered.hasGuardableBlunder(), true);
});

test('Chess960 positions and Shredder-FEN castling work via Wasm', async t => {
  const game = await opening(t, 'Two players');
  assert.equal(game.chess960(960), false);
  assert.equal(game.chess960(-1), false);
  assert.ok(game.chess960(518));
  assert.equal(game.fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  assert.ok(game.chess960(0));
  assert.equal(game.fen(), 'bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/BBQNNRKR w HFhf - 0 1');

  // Black rook on g8 attacks g1, so kingside castling onto g1 must be rejected!
  assert.ok(game.importFen('r1k3r1/8/8/8/8/8/8/R1K3R1 w GAga - 0 1'));
  assert.equal(game.move(58, 62), false);
  // Queenside castling (king stays on c1, rook a1->d1) is legal and safe!
  assert.ok(game.move(58, 56));
  assert.equal(game.state().moves.at(-1), '1. O-O-O');
  assert.equal(game.state().cells[58], 'K');
  assert.equal(game.state().cells[59], 'R');

  // With g-file safe, kingside Shredder-FEN castling (c1 king -> g1 rook) works cleanly.
  assert.ok(game.importFen('r1k4r/8/8/8/8/8/8/R1K3R1 w GAha - 0 1'));
  assert.ok(game.move(58, 62));
  assert.equal(game.state().moves.at(-1), '1. O-O');
  assert.equal(game.state().cells[62], 'K');
  assert.equal(game.state().cells[61], 'R');

  // evalWinPct returns a bounded [0, 100] probability for Resistance Mode.
  const winW = game.evalWinPct(true);
  const winB = game.evalWinPct(false);
  assert.ok(winW >= 0 && winW <= 100);
  assert.ok(winB >= 0 && winB <= 100);
  assert.ok(Math.abs((winW + winB) - 100) <= 1);
});

test('review explains the actual variation without changing the board or scoresheet', async t => {
  const game = await opening(t, 'Two players');
  assert.equal(game.explainLastMove(), null);
  assert.ok(game.importPgn('1. f3 e5 2. g4 *'));
  const original = game.record();
  const result = game.explainLastMove();
  assert.equal(result.attemptSan, 'g4');
  assert.deepEqual(result.reply, { from: 3, to: 39, promotion: null });
  assert.equal(game.record(), original);
  assert.equal(game.inspectPiece(39), null);
  assert.ok(game.inspectPiece(3).title);
  assert.ok(game.importFen('7k/P7/8/8/8/8/8/7K w - - 0 1'));
  assert.ok(game.move(8, 0, 'R'));
  assert.equal(game.explainLastMove().attemptSan, 'a8=R+');
});

test('PGN study parsing, Master Stories, and master guess grading work via Wasm', async t => {
  const game = await opening(t, 'Two players');
  const pgn = '[Event "Test Study"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 {Center control [%cal Ge2e4] [%csl Ge4]} e5 (1... c5 {Sicilian}) 2. Nf3 *';
  const studies = game.parseStudy(pgn);
  assert.equal(studies.length, 1);
  const st = studies[0];
  assert.equal(st.event, 'Test Study');
  assert.equal(st.mainLine.length, 3);
  const n0 = st.nodes[st.mainLine[0]];
  assert.equal(n0.san, 'e4');
  assert.equal(n0.comment, 'Center control');
  assert.equal(n0.arrows.length, 1);
  assert.equal(n0.squares.length, 1);
  const n1 = st.nodes[st.mainLine[1]];
  assert.equal(n1.variations.length, 1);
  assert.ok(st.pgn.includes('[%cal Ge2e4]'));

  const stories = game.storiesMeta();
  assert.equal(stories.length, 24);
  assert.equal(new Set(stories.map(s => s.journey)).size, 4);
  for (const story of stories) {
    const study = game.storyStudy(story.index);
    assert.ok(study.keyPlies.length >= 2, story.title);
    for (const ply of study.keyPlies) assert.ok(study.nodes[study.mainLine[ply]], story.title);
  }
  assert.equal(stories[0].title, 'The Opera Game');
  const opera = game.storyStudy(0);
  assert.ok(opera);
  assert.ok(opera.keyPlies.length >= 3);
  assert.equal(game.storyStudy(99), null);

  // Grade exact master move in Opera Game (ply 18: 10. Nxb5 -> c3=42 to b5=25)
  const keyPly = opera.keyPlies[0];
  const keyNode = opera.nodes[opera.mainLine[keyPly]];
  assert.ok(game.importPgn(opera.pgn));
  assert.ok(game.seek(keyPly));
  const res = game.gradeMaster({ from: keyNode.from, to: keyNode.to }, { from: keyNode.from, to: keyNode.to });
  assert.ok(res);
  assert.equal(res.grade, 'Exact');
  assert.equal(res.masterSan, keyNode.san);
});

test('offline puzzles, accuracy streak, FSRS-6 schedule, and FEN transforms work via Wasm', async t => {
  const game = await opening(t, 'Two players');
  const forks = game.puzzlesForMotif('fork', 10);
  assert.ok(forks.length >= 3);
  assert.ok(forks.every(p => p.line.length >= 1 && p.setup && p.fen));

  const p0 = game.streakPuzzle(0, 7);
  const p5 = game.streakPuzzle(5, 7);
  assert.ok(p0 && p5);
  assert.ok(p5.rating >= p0.rating);

  const fsrs = game.fsrsSchedule(0, 5, 0, 2, true);
  assert.ok(fsrs.stability > 0);
  assert.ok(fsrs.difficulty >= 1 && fsrs.difficulty <= 10);
  assert.ok(fsrs.intervalSec > 0);

  const flipped = game.transformFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 1);
  assert.ok(flipped && flipped.includes(' b '));
  const mirrored = game.transformFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 2);
  assert.ok(mirrored && mirrored.startsWith('1k6/'));
  // Castling rights prevent file mirroring
  assert.equal(game.transformFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 2), null);
});

test('Endgame Dojo, Geometry Lens, KPK probe, mirroring, and invariant notes work via Wasm', async t => {
  const game = await opening(t, 'Two players');
  const dojo = game.endgameDojo();
  assert.equal(dojo.length, 16);
  assert.ok(dojo.some(d => d.tier === 'Foundations'));
  assert.ok(dojo.some(d => d.tier === 'Essential'));
  assert.ok(dojo.some(d => d.tier === 'Club'));
  assert.ok(dojo.some(d => d.tier === 'Curiosity'));

  // KPK winning position: White king e4 (36), White pawn e3 (44), Black king e7 (12)
  assert.ok(game.importFen('8/4k3/8/8/4K3/4P3/8/8 w - - 0 1'));
  const lens = game.endgameLens();
  assert.equal(lens.active, true);
  assert.equal(lens.kpkVerdict, 'Win');
  assert.ok(lens.kpkBest);
  assert.ok(lens.keySquares.length > 0);

  const mirrored = game.endgameMirror('8/4k3/8/8/4K3/4P3/8/8 w - - 0 1');
  assert.equal(mirrored, '8/3k4/8/8/3K4/3P4/8/8 w - - 0 1');

  // White king e4 (36) stepping away to f3 (45) vs seizing Ke5 (28) gives an invariant note
  const note = game.endgameNote({ from: 36, to: 45 }, { from: 36, to: 28 });
  assert.ok(note.length > 0);
});

test('Opening Plans, Tabiya sparring, and Opening Checkup work via Wasm', async t => {
  const game = await opening(t, 'Computer · Normal');
  const plans = game.openingPlans();
  assert.equal(plans.length, 24);
  assert.equal(plans[0].family, 'Italian Game');
  assert.ok(plans[0].arrows.length >= 2);

  assert.ok(game.startTabiya(0, true));
  const plan = game.openingPlan();
  assert.ok(plan);
  assert.equal(plan.family, 'Italian Game');

  const checkup = game.openingCheckup();
  assert.ok(checkup);
  assert.ok(checkup.observations.length >= 1);
  assert.ok(checkup.exitNote.length > 0);
});
