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
  return createGame(wasm)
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

