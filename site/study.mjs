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

  function enterDrill(fen) {
    const before = snapshot()
    if (!engine.importFen(fen)) return false
    original ??= before
    line = snapshot()
    practice = false
    return true
  }

  function reset() {
    original = line = null
    practice = false
  }

  return {
    reset, seek, enterDrill,
    get active() { return !!original },
    get practice() { return practice },
    get variation() { return !!original && line !== original },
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

const DRILL_STORAGE_PREFIX = 'rook.drills.v1.'
const DRILL_PREVIEW_KEY = 'rook.drills.v1'
const DRILL_LIMIT = 120
const DRILL_MAX_BOX = 5
const DRILL_HARVEST_PER_GAME = 3
const DRILL_INTERVALS = [0, 86400, 259200, 604800, 1209600, 2592000]
const DRILL_INTERVAL_NAMES = ['now', '1 day', '3 days', '7 days', '14 days', '30 days']

function drillKey(fen) {
  return String(fen || '').trim().split(/\s+/).slice(0, 4).join(' ')
}

function sanFromMoveText(text) {
  if (typeof text !== 'string') return ''
  const parts = text.trim().split(/\s+/)
  return parts.length >= 2 ? parts[1] : parts[0] || ''
}

function sanitizeDrill(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.fen !== 'string' || !raw.fen) return null
  if (typeof raw.board !== 'string' || !/^[prnbqkPRNBQK.]{64}$/.test(raw.board)) return null
  if (raw.side !== 'white' && raw.side !== 'black') return null
  if (!Number.isInteger(raw.from) || raw.from < 0 || raw.from >= 64) return null
  if (!Number.isInteger(raw.to) || raw.to < 0 || raw.to >= 64) return null
  const box = Number.isInteger(raw.box) ? Math.max(0, Math.min(DRILL_MAX_BOX, raw.box)) : 0
  const attempts = Number.isInteger(raw.attempts) && raw.attempts >= 0 ? raw.attempts : 0
  const solved = Number.isInteger(raw.solved) && raw.solved >= 0 ? Math.min(raw.solved, attempts) : 0
  const created = Number.isSafeInteger(raw.created) && raw.created >= 0 ? raw.created : 0
  const due = Number.isSafeInteger(raw.due) && raw.due >= 0 ? raw.due : created
  const promotion = typeof raw.promotion === 'string' && /^[QRBN]$/.test(raw.promotion) ? raw.promotion : null
  const focal = Array.isArray(raw.focal) ? raw.focal.filter(sq => Number.isInteger(sq) && sq >= 0 && sq < 64).slice(0, 2) : []
  const line = Array.isArray(raw.line)
    ? raw.line
      .filter(m => m && Number.isInteger(m.from) && m.from >= 0 && m.from < 64 && Number.isInteger(m.to) && m.to >= 0 && m.to < 64)
      .slice(0, 4)
      .map(m => ({ from: m.from, to: m.to, promotion: typeof m.promotion === 'string' && /^[QRBN]$/.test(m.promotion) ? m.promotion : null }))
    : [{ from: raw.from, to: raw.to, promotion }]
  return {
    id: raw.id,
    fen: raw.fen,
    board: raw.board,
    side: raw.side,
    playedSan: typeof raw.playedSan === 'string' ? raw.playedSan.slice(0, 16) : '',
    from: raw.from,
    to: raw.to,
    promotion,
    motif: typeof raw.motif === 'string' && raw.motif.trim() ? raw.motif.trim().slice(0, 48) : 'Key tactic',
    detail: typeof raw.detail === 'string' ? raw.detail.trim().slice(0, 220) : '',
    nudge: typeof raw.nudge === 'string' ? raw.nudge.trim().slice(0, 160) : '',
    kind: raw.kind === 'MissedChance' ? 'MissedChance' : 'TurningPoint',
    focal,
    line,
    created,
    due,
    box,
    attempts,
    solved,
  }
}

export function recordDrillAttempt(drills, session, id, outcome) {
  if (session.completed) return false
  // The first miss is durable even if the player never finishes this drill.
  const first = !session.hadMiss
  const solved = outcome === 'solved'
  const result = first ? drills.record(id, solved) : null
  if (first && solved) session.cleanCount++
  if (!solved) session.hadMiss = true
  session.completed = outcome !== 'missed'
  session.lastInterval = 'Due again soon'
  if (solved && result) session.lastInterval = result.mastered ? 'Mastered' : `Next in ${result.interval}`
  return first
}

export function createDrills(engine) {
  let durable = new Map()
  const pending = new Map()
  let message = ''
  const warning = 'Mistake notebook may only be kept in this tab.'

  // Preserve any notebooks created in the preview before the per-drill layout.
  // Do not overwrite newer entries or discard the source until copying succeeds.
  function migratePreview(store) {
    const raw = store.getItem(DRILL_PREVIEW_KEY)
    const entries = new Map()
    if (raw === null) return entries
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {}
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (entries.size >= DRILL_LIMIT) break
        const entry = sanitizeDrill(item)
        if (entry && !entries.has(entry.id)) entries.set(entry.id, entry)
      }
    }
    try {
      for (const [id, entry] of entries) {
        if (store.getItem(DRILL_PREVIEW_KEY) === null) break
        const key = DRILL_STORAGE_PREFIX + id
        if (store.getItem(key) === null) store.setItem(key, JSON.stringify(entry))
      }
      store.removeItem(DRILL_PREVIEW_KEY)
      return new Map()
    } catch {
      message = warning
      return entries
    }
  }

  // A key per drill prevents a stale tab from replacing unrelated progress,
  // even when two writes interleave. Only the changed entries are persisted.
  function load() {
    try {
      const store = localStorage
      const latest = migratePreview(store)
      for (let i = store.length - 1; i >= 0; i--) {
        const key = store.key(i)
        if (!key?.startsWith(DRILL_STORAGE_PREFIX)) continue
        const raw = store.getItem(key)
        let entry
        try {
          entry = sanitizeDrill(JSON.parse(raw))
        } catch {
          continue
        }
        if (entry && key === DRILL_STORAGE_PREFIX + entry.id) latest.set(entry.id, entry)
      }
      durable = latest
    } catch {
      message = warning
    }
    const list = new Map(durable)
    for (const [id, entry] of pending) {
      if (entry) list.set(id, entry)
      else list.delete(id)
    }
    return [...list.values()].sort((a, b) => b.created - a.created)
  }

  function stage(id, entry) {
    if (!entry && !durable.has(id)) pending.delete(id)
    else pending.set(id, entry)
  }

  function persist() {
    try {
      // Keep local edits pending until preview migration is durable, so a
      // failed migration cannot resurrect a drill removed in this tab.
      if (localStorage.getItem(DRILL_PREVIEW_KEY) !== null) {
        message = warning
        return
      }
      // Retry only this tab's unsaved changes, never a stale snapshot.
      for (const [id, entry] of pending) {
        const key = DRILL_STORAGE_PREFIX + id
        if (entry) {
          localStorage.setItem(key, JSON.stringify(entry))
          durable.set(id, entry)
        } else {
          localStorage.removeItem(key)
          durable.delete(id)
        }
        pending.delete(id)
      }
      message = ''
    } catch {
      message = warning
    }
  }

  function evictIndex(list) {
    let pick = 0
    for (let i = 1; i < list.length; i++) {
      const a = list[i]
      const b = list[pick]
      if (a.box > b.box || (a.box === b.box && a.due > b.due) ||
          (a.box === b.box && a.due === b.due && a.created < b.created)) {
        pick = i
      }
    }
    return pick
  }

  function upsert(entry, nowSec) {
    const list = load()
    const idx = list.findIndex(d => d.id === entry.id)
    if (idx >= 0) {
      const cur = list[idx]
      stage(entry.id, {
        ...entry,
        created: cur.created,
        due: nowSec,
        box: Math.max(0, cur.box - 1),
        attempts: cur.attempts,
        solved: cur.solved,
      })
    } else {
      stage(entry.id, entry)
      while (list.length >= DRILL_LIMIT) {
        const [evicted] = list.splice(evictIndex(list), 1)
        stage(evicted.id, null)
      }
    }
    persist()
    // Two concurrent additions may evict the same predecessor. Recheck the
    // combined deck so the last writer also enforces the notebook's cap.
    const latest = load()
    if (latest.length > DRILL_LIMIT) {
      // Prefer evicting from the deck that existed before this addition,
      // rather than immediately discarding another tab's new drill.
      const oldIds = new Set(list.map(d => d.id))
      while (latest.length > DRILL_LIMIT) {
        const candidates = latest.filter(d => oldIds.has(d.id))
        const pool = candidates.length ? candidates : latest
        const evicted = pool[evictIndex(pool)]
        latest.splice(latest.findIndex(d => d.id === evicted.id), 1)
        stage(evicted.id, null)
      }
      persist()
    }
    return true
  }

  function buildEntry(record, moves, moment, nowSec) {
    if (!record || !moment || !Number.isInteger(moment.ply)) return null
    const snap = engine.positionAt(record, moment.ply)
    if (!snap || snap.over) return null
    const id = drillKey(snap.fen)
    if (!id) return null
    return sanitizeDrill({
      id,
      fen: snap.fen,
      board: snap.board,
      side: snap.turn,
      playedSan: sanFromMoveText(moves?.[moment.ply] ?? ''),
      from: moment.from,
      to: moment.to,
      promotion: moment.promotion || null,
      motif: moment.title || 'Key tactic',
      detail: moment.detail || '',
      nudge: moment.nudge || '',
      kind: moment.kind,
      focal: moment.focal ?? [],
      line: Array.isArray(moment.line) && moment.line.length ? moment.line : [{ from: moment.from, to: moment.to, promotion: moment.promotion || null }],
      created: nowSec,
      due: nowSec,
      box: 0,
      attempts: 0,
      solved: 0,
    })
  }

  function entries() {
    return load().slice()
  }

  function counts(nowSec = Math.floor(Date.now() / 1000)) {
    const list = load()
    let due = 0
    let mastered = 0
    for (const d of list) {
      if (d.due <= nowSec) due++
      if (d.box >= DRILL_MAX_BOX) mastered++
    }
    return { total: list.length, due, mastered }
  }

  function topMotifs(limit = 3) {
    const tally = new Map()
    for (const d of load()) {
      tally.set(d.motif, (tally.get(d.motif) ?? 0) + 1)
    }
    return [...tally.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([name, count]) => ({ name, count }))
  }

  function practiceQueue(nowSec = Math.floor(Date.now() / 1000), includeAll = true) {
    const list = load()
    let pool = list.filter(d => d.due <= nowSec)
    if (!pool.length && includeAll) pool = list.slice()
    return pool.sort((a, b) => a.box - b.box || a.due - b.due || b.created - a.created)
  }

  function has(fen) {
    const key = drillKey(fen)
    return !!key && load().some(d => d.id === key)
  }

  function statusLabel(drill, nowSec = Math.floor(Date.now() / 1000)) {
    if (drill.due <= nowSec) return 'Due now'
    if (drill.box >= DRILL_MAX_BOX) return 'Mastered'
    const remaining = drill.due - nowSec
    if (remaining < 3600) return `In ${Math.max(1, Math.floor(remaining / 60))}m`
    if (remaining < 86400) return `In ${Math.max(1, Math.floor(remaining / 3600))}h`
    return `In ${Math.max(1, Math.round(remaining / 86400))}d`
  }

  function intervalLabel(box) {
    return DRILL_INTERVAL_NAMES[Math.max(0, Math.min(DRILL_MAX_BOX, box))]
  }

  function promptDetail(drill) {
    const clue = drill.nudge || 'Find the stronger move here.'
    return drill.playedSan ? `You played ${drill.playedSan} here. ${clue}` : clue
  }

  function harvest(record, moves, moments, focusSide, nowSec = Math.floor(Date.now() / 1000)) {
    if (!record || !Array.isArray(moments) || !moments.length) return 0
    let added = 0
    for (const moment of moments) {
      if (added >= DRILL_HARVEST_PER_GAME) break
      if (moment.kind !== 'TurningPoint' && moment.kind !== 'MissedChance') continue
      const entry = buildEntry(record, moves, moment, nowSec)
      if (!entry) continue
      if (focusSide && entry.side !== focusSide) continue
      if (upsert(entry, nowSec)) added++
    }
    return added
  }

  function bookmark(record, moves, moment, nowSec = Math.floor(Date.now() / 1000)) {
    const entry = buildEntry(record, moves, moment, nowSec)
    return entry ? upsert(entry, nowSec) : false
  }

  function recordResult(id, cleanSolve, nowSec = Math.floor(Date.now() / 1000)) {
    const list = load()
    const idx = list.findIndex(d => d.id === id)
    if (idx < 0) return null
    const cur = list[idx]
    const nextBox = cleanSolve ? Math.min(cur.box + 1, DRILL_MAX_BOX) : 0
    const updated = {
      ...cur,
      box: nextBox,
      due: nowSec + DRILL_INTERVALS[nextBox],
      attempts: cur.attempts + 1,
      solved: cur.solved + (cleanSolve ? 1 : 0),
    }
    stage(id, updated)
    persist()
    return {
      drill: updated,
      box: nextBox,
      mastered: nextBox >= DRILL_MAX_BOX,
      interval: intervalLabel(nextBox),
    }
  }

  function remove(id) {
    const list = load()
    const idx = list.findIndex(d => d.id === id)
    if (idx < 0) return false
    stage(id, null)
    persist()
    return true
  }

  return {
    entries, counts, topMotifs, practiceQueue, has,
    statusLabel, intervalLabel, promptDetail,
    harvest, bookmark, record: recordResult, remove,
    get message() { return message },
  }
}
