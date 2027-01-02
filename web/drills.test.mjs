import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createEngine } from '../site/engine.mjs';
import { storedAdaptiveRating } from '../site/platform.mjs';
import { createDrills, createWoodpecker, fsrsNextState, fsrsRetrievability, recordDrillAttempt } from '../site/study.mjs';

test('browser adaptive startup distinguishes a missing setting from zero', () => {
  for (const [saved, expected] of [[null, 500], ['', 500], ['0', 0], ['742', 742], ['1001', 500]]) {
    assert.equal(storedAdaptiveRating(saved, 500), expected, `stored rating ${saved}`);
  }
});

function storage(t) {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = {
    writable: true,
    beforeWrite: null,
    get length() { return data.size; },
    key(i) { return [...data.keys()][i] ?? null; },
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) {
      if (!this.writable) throw new DOMException('Storage full', 'QuotaExceededError');
      const hook = this.beforeWrite;
      this.beforeWrite = null;
      hook?.();
      data.set(key, String(value));
    },
    removeItem(key) {
      if (!this.writable) throw new DOMException('Storage disabled', 'SecurityError');
      data.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return store;
}

const snapshots = [
  { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', board: '......k......ppp' + '.'.repeat(32) + '.....PPP...R..K.', turn: 'white', over: false },
  { fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', board: 'rnbqkbnrpppp.ppp........' + '....p...' + '......P.' + '.....P..' + 'PPPPP..PRNBQKBNR', turn: 'black', over: false },
];
const moments = [
  { ply: 0, kind: 'MissedChance', from: 59, to: 3 },
  { ply: 1, kind: 'TurningPoint', from: 3, to: 39 },
];
// The engine supplies a position; the real notebook owns all persistence.
// Exercise the real staged Wasm scheduler while keeping position fixtures small.
const scheduler = await createEngine(readFileSync('build/rook.wasm'));
const engine = { positionAt: (_record, ply) => snapshots[ply], fsrsSchedule: (...args) => scheduler.fsrsSchedule(...args) };
test.after(() => scheduler.dispose());
const id = i => snapshots[i].fen.split(' ').slice(0, 4).join(' ');

function seed() {
  const drills = createDrills(engine);
  for (const moment of moments) assert.ok(drills.bookmark('record', [], moment, 10));
  return [createDrills(engine), createDrills(engine)];
}

function progress() {
  return createDrills(engine).entries().map(({ id, box, attempts, solved }) => [id, box, attempts, solved]).sort();
}

test('browser drill misses are recorded once even when followed by a solve or reveal', t => {
  storage(t);
  const [drills] = seed();
  for (const [i, completion] of ['solved', 'revealed'].entries()) {
    const session = { hadMiss: false, completed: false, cleanCount: 0 };
    const key = id(i);
    assert.ok(recordDrillAttempt(drills, session, key, 'missed'));
    const recorded = progress().find(([id]) => id === key);
    assert.deepEqual(recorded, [key, 0, 1, 0]);
    assert.equal(session.completed, false);
    assert.equal(recordDrillAttempt(drills, session, key, 'missed'), false);
    assert.equal(recordDrillAttempt(drills, session, key, completion), false);
    assert.deepEqual(progress().find(([id]) => id === key), recorded);
    assert.equal(session.completed, true);
    assert.equal(session.cleanCount, 0);
    assert.equal(session.lastInterval, 'Due again soon');
  }
  const clean = { hadMiss: false, completed: false, cleanCount: 0 };
  assert.ok(recordDrillAttempt(drills, clean, id(0), 'solved'));
  assert.equal(recordDrillAttempt(drills, clean, id(0), 'solved'), false);
  assert.deepEqual(progress().find(([key]) => key === id(0)), [id(0), 1, 2, 1]);
  assert.equal(clean.cleanCount, 1);
  assert.equal(clean.lastInterval, 'Next in 1 day');
});

test('browser solve feedback uses the FSRS interval rather than the box interval', t => {
  storage(t);
  const [drills] = seed();
  const fsrs = { hadMiss: false, completed: false, cleanCount: 0 };
  assert.ok(recordDrillAttempt(drills, fsrs, id(0), 'solved', { fsrs: true }));
  assert.equal(drills.entries().find(d => d.id === id(0)).box, 1);
  assert.equal(fsrs.lastInterval, 'Next in 2d');
});

test('Learn keeps scheduled mistakes playable without counting them as due on return', t => {
  storage(t);
  const [drills] = seed();
  for (const moment of moments) assert.ok(drills.recordGrade(id(moment.ply), 'good', 1000));
  const reopened = createDrills(engine);
  assert.deepEqual(reopened.counts(1001), { total: 2, due: 0, mastered: 0 });
  assert.deepEqual(reopened.dailyBreath(1001), []);
  const saved = reopened.practiceQueue(1001, true);
  assert.deepEqual(saved.map(d => d.id).sort(), [id(0), id(1)].sort());
  for (const drill of saved) {
    assert.match(reopened.statusLabel(drill, 1001), /^In /);
    assert.equal(reopened.statusLabel(drill, drill.due), 'Due now');
  }
  assert.equal(reopened.dailyBreath(saved[0].due).length, 2);
});

test('two preloaded tabs retain progress on different drills', t => {
  storage(t);
  const [a, b] = seed();
  assert.equal(a.entries().length, 2);
  assert.equal(b.entries().length, 2);
  assert.equal(a.record(id(0), true, 20).box, 1);
  assert.equal(b.record(id(1), true, 30).box, 1);
  assert.deepEqual(progress(), [[id(0), 1, 1, 1], [id(1), 1, 1, 1]].sort());
});

test('interleaved writes on different drills cannot replace each other', t => {
  const store = storage(t);
  const [a, b] = seed();
  a.entries();
  b.entries();
  store.beforeWrite = () => assert.equal(b.record(id(1), true, 30).box, 1);
  assert.equal(a.record(id(0), true, 20).box, 1);
  assert.deepEqual(progress(), [[id(0), 1, 1, 1], [id(1), 1, 1, 1]].sort());
});

test('another tab cannot resurrect a removed drill by practicing a different one', t => {
  storage(t);
  const [a, b] = seed();
  a.entries();
  b.entries();
  assert.ok(a.remove(id(0)));
  assert.equal(b.record(id(1), true, 30).box, 1);
  assert.deepEqual(progress(), [[id(1), 1, 1, 1]]);
});

test('sequential practice of the same drill uses the latest progress', t => {
  storage(t);
  const [a, b] = seed();
  a.entries();
  b.entries();
  assert.equal(a.record(id(0), true, 20).box, 1);
  assert.equal(b.record(id(0), true, 30).box, 2);
  assert.deepEqual(progress(), [[id(0), 2, 2, 2], [id(1), 0, 0, 0]].sort());
});

test('failed writes remain available locally and can be retried without replacing other drills', t => {
  const store = storage(t);
  const [a, b] = seed();
  store.writable = false;
  assert.equal(a.record(id(0), true, 20).box, 1);
  assert.match(a.message, /only be kept in this tab/);
  assert.equal(a.entries().find(d => d.id === id(0)).box, 1);
  store.writable = true;
  assert.equal(b.record(id(1), true, 30).box, 1);
  assert.equal(a.record(id(0), true, 40).box, 2);
  assert.equal(a.message, '');
  assert.deepEqual(progress(), [[id(0), 2, 2, 2], [id(1), 1, 1, 1]].sort());
});

test('removal in unavailable storage stays local and is retried on the next save', t => {
  const store = storage(t);
  const [a, b] = seed();
  store.writable = false;
  assert.ok(a.remove(id(0)));
  assert.match(a.message, /only be kept in this tab/);
  assert.deepEqual(a.entries().map(d => d.id), [id(1)]);
  store.writable = true;
  assert.equal(b.record(id(1), true, 30).box, 1);
  assert.equal(a.record(id(1), true, 40).box, 2);
  assert.deepEqual(progress(), [[id(1), 2, 2, 2]]);
});

test('concurrent additions keep the 120-drill limit', t => {
  const store = storage(t);
  // Distinct snapshots stand in for distinct positions supplied by the engine.
  const source = { positionAt: record => ({
    ...snapshots[0],
    fen: record,
    board: record.split(' ')[0].replaceAll('/', '').replace(/[1-8]/g, n => '.'.repeat(Number(n))),
  }) };
  const a = createDrills(source);
  const b = createDrills(source);
  // Generate distinct placement strings for the storage-limit test.
  const fen = i => {
    const king = i % 8;
    const rook = 8 + Math.floor(i / 8);
    const ranks = Array.from({ length: 8 }, (_, rank) => {
      const chars = Array.from({ length: 8 }, (_, file) => {
        const square = rank * 8 + file;
        return square === king ? 'k' : square === rook ? 'R' : square === 63 ? 'K' : '1';
      }).join('');
      return chars.replace(/1+/g, run => String(run.length));
    });
    return ranks.join('/') + ' w - - 0 1';
  };
  for (let i = 0; i < 120; i++) assert.ok(a.bookmark(fen(i), [], moments[0], i));
  assert.equal(a.counts().total, 120);
  store.beforeWrite = () => assert.ok(b.bookmark(fen(120), [], moments[0], 120));
  assert.ok(a.bookmark(fen(121), [], moments[0], 121));
  const reloaded = createDrills(source);
  assert.equal(reloaded.counts().total, 120);
  assert.ok(reloaded.has(fen(120)));
  assert.ok(reloaded.has(fen(121)));
});

test('notebooks from the earlier preview are preserved without resurrecting removed drills', t => {
  const store = storage(t);
  const entries = snapshots.map((snap, i) => ({
    id: id(i), fen: snap.fen, board: snap.board, side: snap.turn,
    from: moments[i].from, to: moments[i].to, box: 1, attempts: 1,
    solved: 1, created: 10, due: 86410,
  }));
  store.setItem('rook.drills.v1', JSON.stringify([...entries, { id: 'corrupt' }]));
  const a = createDrills(engine);
  assert.deepEqual(progress(), [[id(0), 1, 1, 1], [id(1), 1, 1, 1]].sort());
  assert.ok(a.remove(id(0)));
  assert.deepEqual(progress(), [[id(1), 1, 1, 1]]);
});

test('FSRS-6 recordGrade, Calm Daily Breath interleaving, and Woodpecker cycles work', t => {
  storage(t);
  const [drills] = seed();
  const rGood = drills.recordGrade(id(0), 'good', 1000);
  assert.ok(rGood);
  assert.ok(rGood.stability > 2.0);
  assert.ok(rGood.intervalSec > 86400);
  assert.equal(rGood.interval, '2d');
  assert.equal(drills.statusLabel(rGood.drill, 1000), 'In 2d');
  assert.equal(rGood.drill.attempts, 1);
  assert.equal(rGood.drill.solved, 1);

  const rAgain = drills.recordGrade(id(1), 'again', 1000);
  assert.ok(rAgain);
  assert.equal(rAgain.box, 0);
  assert.equal(rAgain.intervalSec, 0);
  assert.ok(rAgain.stability < 1.0);

  // At t=1000, only id(1) is due; at far future both are due and interleaved (MissedChance + TurningPoint)
  const dueNow = drills.dailyBreath(1000, 12);
  assert.deepEqual(dueNow.map(d => d.id), [id(1)]);
  const dueLater = drills.dailyBreath(1000 + 10 * 86400, 12);
  assert.equal(dueLater.length, 2);
  assert.equal(dueLater[0].kind, 'MissedChance');
  assert.equal(dueLater[1].kind, 'TurningPoint');

  // Verify 'hard' and 'easy' grades map strictly without double-normalization
  const rHard = drills.recordGrade(id(0), 'hard', 1000 + 3 * 86400);
  assert.ok(rHard && rHard.intervalSec > 0);
  const rEasy = drills.recordGrade(id(0), 'easy', 1000 + 10 * 86400);
  assert.ok(rEasy && rEasy.stability > rHard.stability);

  // FSRS retrievability decays monotonically with elapsed days
  const r0 = fsrsRetrievability(5, 0);
  const r5 = fsrsRetrievability(5, 5);
  assert.equal(r0, 1);
  assert.ok(r5 > 0.8 && r5 < 1);
  const next = fsrsNextState(5, 5, 5, 'easy', false);
  assert.ok(next.stability > 5);

  // Woodpecker cycle tracks elapsed time and halves target on next cycle
  const wp = createWoodpecker([id(0), id(1)]);
  assert.equal(wp.cycle, 1);
  assert.equal(wp.currentId(), id(0));
  assert.equal(wp.advance(12, true), false);
  assert.equal(wp.currentId(), id(1));
  assert.equal(wp.advance(8, true), true);
  assert.equal(wp.cycle, 2);
  assert.equal(wp.prevCycleSec, 20);
  assert.equal(wp.targetSec(), 10);
});

test('Wasm FSRS preserves precision and native grade vectors', t => {
  storage(t);
  const expected = [
    [0.9441362245722995, 8.059420207038135, 0],
    [17.07922715714461, 6.089876769624568, 1475645],
    [36.723423808256904, 4.120333332211, 3172904],
    [85.21969661115915, 2.1507898947974318, 7362982],
  ];
  for (let grade = 0; grade < 4; grade++) {
    const result = scheduler.fsrsSchedule(2.3065123456789, 4.123456789, 1234567.125, grade);
    assert.ok(Math.abs(result.stability - expected[grade][0]) < 1e-12);
    assert.ok(Math.abs(result.difficulty - expected[grade][1]) < 1e-12);
    assert.equal(result.intervalSec, expected[grade][2]);
    const first = scheduler.fsrsSchedule(0, 5, 0, grade, true);
    assert.equal(first.stability, [0.212, 1.2931, 2.3065, 8.2956][grade]);
  }
  assert.notDeepEqual(scheduler.fsrsSchedule(2.3065123456789, 4.123456789, 12345.125, 2),
    scheduler.fsrsSchedule(2.31, 4.12, 12345, 2));
});

test('FSRS engine still accepts numeric strings without rounding them', () => {
  assert.deepEqual(scheduler.fsrsSchedule('2.3065', '4.12', '12345.125', '2'),
    scheduler.fsrsSchedule(2.3065, 4.12, 12345.125, 2));
});

test('FSRS Wasm export returns usable defaults for non-finite state', async () => {
  // Direct callers of the export can now pass values that the old u32 ABI could not.
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(readFileSync('build/rook.wasm'));
  wasm.__wasm_call_ctors?.();
  const pointer = wasm.blood_alloc(160, 16);
  assert.ok(pointer);
  try {
    const size = wasm.rook_fsrs_schedule(NaN, Infinity, NaN, 2, false, pointer, 160);
    assert.ok(size > 0 && size <= 160);
    const actual = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, pointer, size)));
    assert.deepEqual(actual, scheduler.fsrsSchedule(0, 5, 0, 2));
  } finally {
    wasm.blood_free(pointer, 160);
  }
});

test('persisted missing and future review times use zero elapsed for every grade', t => {
  const store = storage(t);
  const [drills] = seed();
  const key = 'rook.drills.v1.' + id(0);
  for (const lastReview of [undefined, 2000, 999]) {
    for (let grade = 0; grade < 4; grade++) {
      const saved = JSON.parse(store.getItem(key));
      Object.assign(saved, { stability: 2.3065123456789, difficulty: 4.123456789, attempts: 1, solved: 1, created: 10, lastReview });
      store.setItem(key, JSON.stringify(saved));
      const elapsed = lastReview === 999 ? 1 : 0;
      const expected = scheduler.fsrsSchedule(saved.stability, saved.difficulty, elapsed, grade);
      const actual = drills.recordGrade(id(0), grade, 1000);
      assert.equal(actual.stability, expected.stability);
      assert.equal(actual.difficulty, expected.difficulty);
      assert.equal(actual.intervalSec, expected.intervalSec);
      assert.equal(actual.drill.due, 1000 + expected.intervalSec);
      assert.equal(actual.box, grade === 0 ? 0 : expected.box);
      assert.equal(actual.drill.solved, grade === 0 ? 1 : 2);
    }
  }
});

test('grading a legacy saved drill uses its box stability and persists the precise new state', t => {
  const store = storage(t);
  const [drills] = seed();
  const key = 'rook.drills.v1.' + id(0);
  const saved = JSON.parse(store.getItem(key));
  Object.assign(saved, { box: 2, attempts: 2, solved: 2, due: 259210 });
  delete saved.stability;
  delete saved.difficulty;
  delete saved.lastReview;
  store.setItem(key, JSON.stringify(saved));
  const expected = scheduler.fsrsSchedule(3, 5, 0, 3);
  const result = drills.recordGrade(id(0), 'easy', 500000);
  const reopened = createDrills(engine).entries().find(d => d.id === id(0));
  assert.deepEqual(reopened, result.drill);
  assert.equal(reopened.stability, expected.stability);
  assert.equal(reopened.difficulty, expected.difficulty);
  assert.equal(reopened.due, 500000 + expected.intervalSec);
});

test('Leitner attempts update shared FSRS history without changing box scheduling', t => {
  storage(t);
  const [drills] = seed();
  const first = drills.record(id(0), true, 1000);
  const expected = scheduler.fsrsSchedule(0, 5, 0, 2, true);
  assert.equal(first.drill.stability, expected.stability);
  assert.equal(first.drill.difficulty, expected.difficulty);
  assert.equal(first.drill.due, 1000 + 86400);
  const session = { hadMiss: false, completed: false, cleanCount: 0 };
  assert.ok(recordDrillAttempt(drills, session, id(0), 'missed', { fsrs: true }));
  const missed = drills.entries().find(d => d.id === id(0));
  assert.equal(missed.attempts, 2);
  assert.equal(recordDrillAttempt(drills, session, id(0), 'revealed', { fsrs: true }), false);
  assert.equal(drills.entries().find(d => d.id === id(0)).attempts, 2);
});
