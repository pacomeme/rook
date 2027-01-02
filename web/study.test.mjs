// Exercise browser history and review against the same Wasm records used in play.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createEngine, threatPreviewFen } from '../site/engine.mjs';
import { createHistory, createStudy, createDrills, createProfile, createHarvestQueue, postgameMoments, selectPostgameMoment } from '../site/study.mjs';

const bytes = readFileSync('build/rook.wasm');
const mate = '1. f3 e5 2. g4 Qh4# 0-1';

test('coach arrows identify a playable move in the exact position shown', async t => {
  const { game, study } = await tab(t);
  const hint = game.advice(false);
  assert.ok(game.state().legal.some(([a, b]) => a === hint.from && b === hint.to));
  assert.equal(typeof hint.nudge, 'string');
  assert.ok(hint.nudge.length > 0);
  assert.ok(Array.isArray(hint.line) && hint.line.length >= 1);
  assert.deepEqual([hint.line[0].from, hint.line[0].to], [hint.from, hint.to]);
  assert.ok(game.importPgn(mate));
  const result = game.record();
  const tactic = game.advice(true);
  assert.deepEqual([tactic.ply, tactic.from, tactic.to], [3, 3, 39]);
  assert.equal(tactic.nudge, 'Black to move. Can you find checkmate in one?');
  assert.ok(Array.isArray(tactic.line) && tactic.line.length >= 1);
  assert.ok(study.seek(tactic.ply));
  assert.ok(game.move(tactic.from, tactic.to));
  assert.ok(game.state().over);
  assert.ok(study.leave());
  assert.equal(game.record(), result);
});

test('review analysis survives navigating and restoring study records', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn(mate));
  assert.ok(game.reviewStart());
  const total = game.reviewData().total;
  assert.ok(total > 0);
  assert.ok(study.seek(3));
  assert.ok(study.seek(2)); // Reloads the saved review line.
  assert.equal(game.reviewData().total, total);
  assert.notEqual(game.reviewStep(1, 1200), 0);
  assert.ok(study.leave());
  assert.equal(game.reviewData().total, total);
  assert.ok(game.importFen('4k3/8/8/8/8/8/R7/4K2R w - - 0 1'));
  assert.equal(game.reviewData().total, 0);
});

test('quiet adjudicated games retain their result at both the end of review and on return', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn('1. e4 e5 1/2-1/2'));
  const result = game.record();
  const { status } = game.state();
  assert.equal(game.state().over, true);
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(4, 8000), 2);
  assert.deepEqual(postgameMoments(game.reviewData().moments, game.state().moves, null), []);
  assert.ok(study.seek(2));
  assert.equal(game.state().status, status);
  assert.ok(study.seek(0));
  assert.equal(game.state().over, false);
  assert.ok(study.seek(2));
  assert.equal(game.state().status, status);
  assert.ok(study.leave());
  assert.equal(game.record(), result);
});

test('result, chart and notebook skip the opponent’s mistake and the played mate fallback', async t => {
  storage(t);
  const { game } = await tab(t);
  const drills = createDrills(game);
  assert.ok(game.importPgn(mate));
  const final = game.record().replace('|L|A|W|', '|C|A|B|');
  assert.ok(game.loadRecord(final));
  assert.equal(game.state().human, 'black');
  assert.equal(game.state().level, 'Adaptive');
  const beforeMate = game.positionAt(final, 3);
  for (const expectedTitle of ['Allowed mate', 'Mate in one']) {
    if (expectedTitle === 'Mate in one') {
      assert.ok(game.importFen(beforeMate.fen));
      assert.ok(game.move(3, 39));
    }
    const { moves } = game.state();
    assert.ok(game.reviewStart());
    assert.equal(game.reviewStep(8, 8000), 2);
    const { moments } = game.reviewData();
    assert.equal(moments[0]?.title, expectedTitle);
    assert.deepEqual(postgameMoments(moments, moves, 'black'), []);
    assert.equal(selectPostgameMoment(moments, moves, 'black'), null);
    assert.equal(drills.harvest(game.record(), moves, moments, 'black'), 0);
  }
});

test('the result prioritizes a human turning point, with a save only as a fallback', () => {
  const moves = ['12... Qf5', '13. f4', '13... Qd3', '14. a3', '14... Qh1#'];
  const local = { ply: 0, kind: 'TurningPoint', winBefore: 90, winAfter: 10 };
  const save = { ply: 1, kind: 'ResourcefulSave' };
  const mistake = { ply: 3, kind: 'TurningPoint', title: 'Allowed mate', winBefore: 30, winAfter: 0 };
  const playedMate = { ply: 4, kind: 'TurningPoint', title: 'Mate in one', winBefore: 80, winAfter: 100 };
  assert.equal(selectPostgameMoment([local, save, mistake, playedMate], moves, 'white')?.moment, mistake);
  assert.equal(selectPostgameMoment([save, playedMate], moves, 'white')?.save, true);
  assert.equal(selectPostgameMoment([local, save], moves, 'black')?.number, '12');
  assert.equal(selectPostgameMoment([playedMate], moves, 'white'), null);
  assert.equal(selectPostgameMoment([playedMate], moves, 'black'), null);
  assert.equal(selectPostgameMoment([{ ...playedMate, title: 'Checkmate' }], moves, 'black'), null);
  assert.equal(selectPostgameMoment([], moves, null), null);
});

test('Black-start review attributes the mistake and played mate to the correct sides', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn('[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 23"]\n\n23... e5 24. g4 Qh4# 0-1'));
  const original = game.record();
  const state = game.state();
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(8, 8000), 2);
  const reviewData = game.reviewData();
  const pick = selectPostgameMoment(reviewData.moments, state.moves, 'white');
  assert.equal(pick?.number, '24');
  assert.equal(selectPostgameMoment(reviewData.moments, state.moves, 'black'), null);
  const profile = createProfile(game);
  for (const human of ['white', 'black']) {
    const record = profile.buildGameRecord({ state: { ...state, human }, reviewData });
    assert.equal(record.blunders, human === 'white' ? 1 : 0);
  }
  assert.ok(study.seek(pick.moment.ply));
  const before = game.record();
  const repeat = game.checkRetry({ from: 54, to: 38 }, pick.moment);
  assert.equal(repeat.accepted, false);
  const preview = game.previewLine([{ from: 54, to: 38 }, repeat.refutation]);
  assert.deepEqual(preview.at(-1).moves, ['24. g4', '24... Qh4#']);
  assert.equal(game.record(), before);
  const alternative = game.checkRetry({ from: 52, to: 44 }, pick.moment);
  assert.equal(alternative.accepted, true);
  assert.equal(alternative.title, 'Strong alternative');
  assert.ok(game.move(52, 44));
  study.advance();
  assert.ok(study.leave());
  assert.equal(game.record(), original);
});

test('retrying the turning point keeps both the timeline and original result recoverable', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn(mate));
  const result = game.record();
  const { moves, status } = game.state();
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(8, 100000), 2);
  const picked = selectPostgameMoment(game.reviewData().moments, moves, 'white');
  assert.equal(picked?.number, '2');
  assert.ok(study.seek(picked.moment.ply));
  const before = game.record();
  assert.equal(game.checkRetry({ from: 54, to: 38 }, picked.moment).accepted, false);
  assert.equal(game.record(), before);
  const { from, to } = picked.moment;
  assert.equal(game.checkRetry({ from, to }, picked.moment).accepted, true);
  assert.ok(game.move(from, to));
  study.advance();
  assert.equal(study.variation, true);
  assert.ok(study.seek(moves.length, true));
  assert.equal(game.state().status, status);
  assert.ok(study.leave());
  assert.equal(game.record(), result);
});

test('rematching before review finishes still saves the mistake without touching the next game', async t => {
  storage(t);
  const { game } = await tab(t);
  const drills = createDrills(game);
  assert.ok(game.importPgn(mate));
  const record = game.record().replace('|L|A|W|', '|C|A|W|');
  assert.ok(game.loadRecord(record));
  const { moves, human } = game.state();
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(1, 8000), 1);
  assert.ok(game.rematch());
  const next = game.record();
  let frames = 0;
  const queue = createHarvestQueue(drills, () => createEngine(bytes), async () => {
    assert.ok(++frames <= 10);
    return true;
  });
  const done = queue(record, moves, human);
  await queue(record, moves, human);
  assert.equal(await done, 1);
  assert.ok(frames >= moves.length);
  assert.deepEqual(drills.entries().map(d => d.playedSan), ['g4']);
  assert.equal(game.record(), next);
  assert.equal(game.reviewData().total, 0);

  // A page teardown between instantiation and the first frame cannot touch
  // the disposed game or record another attempt.
  const probe = await createEngine(bytes);
  const cancel = createHarvestQueue(drills, async () => probe, async () => false);
  assert.equal(await cancel(record, moves, human), 0);
  assert.throws(() => probe.state(), /disposed/);
});

test('retry evaluates legal alternatives without changing the position', async t => {
  const { game } = await tab(t);
  assert.ok(game.importPgn('1. f3 e5 *'));
  const record = game.record();
  const outcome = game.checkRetry({ from: 54, to: 38 }, { from: 52, to: 36 });
  assert.equal(outcome.accepted, false);
  assert.deepEqual(outcome.refutation, { from: 3, to: 39 });
  assert.equal(game.record(), record);
  assert.equal(game.checkRetry({ from: -1, to: 38 }, null), null);
});

test('retry distinguishes promotion choices without committing them', async t => {
  const { game } = await tab(t);
  assert.ok(game.importFen('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'));
  const record = game.record();
  const move = { from: 8, to: 0, promotion: 'N' };
  const result = game.checkRetry(move, move);
  assert.equal(result.title, 'Found the idea');
  assert.equal(result.refutation, null);
  assert.equal(game.checkRetry({ ...move, promotion: 'n' }, move).accepted, true);
  assert.equal(game.checkRetry({ from: 8, to: 0 }, { from: 8, to: 0 }).accepted, true);
  assert.equal(game.record(), record);
});

test('retry rejects missing, malformed and illegal suggestions', async t => {
  const { game } = await tab(t);
  const attempt = { from: 52, to: 36 };
  const record = game.record();
  for (const suggested of [null, {}, { from: -1, to: 36 }, { from: 52, to: 36, promotion: '??' }]) {
    assert.equal(game.checkRetry(attempt, suggested), null);
  }
  assert.equal(game.checkRetry(attempt, { from: 0, to: 0 })?.accepted, false);
  assert.equal(game.checkRetry(attempt, { from: 52, to: 36, promotion: 'X' }), null);
  assert.equal(game.checkRetry({ ...attempt, promotion: '??' }, attempt), null);
  assert.equal(game.checkRetry(attempt, attempt).accepted, true);
  assert.equal(game.record(), record);
});

test('preview accepts rook-target castling but only returns committed plies', async t => {
  const { game } = await tab(t);
  assert.ok(game.importFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'));
  const before = game.fen();
  for (const [rook, king] of [[63, 62], [56, 58]]) {
    const frames = game.previewLine([{ from: 60, to: rook }]);
    assert.equal(frames.length, 1);
    assert.deepEqual(frames[0].last, { from: 60, to: king });
  }
  assert.deepEqual(game.previewLine([{ from: 60, to: 63 }, { from: 4, to: 63 }]), []);
  assert.equal(game.fen(), before);
  assert.ok(game.importFen('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'));
  assert.deepEqual(game.previewLine([{ from: 8, to: 0 }]), []);
  assert.equal(game.previewLine([{ from: 8, to: 0, promotion: 'N' }])[0].cells[0], 'N');
});

test('async hints, blunder guard line, and promotion refutation serialize cleanly via Wasm', async t => {
  const { game } = await tab(t);
  // Book hint finishes synchronously in hintStart.
  assert.equal(game.hintStart(), 2);
  const bookHint = game.hintResult();
  assert.equal(bookHint.title, 'Take the center');
  assert.equal(bookHint.promotion, null);
  assert.match(bookHint.detail, /center/);
  assert.doesNotMatch(bookHint.nudge, /\b[de]4\b/);
  assert.ok(game.state().legal.some(([a, b]) => a === bookHint.from && b === bookHint.to));

  // Non-book middlegame steps across multiple frames via hintStep.
  assert.ok(game.importFen('r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7'));
  let status = game.hintStart();
  let steps = 0;
  while (status === 1 && steps < 32) {
    status = game.hintStep(4096);
    steps++;
  }
  assert.equal(status, 2);
  assert.ok(steps >= 1);
  const deepHint = game.hintResult();
  assert.ok(deepHint && game.state().legal.some(([a, b]) => a === deepHint.from && b === deepHint.to));
  game.hintCancel();
  assert.equal(game.hintResult(), null);

  // The same search must yield to a slow frame and finish with identical
  // advice when the remaining work fits in the next frame.
  assert.equal(game.hintStart(), 1);
  let now = 0;
  const clock = t.mock.method(performance, 'now', () => (now += 4));
  assert.equal(game.hintFrame(), 1);
  assert.equal(clock.mock.callCount(), 2);
  assert.equal(game.hintResult(), null);
  clock.mock.mockImplementation(() => now);
  assert.equal(game.hintFrame(), 2);
  assert.deepEqual(game.hintResult(), deepHint);
  clock.mock.restore();
  game.hintCancel();
  assert.equal(game.hintFrame(), 0);

  // Blunder guard includes verified PV line and promotion refutation when opponent promotes.
  assert.ok(game.importFen('4k3/8/8/8/8/8/R6p/4K3 w - - 0 1'));
  // Ra3?? allows h1=Q+ (55 -> 63, promotion: 'Q') instead of Rxa2/Rh2.
  const warn = game.checkBlunder(48, 40);
  assert.ok(warn);
  assert.ok(Array.isArray(warn.line) && warn.line.length >= 2);
  assert.equal(warn.refutation?.from, 55);
  assert.equal(warn.refutation?.to, 63);
  assert.equal(warn.refutation?.promotion, 'Q');
  assert.deepEqual(warn.line[0], { from: 48, to: 40, promotion: null });
  const before = game.fen();
  const frames = game.previewLine(warn.line);
  assert.equal(frames[1].cells[63], 'q');
  assert.equal(frames[1].check, true);
  assert.match(frames[1].moves[1], /h1=Q\+/);
  assert.deepEqual(game.previewLine([warn.line[0], { from: 55, to: 63 }]), []);
  assert.deepEqual(game.previewLine([warn.line[0], { from: 55, to: 47 }]), []);
  assert.equal(game.fen(), before);
});

test('Sicilian hint teaches central control before revealing the knight move', async t => {
  const { game } = await tab(t);
  assert.ok(game.importPgn('1. e4 c5 *'));
  const hint = game.advice(false);
  assert.deepEqual([hint.from, hint.to], [62, 45]);
  assert.equal(hint.title, 'Develop a knight');
  assert.match(hint.nudge, /g1/);
  assert.doesNotMatch(hint.nudge, /f3/);
  assert.match(hint.detail, /Nf3.*d4.*e5/);
  assert.deepEqual(hint.focal, [35, 28]);
});

async function tab(t) {
  const game = await createEngine(bytes);
  t.after(() => game.dispose());
  return { game, history: createHistory(game), study: createStudy(game) };
}

function storage(t) {
  const data = new Map();
  const store = {
    writable: true,
    get length() { return data.size; },
    key(i) { return [...data.keys()][i] ?? null; },
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) {
      if (!this.writable) throw new DOMException('Storage full', 'QuotaExceededError');
      data.set(key, String(value));
    },
    removeItem(key) { data.delete(key); },
  };
  // Node versions differ in whether the browser storage global already exists.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return store;
}

test('two tabs can advance the same saved position without losing either continuation', async t => {
  storage(t);
  const a = await tab(t);
  const b = await tab(t);
  assert.ok(a.game.importPgn('1. e4 *'));
  a.history.save(a.game.state());
  assert.ok(b.history.resume());
  assert.equal(b.game.record(), a.game.record());
  assert.ok(a.game.move(12, 28)); // e5
  a.history.save(a.game.state());
  assert.ok(b.game.move(10, 26)); // c5
  b.history.save(b.game.state());
  assert.ok(a.game.move(62, 45)); // Nf3
  a.history.save(a.game.state());

  const reader = await tab(t);
  const entries = reader.history.entries();
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.ok(reader.history.load(entry));
    assert.equal(reader.game.record(), entry.ply === 3 ? a.game.record() : b.game.record());
  }
  assert.deepEqual(entries.map(entry => entry.ply).sort(), [2, 3]);
});

test('a failed write keeps the last durable game and a playable in-tab continuation', async t => {
  const store = storage(t);
  const { game, history } = await tab(t);
  assert.ok(game.importPgn('1. e4 *'));
  history.save(game.state());
  const durable = game.record();
  store.writable = false;
  assert.ok(game.move(12, 28));
  history.save(game.state());
  assert.match(history.message, /PGN/);
  const reader = await tab(t);
  assert.ok(reader.history.resume());
  assert.equal(reader.game.record(), durable);
  const pending = history.entries().find(entry => entry.record === game.record());
  assert.ok(pending);
  assert.ok(history.load(pending));
  store.writable = true;
  assert.ok(game.move(62, 45));
  history.save(game.state());
  assert.equal(history.message, '');
  assert.ok(reader.history.entries().some(entry => entry.record === game.record()));
  assert.ok(!history.entries().some(entry => entry.key === pending.key));
});

test('a recovered store saves pending results before clearing the warning', async t => {
  const store = storage(t);
  const { game, history } = await tab(t);
  assert.ok(game.importPgn('1. f3 e5 2. g4 *'));
  history.save(game.state());
  store.writable = false;
  assert.ok(game.move(3, 39));
  history.save(game.state());
  const result = game.record();
  assert.match(history.message, /PGN/);
  store.writable = true;
  history.reset();
  assert.ok(game.importPgn('1. d4 *'));
  history.save(game.state());
  assert.equal(history.message, '');
  const reader = await tab(t);
  const entries = reader.history.entries();
  assert.equal(entries.length, 2);
  assert.ok(entries.some(entry => entry.over && entry.record === result));
});

test('pasted text accepts bare PGN results and FEN with a trailing newline', async t => {
  const { game } = await tab(t);
  const fen = game.fen();
  assert.ok(game.importGame('1/2-1/2'));
  assert.ok(game.state().over);
  assert.ok(game.importGame(`  ${fen}\r\n`));
  assert.equal(game.fen(), fen);
  assert.equal(game.state().over, false);
});

test('practice leaves the original draw offer for the other player', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn('1. e4 e5 *'));
  assert.ok(game.command('More'));
  assert.ok(game.choose(game.state().choices.findIndex(title => title.startsWith('Offer draw'))));
  assert.ok(game.state().offered);
  assert.ok(study.play());
  assert.equal(game.state().offered, false);
  assert.ok(study.leave());
  assert.ok(game.state().offered);
});

test('early declared draws survive study and relaunch from history', async t => {
  storage(t);
  const { game, history, study } = await tab(t);
  assert.ok(game.importPgn('1. e4 1/2-1/2'));
  history.save(game.state());
  const result = game.record();
  assert.ok(study.seek(0));
  assert.ok(study.leave());
  assert.equal(game.record(), result);
  const reader = await tab(t);
  assert.ok(reader.history.load(reader.history.entries()[0]));
  assert.equal(reader.game.record(), result);
});

test('launch migrates a 0.2.0 save once and skips damaged and completed games', async t => {
  const store = storage(t);
  const { game } = await tab(t);
  assert.ok(game.importPgn('1. e4 c5 2. Nf3 *'));
  // Two-player game saved by the published v0.2.0 Rook.html (which defaulted to Normal).
  store.setItem('rook.game', '123/3:Uk9PSwEAAQAAAwA0JAAKGgA+LQCW7Pyb');
  const migrated = await tab(t);
  assert.ok(migrated.history.resume());
  assert.equal(migrated.game.record(), game.record().replace('|L|A|', '|L|N|'));
  assert.equal(migrated.history.entries().length, 1);
  const finished = await tab(t);
  assert.ok(finished.game.importPgn(mate));
  finished.history.save(finished.game.state());
  store.setItem('rook.history.invalid', '{');
  store.setItem('rook.history.damaged', JSON.stringify({
    ...migrated.history.current, date: 8640000000000000, record: 'bad record',
  }));
  const reader = await tab(t);
  assert.ok(reader.history.resume());
  assert.equal(reader.history.current.key, migrated.history.current.key);
  store.removeItem(migrated.history.current.key);
  const fresh = await tab(t);
  assert.equal(fresh.history.resume(), false);
  assert.deepEqual(fresh.game.state().moves, []);
});

test('undoing checkmate preserves the result and resumes the new continuation', async t => {
  storage(t);
  const { game, history } = await tab(t);
  assert.ok(game.importPgn(mate));
  history.save(game.state());
  const result = game.record();
  assert.ok(game.undo());
  history.save(game.state());
  const reader = await tab(t);
  assert.ok(reader.history.resume());
  assert.equal(reader.game.record(), game.record());
  assert.equal(reader.history.entries().length, 2);
  assert.ok(reader.history.load(reader.history.entries().find(entry => entry.over)));
  assert.equal(reader.game.record(), result);
});

test('review retains the tail of each line and returns to the original checkmate', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn(mate));
  const result = game.record();
  const moves = game.state().moves;
  assert.ok(study.seek(3));
  assert.deepEqual(study.moves, moves);
  assert.ok(game.move(1, 18)); // Nc6 instead of Qh4#
  study.advance();
  assert.ok(study.variation);
  assert.equal(study.fork, 3);
  const variation = game.record();
  assert.ok(study.seek(0));
  assert.equal(study.seek(5), false);
  assert.deepEqual(game.state().moves, []);
  assert.ok(study.seek(4));
  assert.equal(game.record(), variation);
  assert.ok(study.seek(study.fork, true));
  assert.equal(study.variation, false);
  assert.deepEqual(study.moves, moves);
  assert.ok(study.leave());
  assert.equal(game.record(), result);
  assert.equal(study.active, false);
});

test('opening practice from review preserves the original game and always seats the player to move', async t => {
  const { game, study } = await tab(t);
  assert.ok(game.importPgn(mate));
  const original = game.record();
  const originalPlan = game.openingPlan();
  assert.ok(study.seek(1));
  const before = game.record();
  assert.equal(study.enterOpening(999, false), false);
  assert.equal(game.record(), before);
  for (const plan of game.openingPlans()) {
    assert.ok(study.enterOpening(plan.index, true), plan.family);
    assert.ok(study.practice);
    assert.equal(game.state().human, game.state().turn);
    assert.equal(game.openingPlan().family, plan.family);
  }
  assert.ok(study.leave());
  assert.equal(game.record(), original);
  assert.deepEqual(game.openingPlan(), originalPlan);
});

test('practice as Black can be reviewed and discarded without changing the saved game', async t => {
  storage(t);
  const { game, history, study } = await tab(t);
  assert.ok(game.importPgn(mate));
  history.save(game.state());
  const original = game.record();
  assert.equal(study.play(), false);
  assert.equal(study.active, false);
  assert.ok(study.seek(1));
  assert.ok(study.play());
  assert.ok(study.practice);
  assert.equal(game.state().human, 'black');
  assert.ok(game.move(10, 26));
  study.advance();
  assert.ok(game.state().bot);
  assert.ok(study.seek(1));
  assert.equal(study.practice, false);
  assert.equal(game.state().bot, false);
  assert.equal(study.moves.at(-1), '1... c5');
  assert.ok(study.leave());
  assert.equal(game.record(), original);
  assert.equal(game.state().over, true);
  assert.deepEqual(history.entries().map(entry => entry.record), [original]);
});

test('mistake notebook harvests human blunders, schedules spaced repetition, and restores live play', async t => {
  const store = storage(t);
  const { game, study } = await tab(t);
  const drills = createDrills(game);

  // Import Fool's Mate and run review to harvest White's 2. g4 blunder.
  assert.ok(game.importPgn(mate));
  const gameRecord = game.record();
  const gameMoves = game.state().moves;
  assert.ok(game.reviewStart());
  let steps = 0;
  while (game.reviewStep(1, 8000) === 1 && steps < 20) steps++;
  const data = game.reviewData();
  assert.equal(data.finished, true);

  const added = drills.harvest(gameRecord, gameMoves, data.moments, 'white', 10000);
  assert.ok(added >= 1);
  assert.equal(drills.counts(10000).total, added);
  assert.equal(drills.counts(10000).due, added);
  const first = drills.practiceQueue(10000, true)[0];
  assert.equal(first.side, 'white');
  assert.equal(first.playedSan, 'g4');
  assert.match(drills.promptDetail(first), /^You played g4 here\./);
  assert.ok(drills.topMotifs(3).length >= 1);

  // Practice the drill via study.enterDrill without losing an active game.
  assert.ok(game.importPgn('1. e4 e5 *'));
  const liveRecord = game.record();
  assert.ok(study.enterDrill(first.fen));
  const wrong = game.checkRetry({ from: 54, to: 38 }, first);
  assert.equal(wrong.accepted, false);
  const solved = game.checkRetry({ from: first.from, to: first.to, promotion: first.promotion }, first);
  assert.equal(solved.accepted, true);
  const res = drills.record(first.id, true, 10000);
  assert.equal(res.box, 1);
  assert.equal(res.interval, '1 day');
  assert.equal(drills.counts(10000).due, added - 1);
  assert.equal(drills.counts(10000 + 86400).due, added);
  assert.ok(study.leave());
  assert.equal(game.record(), liveRecord);

  // Persistence survives reload and ignores corrupt entries.
  store.setItem('rook.drills.v1.corrupt', JSON.stringify({ id: 'corrupt', fen: 'bad' }));
  const reloaded = createDrills(game);
  assert.equal(reloaded.entries().length, added);
  assert.equal(reloaded.entries()[0].box, 1);

  // Removing a drill persists cleanly.
  assert.ok(reloaded.remove(first.id));
  assert.equal(reloaded.entries().length, added - 1);
});

test('threat lens detects tactical threats with legal preview lines and stays quiet when safe', async t => {
  const { game } = await tab(t);
  // Scholar's mate setup: White threatens Qxf7# (31 -> 13).
  assert.ok(game.importPgn('1. e4 e5 2. Qh5 Nc6 3. Bc4 *'));
  const threat = game.threat();
  assert.ok(threat);
  assert.equal(threat.title, 'Mate threat');
  assert.deepEqual([threat.from, threat.to], [31, 13]);
  assert.ok(Array.isArray(threat.line) && threat.line.length >= 1);
  const record = game.record();
  const frames = game.previewLine(threat.line, threatPreviewFen(game.fen()));
  assert.equal(frames.length, threat.line.length);
  assert.equal(frames[0].over, true);
  assert.equal(game.record(), record);

  for (const [fen, title, from, to, promotion] of [
    ['3r2k1/5ppp/8/8/3Q4/8/5PPP/6K1 w - - 0 1', 'Threatens queen', 3, 35, null],
    ['6k1/5ppp/8/8/1n6/8/5PPP/R3K3 w Q - 0 1', 'Fork threat', 33, 50, null],
    ['6k1/5ppp/8/8/8/7P/p3RPP1/6K1 w - - 149 1', 'Promotion threat', 48, 56, 'Q'],
  ]) {
    assert.ok(game.importFen(fen));
    const result = game.threat();
    assert.equal(result?.title, title);
    assert.deepEqual(result.line[0], { from, to, promotion });
    assert.ok(result.line.length <= 4);
    assert.equal(game.previewLine(result.line, threatPreviewFen(game.fen())).length, result.line.length);
    assert.equal(game.fen(), fen);
  }

  // Quiet opening position returns null.
  assert.ok(game.importPgn('1. e4 e5 2. Nf3 Nc6 *'));
  assert.equal(game.threat(), null);

  // Already in check returns null.
  assert.ok(game.importFen('4r1k1/5ppp/8/8/8/8/5PPP/4K3 w - - 0 1'));
  assert.equal(game.threat(), null);

  // Terminal position returns null.
  assert.ok(game.importPgn(mate));
  assert.equal(game.threat(), null);
});

test('reviewData exposes a deterministic 2-sentence game arc on completion', async t => {
  const { game } = await tab(t);
  assert.ok(game.importPgn(mate));
  assert.ok(game.reviewStart());
  assert.equal(game.reviewData().arc, '');
  let steps = 0;
  while (game.reviewStep(1, 4000) === 1 && steps < 20) steps++;
  const data = game.reviewData();
  assert.equal(data.finished, true);
  assert.equal(typeof data.arc, 'string');
  assert.ok(data.arc.length > 20 && data.arc.length <= 150);
  assert.doesNotMatch(data.arc, /\bYou\b/);
  assert.match(data.arc, /\bBlack\b.*move 2|Black won by checkmate/);
  assert.equal(data.arc.split('. ').length, 2);
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(10, 4000), 2);
  assert.equal(game.reviewData().arc, data.arc);

  // Quiet draw arc notes no tactical swings.
  assert.ok(game.importPgn('1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Nf3 Be7 1/2-1/2'));
  assert.ok(game.reviewStart());
  steps = 0;
  while (game.reviewStep(1, 2000) === 1 && steps < 20) steps++;
  const drawData = game.reviewData();
  assert.equal(drawData.finished, true);
  assert.match(drawData.arc, /The game ended in a draw with no clear turning point/);
});

test('review returns comparative reasoning for a positional move', async t => {
  const { game } = await tab(t);
  assert.ok(game.importPgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 O-O 6. g4 d6 7. h3 Be6 *'));
  assert.ok(game.reviewStart());
  assert.equal(game.reviewStep(20, 4000), 2);
  const moment = game.reviewData().moments.find(m => m.ply === 10);
  assert.match(moment?.detail, /^g4 weakens king shelter; Nc3 keeps more pawns/);
  assert.doesNotMatch(moment.nudge, /\b(?:c3|Nc3)\b/);
});

test('enterPgn preserves live game on leave and harvested drills capture Move-Before-Blunder setup', async t => {
  storage(t);
  const { game, study } = await tab(t);
  const drills = createDrills(game);

  // Start a live game, then enter a Master Story via enterPgn and leave -> original live game survives.
  assert.ok(game.importPgn('1. d4 d5 2. c4 *'));
  const liveRecord = game.record();
  const opera = game.storyStudy(0);
  assert.ok(opera && opera.keyPlies.length >= 1);
  assert.ok(study.enterPgn(opera.pgn, opera.keyPlies[0]));
  assert.equal(game.state().moves.length, opera.keyPlies[0]);
  assert.ok(study.leave());
  assert.equal(game.record(), liveRecord);

  // Harvest from Fool's Mate -> White's ply-2 blunder captures ply-1 setupFen & setupMove (1... e5).
  assert.ok(game.importPgn(mate));
  const rec = game.record();
  const moves = game.state().moves;
  assert.ok(game.reviewStart());
  let steps = 0;
  while (game.reviewStep(1, 8000) === 1 && steps < 20) steps++;
  const added = drills.harvest(rec, moves, game.reviewData().moments, 'white', 20000);
  assert.ok(added >= 1);
  const harvested = drills.entries()[0];
  assert.ok(harvested.setupFen.length > 10);
  assert.deepEqual(harvested.setupMove, { from: 12, to: 28, promotion: null });
});
