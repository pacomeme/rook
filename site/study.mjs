// Each revision has its own key. Two tabs advancing the same position can
// retire only their common predecessor; both continuations remain accessible.
const prefix = 'rook.history.'
const legacy = 'rook.game'
const maxPending = 100

function parse(key, text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!Number.isSafeInteger(data?.date) || data.date < 0 || data.date > 8640000000000000 ||
      typeof data.record !== 'string' || !data.record || typeof data.over !== 'boolean' ||
      typeof data.status !== 'string' || typeof data.players !== 'string' ||
      !Number.isSafeInteger(data.ply) || typeof data.board !== 'string' ||
      !/^[prnbqkPRNBQK.]{64}$/.test(data.board)) return null
  return { ...data, key }
}

export function createHistory(engine) {
  const pending = new Map()
  let current = null
  let message = ''
  const warning = 'Games may only be available in this tab. Export a PGN to keep a copy.'

  function entries() {
    const games = new Map()
    for (const [key, { entry }] of pending) games.set(key, entry)
    try {
      const store = localStorage
      for (let i = store.length - 1; i >= 0; i--) {
        const key = store.key(i)
        if (!key?.startsWith(prefix)) continue
        const entry = parse(key, store.getItem(key))
        if (entry) games.set(key, entry)
      }
    } catch {
      message = warning
    }
    return [...games.values()].sort((a, b) => b.date - a.date)
  }

  function load(entry) {
    if (!engine.loadRecord(entry.record)) return false
    current = entry
    return true
  }

  function save(game) {
    const record = engine.record()
    if (current?.record === record) return
    if (!record) {
      message = warning
      return
    }
    const key = prefix + crypto.getRandomValues(new Uint32Array(4)).join('-')
    const entry = {
      key, record, date: Date.now(), over: game.over, status: game.status,
      players: game.level === 'Local' ? 'Two players' : `Rook · ${game.level}`,
      board: game.cells.map(piece => piece || '.').join(''), ply: game.moves.length,
    }
    // Undoing a result opens a new continuation, preserving the finished game.
    const previous = current?.over ? null : current
    current = entry
    // Remember the last durable predecessor through consecutive failed writes.
    const replaces = previous && (pending.get(previous.key)?.replaces ?? previous.key)
    if (previous) pending.delete(previous.key)
    pending.set(key, { entry, replaces })
    if (pending.size > maxPending) pending.delete(pending.keys().next().value)
    try {
      // A transient failure can strand a completed game when the player starts
      // another. Flush all pending games before clearing the storage warning.
      for (const [id, revision] of pending) {
        localStorage.setItem(id, JSON.stringify(revision.entry))
        if (revision.replaces) localStorage.removeItem(revision.replaces)
        pending.delete(id)
      }
      message = ''
    } catch {
      message = warning
    }
  }

  function resume() {
    const all = entries()
    if (all.some(entry => !entry.over && load(entry))) return true
    // Only migrate the old single slot in a browser with no newer history.
    if (all.length) return false
    try {
      const raw = localStorage.getItem(legacy)
      if (!raw || raw.length > 4 * Math.ceil(engine.maxSaveBytes / 3) + 64 || !raw.includes(':')) return false
      const bytes = Uint8Array.from(atob(raw.slice(raw.indexOf(':') + 1)), c => c.charCodeAt(0))
      if (!engine.restore(bytes)) return false
    } catch {
      return false
    }
    save(engine.state())
    return true
  }

  return {
    entries, resume, load, save,
    reset() { current = null },
    get message() { return message },
    get current() { return current },
  }
}

// The engine holds only the displayed position. Keep both the untouched
// game and the full review line so stepping backwards never loses the tail.
export function createStudy(engine) {
  let original = null
  let line = null
  let practice = false

  function snapshot() {
    return { record: engine.record(), moves: engine.state().moves }
  }

  function seek(ply, main = false) {
    const before = snapshot()
    const source = main ? original : line ?? before
    if (!source || ply < 0 || ply > source.moves.length) return false
    if (source !== before && !engine.loadRecord(source.record)) return false
    if (!engine.seek(ply)) {
      if (!engine.loadRecord(before.record)) throw Error('Could not restore the position after review')
      return false
    }
    original ??= before
    line = source
    practice = false
    return true
  }

  function reset() {
    original = line = null
    practice = false
  }

  return {
    reset, seek,
    get active() { return !!original },
    get practice() { return practice },
    get variation() { return line !== original },
    get fork() {
      const index = original.moves.findIndex((move, i) => move !== line.moves[i])
      return index < 0 ? original.moves.length : index
    },
    get moves() { return line?.moves },
    advance() { line = snapshot() },
    play() {
      const before = snapshot()
      if (!engine.practice()) return false
      original ??= before
      line = snapshot()
      practice = true
      return true
    },
    leave() {
      if (!original || !engine.loadRecord(original.record)) return false
      reset()
      return true
    },
  }
}
