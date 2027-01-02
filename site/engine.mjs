import { setFsrsScheduler } from './study.mjs'

// The browser owns scheduling and a scratch buffer. All game state lives in Blood.
const commands = ['More', 'Options', 'New', 'Cancel']
const decoder = new TextDecoder('utf-8', { fatal: true })
const encoder = new TextEncoder()
const maxTextBytes = 1048576
const maxNodesPerFrame = 32768
const hintBatch = 512

// Wasm has no clock. Check between batches, including on slow devices, and
// keep an independent work limit for browsers with coarse timers.
function searchFrame(batchSize, advance) {
  let now = performance.now()
  const until = now + 4
  for (let nodes = 0; nodes < maxNodesPerFrame && now < until; nodes += batchSize) {
    const result = advance(now)
    if (result !== 1) return result
    now = performance.now()
  }
  return 1
}

function isSquare(value) {
  return Number.isInteger(value) && value >= 0 && value < 64
}

export async function unpackEngine(compressed) {
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

export async function createEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes)
  const wasm = instance.exports
  wasm.__wasm_call_ctors?.()
  const game = createGame(wasm)
  setFsrsScheduler((...args) => {
    const scheduler = createGame(wasm)
    try { return scheduler.fsrsSchedule(...args) } finally { scheduler.dispose() }
  })
  return game
}

function createGame(wasm) {
  function allocate(size) {
    const pointer = wasm.blood_alloc(size, 16) >>> 0
    if (!pointer) throw new Error(`Could not allocate ${size} bytes for Rook state`)
    return pointer
  }

  let capacity = 2048
  let buffer = allocate(capacity)
  let handle = wasm.rook_create()
  const maxSaveBytes = wasm.rook_save_limit() >>> 0

  function game() {
    if (handle === null) throw new Error('Rook engine has been disposed')
    return handle
  }

  function reserve(size) {
    if (size <= capacity) return
    const next = Math.max(capacity * 2, size)
    const replacement = allocate(next)
    wasm.blood_free(buffer, capacity)
    buffer = replacement
    capacity = next
  }

  function read(method, limit) {
    const current = game()
    let size = method(current, buffer, capacity) >>> 0
    if (size > limit) throw new Error(`Rook returned ${size} bytes for a ${limit}-byte result`)
    if (size > capacity) {
      reserve(size)
      const written = method(current, buffer, capacity) >>> 0
      if (written !== size) throw new Error(`Rook result changed size from ${size} to ${written}`)
    }
    // Any Wasm allocation can replace the underlying ArrayBuffer.
    return new Uint8Array(wasm.memory.buffer, buffer, size)
  }

  function readWithInput(input, call, limit) {
    const data = encoder.encode(input)
    if (data.length > maxTextBytes) throw new Error(`Input exceeds ${maxTextBytes} bytes`)
    const inPtr = data.length ? allocate(data.length) : 0
    try {
      if (data.length) new Uint8Array(wasm.memory.buffer, inPtr, data.length).set(data)
      return read((current, outPtr, outSize) => call(current, inPtr, data.length, outPtr, outSize), limit)
    } finally {
      if (inPtr) wasm.blood_free(inPtr, data.length)
    }
  }

  function readBinaryInput(bytes, call, limit) {
    if (!(bytes instanceof Uint8Array)) throw new Error('Expected Uint8Array')
    if (bytes.length > maxTextBytes) throw new Error(`Input exceeds ${maxTextBytes} bytes`)
    const inPtr = bytes.length ? allocate(bytes.length) : 0
    try {
      if (bytes.length) new Uint8Array(wasm.memory.buffer, inPtr, bytes.length).set(bytes)
      return read((current, outPtr, outSize) => call(current, inPtr, bytes.length, outPtr, outSize), limit)
    } finally {
      if (inPtr) wasm.blood_free(inPtr, bytes.length)
    }
  }

  function copySave(data) {
    if (!(data instanceof Uint8Array) || !data.length || data.length > maxSaveBytes) return false
    reserve(data.length)
    new Uint8Array(wasm.memory.buffer, buffer, data.length).set(data)
    return true
  }

  function importText(kind, text) {
    const current = game()
    if (typeof text !== 'string' || !text.length || text.length > maxTextBytes) return false
    const data = encoder.encode(text)
    if (data.length > maxTextBytes) return false
    reserve(data.length)
    new Uint8Array(wasm.memory.buffer, buffer, data.length).set(data)
    return Boolean(wasm.rook_import(current, kind, buffer, data.length))
  }

  function text(kind) {
    return decoder.decode(read((handle, pointer, size) => wasm.rook_text(handle, kind, pointer, size), maxTextBytes))
  }

  return {
    maxSaveBytes,

    state() {
      return JSON.parse(decoder.decode(read(wasm.rook_state, 0xffffffff)))
    },

    save() {
      const bytes = read(wasm.rook_save, maxSaveBytes)
      return bytes.length ? bytes.slice() : null
    },

    canRestore(data) {
      game()
      return copySave(data) && Boolean(wasm.rook_validate_save(buffer, data.length))
    },

    restore(data) {
      const current = game()
      return copySave(data) && Boolean(wasm.rook_restore(current, buffer, data.length))
    },

    record() { return text(0) },
    pgn() { return text(1) },
    fen() { return text(2) },
    // Validate the whole line before showing its first arrow. Use the same
    // rules and notation as play, without disturbing the live game or search.
    previewLine(moves, fen = text(2)) {
      const preview = createGame(wasm)
      try {
        if (!preview.importFen(fen)) return []
        const frames = []
        for (const { from, to, promotion } of moves) {
          if (!preview.move(from, to, promotion ?? '')) return []
          // The committed move carries the engine's normalized target after castling.
          const frame = preview.state()
          if (frame.panel !== 'Closed' || frame.moves.length !== frames.length + 1 || frame.last?.from !== from) return []
          frames.push(frame)
        }
        return frames
      } finally {
        preview.dispose()
      }
    },
    loadRecord(value) { return importText(0, value) },
    importPgn(value) { return importText(1, value) },
    importFen(value) { return importText(2, value) },
    importGame(value) {
      if (typeof value !== 'string') return false
      const text = value.trim()
      // A PGN result like "1/2-1/2" can also begin with a digit and a slash.
      return (text.length <= 256 && importText(2, text)) || importText(1, text)
    },
    advice(turningPoint) {
      return JSON.parse(decoder.decode(read(
        (handle, pointer, size) => wasm.rook_advice(handle, Boolean(turningPoint), pointer, size),
        maxTextBytes,
      )))
    },
    threat() {
      return JSON.parse(decoder.decode(read(wasm.rook_threat, maxTextBytes)))
    },
    hintStart() {
      return wasm.rook_hint_start(game()) >>> 0
    },
    hintStep(nodes = 4096) {
      return wasm.rook_hint_step(game(), nodes >>> 0) >>> 0
    },
    hintFrame() {
      return searchFrame(hintBatch, () => wasm.rook_hint_step(game(), hintBatch))
    },
    hintResult() {
      return JSON.parse(decoder.decode(read(wasm.rook_hint_result, maxTextBytes)))
    },
    hintCancel() {
      wasm.rook_hint_cancel(game())
    },
    reviewStart() {
      return Boolean(wasm.rook_review_start(game()))
    },
    reviewStep(plies = 1, nodes = 8000) {
      return wasm.rook_review_step(game(), plies >>> 0, nodes >>> 0) >>> 0
    },
    reviewData() {
      return JSON.parse(decoder.decode(read(wasm.rook_review_data, maxTextBytes)))
    },
    checkRetry(attempt, suggested) {
      const valid = move => isSquare(move?.from) && isSquare(move?.to) &&
        (move.promotion == null || (typeof move.promotion === 'string' && /^[qrbn]?$/i.test(move.promotion)))
      if (!valid(attempt) || !valid(suggested)) return null
      const promo = value => value ? value.toUpperCase().charCodeAt(0) : 0
      const aPromo = promo(attempt.promotion)
      const sPromo = promo(suggested.promotion)
      return JSON.parse(decoder.decode(read(
        (handle, pointer, size) => wasm.rook_check_retry(
          handle, attempt.from, attempt.to, aPromo, suggested.from, suggested.to, sPromo, pointer, size,
        ),
        maxTextBytes,
      )))
    },
    setAdaptive(rating) {
      const value = Number.isFinite(rating) ? Math.max(0, Math.min(1000, Math.round(rating))) : 500
      return wasm.rook_set_adaptive(game(), value >>> 0) >>> 0
    },
    checkBlunder(from, to, promotion = '') {
      if (!isSquare(from) || !isSquare(to)) return null
      if (typeof promotion !== 'string' || !/^[a-z]?$/i.test(promotion)) return null
      const letter = promotion ? promotion.toUpperCase().charCodeAt(0) : 0
      return JSON.parse(decoder.decode(read(
        (handle, pointer, size) => wasm.rook_check_blunder(
          handle, from, to, letter, pointer, size,
        ),
        maxTextBytes,
      )))
    },
    hasGuardableBlunder() {
      return Boolean(wasm.rook_has_guardable_blunder(game()))
    },
    seek(ply) {
      if (!Number.isInteger(ply) || ply < 0 || ply > 0xffffffff) return false
      return Boolean(wasm.rook_action(game(), 0, ply))
    },
    practice() { return Boolean(wasm.rook_action(game(), 1, 0)) },
    rematch() { return Boolean(wasm.rook_action(game(), 2, 0)) },

    move(from, to, promotion = '') {
      if (!isSquare(from) || !isSquare(to)) return false
      if (typeof promotion !== 'string' || !/^[a-z]?$/i.test(promotion)) return false
      const letter = promotion ? promotion.toUpperCase().charCodeAt(0) : 0
      return Boolean(wasm.rook_move(game(), from, to, letter))
    },

    choose(index) {
      if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) return false
      return Boolean(wasm.rook_choose(game(), index, Math.random() < 0.5 ? 0 : 1))
    },

    command(name) {
      const id = commands.indexOf(name)
      return id !== -1 && Boolean(wasm.rook_command(game(), id))
    },

    step() {
      return searchFrame(64, now => wasm.rook_step(game(), now)) === 2
    },

    suspend() {
      wasm.rook_suspend(game())
    },

    undo() {
      return Boolean(wasm.rook_undo(game()))
    },

    chess960(spId) {
      if (!Number.isInteger(spId) || spId < 0 || spId >= 960) return false
      return Boolean(wasm.rook_chess960(game(), spId >>> 0))
    },

    parseStudy(pgnText) {
      if (typeof pgnText !== 'string' || !pgnText.trim()) return []
      return JSON.parse(decoder.decode(readWithInput(
        pgnText,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_parse_study(inPtr, inLen, outPtr, outSize),
        maxTextBytes,
      )))
    },

    storiesMeta() {
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_stories_meta(outPtr, outSize),
        maxTextBytes,
      )))
    },

    storyStudy(index) {
      if (!Number.isInteger(index) || index < 0) return null
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_story_study(index >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    gradeMaster(attempt, masterMove) {
      const valid = move => isSquare(move?.from) && isSquare(move?.to) &&
        (move.promotion == null || (typeof move.promotion === 'string' && /^[qrbn]?$/i.test(move.promotion)))
      if (!valid(attempt) || !valid(masterMove)) return null
      const promo = value => value ? value.toUpperCase().charCodeAt(0) : 0
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_grade_master(
          h, attempt.from, attempt.to, promo(attempt.promotion),
          masterMove.from, masterMove.to, promo(masterMove.promotion), outPtr, outSize,
        ),
        maxTextBytes,
      )))
    },

    puzzlesForMotif(motif = '', limit = 12) {
      const text = typeof motif === 'string' ? motif : ''
      const lim = Number.isInteger(limit) ? Math.max(0, Math.min(40, limit)) : 12
      return JSON.parse(decoder.decode(readWithInput(
        text,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_puzzles_for_motif(inPtr, inLen, lim >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    streakPuzzle(solved = 0, seed = 1) {
      const s = Number.isInteger(solved) && solved >= 0 ? solved : 0
      const sd = Number.isInteger(seed) && seed >= 0 ? seed : 1
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_streak_puzzle(s >>> 0, sd >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    fsrsSchedule(stability, difficulty, elapsedSec, gradeId, first = false) {
      const sx = Number(stability)
      const dx = Number(difficulty) || 5
      const es = Number(elapsedSec)
      const gid = Math.max(0, Math.min(3, Math.round(Number(gradeId) || 0)))
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_fsrs_schedule(sx, dx, es, gid >>> 0, Boolean(first), outPtr, outSize),
        maxTextBytes,
      )))
    },

    transformFen(fen, modeId = 1) {
      if (typeof fen !== 'string' || !fen.trim()) return null
      const m = Number.isInteger(modeId) ? Math.max(0, Math.min(2, modeId)) : 1
      const raw = decoder.decode(readWithInput(
        fen,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_transform_fen(inPtr, inLen, m >>> 0, outPtr, outSize),
        1024,
      ))
      return raw === 'null' || !raw ? null : raw
    },

    endgameLens() {
      return JSON.parse(decoder.decode(read(wasm.rook_endgame_lens, maxTextBytes)))
    },

    endgameDojo() {
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_endgame_dojo(outPtr, outSize),
        maxTextBytes,
      )))
    },

    endgameMirror(fen) {
      if (typeof fen !== 'string' || !fen.trim()) return null
      const raw = decoder.decode(readWithInput(
        fen,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_endgame_mirror(inPtr, inLen, outPtr, outSize),
        1024,
      ))
      return raw === 'null' || !raw ? null : raw
    },

    endgameNote(played, best) {
      if (!isSquare(played?.from) || !isSquare(played?.to) || !isSquare(best?.from) || !isSquare(best?.to)) return ''
      return decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_endgame_note(h, played.from, played.to, best.from, best.to, outPtr, outSize),
        4096,
      ))
    },

    openingPlans() {
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_opening_plans(outPtr, outSize),
        maxTextBytes,
      )))
    },

    openingPlan() {
      return JSON.parse(decoder.decode(read(wasm.rook_opening_plan, maxTextBytes)))
    },

    openingCheckup() {
      return JSON.parse(decoder.decode(read(wasm.rook_opening_checkup, maxTextBytes)))
    },

    startTabiya(index, punish = false) {
      if (!Number.isInteger(index) || index < 0) return false
      return Boolean(wasm.rook_start_tabiya(game(), index >>> 0, Boolean(punish)))
    },

    evalWinPct(forWhite = true) {
      return wasm.rook_eval_win_pct(game(), Boolean(forWhite)) >>> 0
    },

    counterfactual(from, to, promotion = '', nodes = 8000) {
      if (!isSquare(from) || !isSquare(to)) return null
      if (typeof promotion !== 'string' || !/^[qrbn]?$/i.test(promotion)) return null
      const letter = promotion ? promotion.toUpperCase().charCodeAt(0) : 0
      const budget = Number.isInteger(nodes) && nodes > 0 ? nodes : 8000
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_counterfactual(h, from, to, letter, budget >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    inspectPiece(sq) {
      if (!isSquare(sq)) return null
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_inspect_piece(h, sq, outPtr, outSize),
        maxTextBytes,
      )))
    },

    explainLastMove() {
      const { moves, last } = this.state()
      if (!last || !moves.length) return null
      // Replay on a separate handle so the live review and its search survive.
      const probe = createGame(wasm)
      try {
        if (!probe.loadRecord(this.record()) || !probe.seek(moves.length - 1)) return null
        const promotion = moves.at(-1).match(/=([QRBN])/)?.[1] ?? ''
        return probe.counterfactual(last.from, last.to, promotion)
      } finally {
        probe.dispose()
      }
    },

    ...(wasm.rook_story_arc && {
    storyArc() {
      return JSON.parse(decoder.decode(read(wasm.rook_story_arc, maxTextBytes)))
    },

    gutCheck(guessedPly) {
      if (!Number.isInteger(guessedPly) || guessedPly < 0) return null
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_gut_check(h, guessedPly >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    harvestTriumphs(nowSec = Math.floor(Date.now() / 1000)) {
      const ts = Number.isFinite(nowSec) && nowSec >= 0 ? Math.min(0xffffffff, Math.round(nowSec)) : 0
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_harvest_triumphs(h, ts >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    profileSummary(recordsText = '', nowSec = Math.floor(Date.now() / 1000)) {
      const text = typeof recordsText === 'string' ? recordsText : ''
      const ts = Number.isFinite(nowSec) && nowSec >= 0 ? Math.min(0xffffffff, Math.round(nowSec)) : 0
      return JSON.parse(decoder.decode(readWithInput(
        text,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_profile_summary(inPtr, inLen, ts >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    }),

    formatMove(from, to, promotion = '', style = 0) {
      if (!isSquare(from) || !isSquare(to)) return ''
      if (typeof promotion !== 'string' || !/^[qrbn]?$/i.test(promotion)) return ''
      const letter = promotion ? promotion.toUpperCase().charCodeAt(0) : 0
      const styleId = typeof style === 'string'
        ? ({ san: 0, fan: 1, plain: 2 }[style.toLowerCase()] ?? 0)
        : (Number.isInteger(style) ? Math.max(0, Math.min(2, style)) : 0)
      return decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_format_move(h, from, to, letter, styleId >>> 0, outPtr, outSize),
        1024,
      ))
    },

    thinkDelay(context = 0, seed = 1) {
      const ctxId = typeof context === 'string'
        ? ({ normal: 0, book: 1, obviousrecapture: 2 }[context.toLowerCase()] ?? 0)
        : (Number.isInteger(context) ? Math.max(0, Math.min(2, context)) : 0)
      const sd = Number.isFinite(seed) && seed >= 0 ? Math.round(seed) >>> 0 : 1
      return wasm.rook_think_delay(game(), ctxId >>> 0, sd) >>> 0
    },

    ...(wasm.rook_blind_tactic && {
    blindTactic(rewindPlies = 2) {
      const rw = Number.isInteger(rewindPlies) ? Math.max(2, Math.min(4, rewindPlies)) : 2
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_blind_tactic(h, rw >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    cctRadar() {
      return JSON.parse(decoder.decode(read(wasm.rook_cct_radar, maxTextBytes)))
    },

    knightMaze(seed = 1) {
      const sd = Number.isFinite(seed) && seed >= 0 ? Math.round(seed) >>> 0 : 1
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_knight_maze(sd, outPtr, outSize),
        1024,
      )))
    },

    coordPrompt(seed = 1, step = 0) {
      const sd = Number.isFinite(seed) && seed >= 0 ? Math.round(seed) >>> 0 : 1
      const st = Number.isInteger(step) && step >= 0 ? step >>> 0 : 0
      return JSON.parse(decoder.decode(read(
        (_h, outPtr, outSize) => wasm.rook_coord_prompt(sd, st, outPtr, outSize),
        1024,
      )))
    },

    variantStart(variantId = 0, spId = 518) {
      const vid = typeof variantId === 'string'
        ? ({ standard: 0, chess960: 1, kingofthehill: 2, threecheck: 3, fogofwar: 4 }[variantId.toLowerCase()] ?? -1)
        : variantId
      if (!Number.isInteger(vid) || vid < 0 || vid > 4) return false
      const sp = Number.isInteger(spId) && spId >= 0 && spId < 960 ? spId : 518
      return Boolean(wasm.rook_variant_start(game(), vid >>> 0, sp >>> 0))
    },

    fogMask(viewerSide = 0) {
      const sideId = typeof viewerSide === 'string'
        ? (viewerSide.toLowerCase() === 'black' ? 1 : 0)
        : (viewerSide ? 1 : 0)
      return JSON.parse(decoder.decode(read(
        (h, outPtr, outSize) => wasm.rook_fog_mask(h, sideId >>> 0, outPtr, outSize),
        256,
      )))
    },

    handicapStart(presetId = 0, strongerSide = 0) {
      if (!Number.isInteger(presetId) || presetId < 0 || presetId > 4) return false
      const sideId = typeof strongerSide === 'string'
        ? (strongerSide.toLowerCase() === 'black' ? 1 : 0)
        : (strongerSide ? 1 : 0)
      return Boolean(wasm.rook_handicap_start(game(), presetId >>> 0, sideId >>> 0))
    },

    shortGameStart(kindId = 0) {
      if (!Number.isInteger(kindId) || kindId < 0 || kindId > 1) return false
      return Boolean(wasm.rook_short_game_start(game(), kindId >>> 0))
    },

    validateSetup(fen = '') {
      if (typeof fen !== 'string') return { valid: false, message: 'Enter a valid FEN board layout.', fen: null }
      return JSON.parse(decoder.decode(readWithInput(
        fen,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_validate_setup(inPtr, inLen, outPtr, outSize),
        1024,
      )))
    },

    packInspect(bytes, kind = 0) {
      if (!(bytes instanceof Uint8Array)) return { kind: kind === 1 ? 'rko' : 'rkp', valid: false, count: 0, sample: null }
      const kindId = kind === 1 || kind === 'rko' ? 1 : 0
      return JSON.parse(decoder.decode(readBinaryInput(
        bytes,
        (_h, inPtr, inLen, outPtr, outSize) => wasm.rook_pack_inspect(inPtr, inLen, kindId >>> 0, outPtr, outSize),
        maxTextBytes,
      )))
    },

    }),

    positionAt(record, ply) {
      const probe = createGame(wasm)
      try {
        if (!probe.loadRecord(record) || !probe.seek(ply)) return null
        const s = probe.state()
        return {
          fen: probe.fen(),
          board: s.cells.map(piece => piece || '.').join(''),
          turn: s.turn,
          over: s.over,
          last: s.last ?? null,
        }
      } finally {
        probe.dispose()
      }
    },

    dispose() {
      if (handle === null) return
      wasm.rook_dispose(handle)
      wasm.blood_free(buffer, capacity)
      handle = null
    },
  }
}
// Threat search starts fresh on the same board with the other side to move.
export function threatPreviewFen(fen) {
  const [pieces, turn, rights, , , fullmove] = fen.split(' ')
  return `${pieces} ${turn === 'w' ? 'b' : 'w'} ${rights} - 0 ${fullmove}`
}

