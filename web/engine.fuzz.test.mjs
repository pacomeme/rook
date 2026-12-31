// Drive the production browser API with seeded actions and check every transition.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspect } from 'node:util';
import { createEngine } from '../site/engine.mjs';

const bytes = readFileSync('build/rook.wasm');
const defaultSeeds = [0, 1, 42, 137, 0x12345678, 0x9e3779b9, 0xdeadbeee, 0xffffffff];
const uint32 = 2 ** 32;
const pastSearchDeadlineMs = 1200; // Hard allows one second.
const promotionKinds = { Queen: 'q', Rook: 'r', Bishop: 'b', Knight: 'n' };

function readInteger(name, value, min, max) {
  const number = Number(value);
  assert.ok(/^(?:\d+|0x[\da-f]+)$/i.test(value) && Number.isInteger(number)
    && number >= min && number <= max, `${name} must be an integer from ${min} to ${max}`);
  return number;
}

function randomFrom(seed) {
  let state = seed;
  return size => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    // Use the high bits even when picking from a short, power-of-two list.
    return Math.floor(state / uint32 * size);
  };
}

function promotionAt(state, from, to) {
  return (state.cells[from] === 'P' && to < 8) || (state.cells[from] === 'p' && to >= 56);
}

function positionOf({ status, panel, choices, cursor, promotion, ...position }) {
  // Opening a menu can change the bot status text without touching the game.
  return position;
}

async function exercise(t, replay, run) {
  const game = await createEngine(bytes);
  t.after(() => game.dispose());
  // One 64-node batch per step, unless the logical jump expires the search first.
  let now = 0;
  t.mock.method(performance, 'now', () => {
    const sample = now;
    now += 4;
    return sample;
  });
  let state = game.state();
  let prefix = [state];
  let pendingPromotion = null;
  const trace = [];

  function call(method, args = [], elapsed = 0) {
    const entry = trace.length;
    const clock = method === 'step' ? ` [+${elapsed}ms]` : '';
    trace.push(`${method}(${args.map(value => inspect(value)).join(', ')})${clock}`);
    now += elapsed;
    const result = game[method](...args);
    trace[entry] += ` -> ${result}`;
    state = game.state();
    return result;
  }

  function indexOf(choice) {
    const index = state.choices.indexOf(choice);
    assert.ok(index >= 0, `Missing choice ${choice} in ${inspect(state.choices)}`);
    return index;
  }

  function commit(before, from, to, promotion) {
    assert.equal(state.panel, 'Closed');
    assert.equal(state.promotion, null);
    assert.equal(state.turn, before.turn === 'white' ? 'black' : 'white');
    assert.equal(state.moves.length, before.moves.length + 1);
    assert.deepEqual(state.moves.slice(0, -1), before.moves);
    assert.deepEqual(state.last, { from, to });
    assert.equal(state.cells[from], '');
    let piece = before.cells[from];
    if (promotion) {
      piece = before.turn === 'white' ? promotion.toUpperCase() : promotion.toLowerCase();
      const cells = [...before.cells];
      cells[from] = '';
      cells[to] = piece;
      assert.deepEqual(state.cells, cells);
      assert.match(state.moves.at(-1), new RegExp(`=${piece.toUpperCase()}[+#]?$`));
    }
    assert.equal(state.cells[to], piece);
    prefix.push(state);
  }

  const board = {
    get state() { return state; },

    mode(label) {
      assert.equal(state.moves.length, 0);
      assert.equal(call('command', ['Options']), true);
      assert.equal(call('choose', [indexOf(label)]), true);
      assert.equal(state.level, label === 'Two players' ? 'Local' : label.replace('Computer · ', ''));
      assert.equal(state.panel, 'Closed');
      prefix = [state];
    },

    reject(method, ...args) {
      const before = state;
      assert.equal(call(method, args), false);
      assert.deepEqual(state, before, `Rejected ${method} changed the snapshot`);
    },

    move(from, to, promotion = '') {
      const before = state;
      assert.ok(before.legal.some(([a, b]) => from === a && to === b), `Expected legal move ${from} to ${to}`);
      assert.equal(call('move', promotion ? [from, to, promotion] : [from, to]), true);
      if (promotionAt(before, from, to) && !promotion) {
        pendingPromotion = { before, from, to };
        assert.deepEqual(state, { ...before, panel: 'Promotion', cursor: 0,
          promotion: to, choices: Object.keys(promotionKinds) });
      } else {
        commit(before, from, to, promotion);
      }
    },

    promote(choice) {
      assert.ok(pendingPromotion, 'No promotion is pending');
      const { before, from, to } = pendingPromotion;
      assert.equal(call('choose', [indexOf(choice)]), true);
      commit(before, from, to, promotionKinds[choice]);
      pendingPromotion = null;
    },

    open(command, panel = command) {
      const before = state;
      assert.equal(call('command', [command]), true);
      assert.equal(state.panel, panel);
      assert.deepEqual(positionOf(state), positionOf(before));
    },

    cancel() {
      assert.equal(call('command', ['Cancel']), true);
      pendingPromotion = null;
      assert.deepEqual(state, prefix.at(-1));
    },

    newGame() {
      if (state.moves.length > 0 && !state.over) {
        board.open('New', 'ConfirmNew');
        pendingPromotion = null;
      } else {
        assert.equal(call('command', ['New']), true);
        assert.deepEqual(state, prefix[0]);
        prefix.length = 1;
      }
    },

    restart() {
      assert.equal(state.panel, 'ConfirmNew');
      assert.equal(call('choose', [indexOf('New game')]), true);
      assert.deepEqual(state, prefix[0]);
      prefix.length = 1;
    },

    step(elapsed = 0) {
      const before = state;
      const committed = call('step', [], elapsed);
      if (!before.bot || before.panel !== 'Closed') assert.equal(committed, false);
      if (!committed) {
        assert.deepEqual(state, before, 'A paused or unfinished reply changed the snapshot');
        return false;
      }

      const { from, to } = state.last;
      assert.ok(before.legal.some(([a, b]) => from === a && to === b), `Illegal reply ${from} to ${to}`);
      const promotes = promotionAt(before, from, to);
      const promotion = promotes ? state.cells[to] : '';
      if (promotes) assert.match(promotion, /^[qrbn]$/i);
      commit(before, from, to, promotion);
      return true;
    },

    undo() {
      const { level, moves } = state;
      let keep = Math.max(0, moves.length - 1);
      if (level !== 'Local') keep -= keep % 2;
      assert.equal(call('undo'), moves.length > 0);
      pendingPromotion = null;
      assert.deepEqual(state, prefix[keep], `Undo did not restore the ${keep}-ply prefix`);
      prefix.length = keep + 1;
    },
  };

  function logTrace() {
    t.diagnostic(`Replay: ${replay}`);
    for (const [index, action] of trace.entries()) t.diagnostic(`${index + 1}: ${action}`);
  }

  try {
    run(board);
  } catch (error) {
    logTrace();
    throw error;
  }
  if (process.env.ROOK_FUZZ_TRACE === '1') logTrace();
}

function fixture(name, run) {
  test(name, t => exercise(t, `node --test --test-name-pattern='^${name}$' web/engine.fuzz.test.mjs`, run));
}

fixture('fuzz fixture: cancel and replay both colors of promotion', board => {
  board.mode('Two players');
  const approach = [[48, 32], [15, 31], [32, 24], [31, 39], [24, 16], [39, 47], [16, 9], [47, 54]];
  for (const move of approach) board.move(...move);
  const before = board.state;
  board.reject('move', 9 + uint32, 0);
  board.reject('move', 9, uint32);
  board.reject('move', 9, 0, 'k');
  board.move(9, 0);
  board.reject('move', 9, 0, 'q');
  board.reject('choose', uint32);
  board.reject('choose', board.state.choices.length);
  board.cancel();
  board.move(9, 0);
  board.undo();
  board.move(...approach.at(-1));
  assert.deepEqual(board.state, before);

  for (const [choice, letter] of Object.entries(promotionKinds)) {
    board.move(9, 0);
    board.promote(choice);
    const promoted = board.state;
    board.undo();
    board.move(9, 0, letter.toUpperCase());
    assert.deepEqual(board.state, promoted);
    board.undo();
  }
  board.move(9, 0, 'n');
  board.move(54, 63, 'r');
  const promoted = board.state;
  board.undo();
  board.move(54, 63);
  board.promote('Rook');
  assert.deepEqual(board.state, promoted);
});

fixture('fuzz fixture: undo preserves en passant castling and repetition', board => {
  board.mode('Two players');
  for (const move of [[52, 36], [8, 16], [36, 28], [11, 27]]) board.move(...move);
  board.move(28, 19);
  const captured = board.state;
  assert.equal(captured.cells[27], '');
  board.undo();
  board.move(28, 19);
  assert.deepEqual(board.state, captured);

  for (const move of [[15, 23], [62, 45], [16, 24], [61, 52], [23, 31]]) board.move(...move);
  board.move(60, 62);
  const castled = board.state;
  assert.equal(castled.cells[63], '');
  assert.equal(castled.cells[61], 'R');
  board.undo();
  board.move(60, 62);
  assert.deepEqual(board.state, castled);
  board.newGame();
  board.restart();

  const shuffle = [[62, 45], [6, 21], [45, 62], [21, 6]];
  for (let cycle = 0; cycle < 4; cycle++) {
    for (const move of shuffle) board.move(...move);
  }
  const drawn = board.state;
  assert.equal(drawn.status, 'Draw · Fivefold repetition');
  assert.deepEqual(drawn.legal, []);
  board.reject('move', 52, 36);
  board.undo();
  board.move(...shuffle.at(-1));
  assert.deepEqual(board.state, drawn);
  board.newGame();
  board.undo();
});

fixture('fuzz fixture: interrupt replay and rewind computer replies', board => {
  board.mode('Computer · Hard');
  board.move(52, 36);
  assert.equal(board.step(), false);
  board.reject('move', ...board.state.legal[0]);
  board.open('More');
  board.reject('move', ...board.state.legal[0]);
  assert.equal(board.step(pastSearchDeadlineMs), false);
  board.cancel();
  assert.equal(board.step(), false);
  assert.equal(board.step(pastSearchDeadlineMs), true);
  const replied = board.state;
  assert.equal(replied.turn, 'white');
  assert.equal(replied.moves.length, 2);
  assert.equal(replied.bot, false);
  assert.equal(replied.undo, true);
  board.undo();
  board.move(52, 36);
  assert.equal(board.step(), false);
  assert.equal(board.step(pastSearchDeadlineMs), true);
  assert.equal(board.state.turn, 'white');
  assert.equal(board.state.moves.length, 2);
  assert.equal(board.state.moves[0], replied.moves[0]);
  assert.equal(board.state.bot, false);
  assert.equal(board.state.undo, true);
  assert.equal(board.state.level, 'Hard');

  board.undo();
  board.move(51, 35);
  assert.equal(board.step(), false);
  board.undo();
  board.move(51, 35);
  assert.equal(board.step(), false);
  board.newGame();
  assert.equal(board.step(pastSearchDeadlineMs), false);
  board.restart();
  assert.equal(board.step(pastSearchDeadlineMs), false);
  board.undo();
});

function invalidInput(board, pick) {
  const { legal, choices } = board.state;
  const [from, to] = pick(legal) ?? [52, 36];
  const badSquare = square => pick([-1, 64, NaN, Infinity, 0.5, String(square), null, true, square + uint32]);
  const badPromotion = ['k', 'p', 'Qq', '♞', '\0', true, null, 113];
  if (!promotionAt(board.state, from, to)) badPromotion.push('q');
  pick([
    () => board.reject('move', badSquare(from), to),
    () => board.reject('move', from, badSquare(to)),
    () => board.reject('move', from, to, pick(badPromotion)),
    () => {
      const illegalTargets = Array.from({ length: 64 }, (_, target) => target)
        .filter(target => !legal.some(([a, b]) => a === from && b === target));
      board.reject('move', from, pick(illegalTargets));
    },
    () => board.reject('choose', pick([choices.length, -1, uint32 - 1, uint32, NaN, Infinity, 0.5, '0', null])),
    () => board.reject('command', pick(['new', 'Undo', '', null, 0, ['New']])),
  ])();
}

function rewind(board, replay) {
  const before = board.state;
  board.undo();
  if (replay && before.level === 'Local' && before.panel === 'Closed' && before.last) {
    const { from, to } = before.last;
    const promotion = promotionAt(board.state, from, to) ? before.cells[to] : '';
    board.move(from, to, promotion);
    assert.deepEqual(board.state, before);
  }
}

function playSeed(board, seed, steps) {
  const random = randomFrom(seed);
  const pick = values => values[random(values.length)];
  board.mode(seed % 2 ? pick(['Computer · Easy', 'Computer · Normal', 'Computer · Hard']) : 'Two players');
  for (let step = 0; step < steps; step++) {
    const { bot, panel, legal, moves, over } = board.state;
    const action = random(100);
    // Leave time for longer histories while still interrupting the current action.
    if (action < 18) invalidInput(board, pick);
    else if (action < 24) rewind(board, action < 21);
    else if (panel === 'Promotion') {
      if (action < 50) board.cancel();
      else board.promote(pick(Object.keys(promotionKinds)));
    } else if (panel !== 'Closed') {
      if (action < 40) board.step();
      else if (panel === 'ConfirmNew' && action >= 60) board.restart();
      else board.cancel();
    } else if (over || (action < 29 && moves.length >= 16)) board.newGame();
    else if (action < 32) board.open('More');
    else if (action < 35) board.open('Options');
    else if (bot) {
      if (action < 45) board.reject('move', ...pick(legal));
      else board.step(action < 75 ? 0 : pastSearchDeadlineMs);
    } else if (action < 38) board.step();
    else {
      const [from, to] = pick(legal);
      const promotion = promotionAt(board.state, from, to) ? pick(['', 'q', 'r', 'b', 'n']) : '';
      board.move(from, to, promotion);
    }
  }
}

const { ROOK_FUZZ_SEED, ROOK_FUZZ_STEPS = '160' } = process.env;
const steps = readInteger('ROOK_FUZZ_STEPS', ROOK_FUZZ_STEPS, 1, 10000);
const seeds = ROOK_FUZZ_SEED === undefined
  ? defaultSeeds : [readInteger('ROOK_FUZZ_SEED', ROOK_FUZZ_SEED, 0, uint32 - 1)];

for (const seed of seeds) {
  const replay = `ROOK_FUZZ_SEED=${seed} ROOK_FUZZ_STEPS=${steps} node --test web/engine.fuzz.test.mjs`;
  test(`stateful browser fuzz seed ${seed}`, t => exercise(t, replay, board => playSeed(board, seed, steps)));
}
