// Compare release Wasm builds on identical game imports, snapshots and hint searches.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine } from '../site/engine.mjs';

const paths = process.argv.slice(2);
if (!paths.length) paths.push('build/rook.wasm');
const games = [];
const tactical = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';

function fixture(game) {
  assert.ok(game.importPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *'));
  let seed = 42;
  for (let ply = 10; ply < 100; ply++) {
    const { legal, cells } = game.state();
    assert.ok(legal.length, `game ended at ply ${ply}`);
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const [from, to] = legal[Math.floor(seed * legal.length / 2 ** 32)];
    const promotes = cells[from].toUpperCase() === 'P' && (to < 8 || to >= 56);
    assert.ok(game.move(from, to, promotes ? 'q' : ''));
  }
  return game.pgn();
}

function measure(times, run) {
  const start = performance.now();
  for (let i = 0; i < times; i++) run();
  return (performance.now() - start) / times;
}

function sample(game, pgn) {
  const load = measure(10, () => assert.ok(game.importPgn(pgn)));
  assert.equal(game.pgn(), pgn);
  const snapshot = measure(500, () => assert.equal(game.state().moves.length, 100));
  const state = game.state();
  assert.ok(game.importFen(tactical));
  const hint = measure(2, () => {
    let status = game.hintStart();
    for (let i = 0; i < 9 && status === 1; i++) status = game.hintStep(4096);
    assert.equal(status, 2);
  });
  const advice = game.hintResult();
  assert.ok(advice);
  let status = game.hintStart();
  let frames = 0;
  for (; frames < 72 && status === 1; frames++) status = game.hintFrame();
  assert.equal(status, 2);
  assert.deepEqual(game.hintResult(), advice);
  return { times: { load, snapshot, hint }, frames, state, advice };
}

try {
  for (const path of paths) games.push({ path, game: await createEngine(readFileSync(path)), runs: [] });
  const pgn = fixture(games[0].game);
  const expected = sample(games[0].game, pgn);
  for (let round = 0; round < 8; round++) {
    for (const entry of games) {
      const result = sample(entry.game, pgn);
      assert.deepEqual(result.state, expected.state);
      assert.deepEqual(result.advice, expected.advice);
      if (round) entry.runs.push(result);
    }
    games.reverse();
  }
  for (const { path, runs } of games) {
    for (const key of Object.keys(expected.times)) {
      const sorted = runs.map(run => run.times[key]).sort((a, b) => a - b);
      console.log(`${path} ${key} ms: ${sorted[3].toFixed(4)} median [${sorted[0].toFixed(4)}, ${sorted[6].toFixed(4)}]`);
    }
    console.log(`${path} hint frames after start (4 ms slices): ${runs.map(run => run.frames).join(', ')}`);
  }
} finally {
  for (const { game } of games) game.dispose();
}
