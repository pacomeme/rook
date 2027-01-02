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

export function moveNumber(moves, ply) {
  return moves[ply]?.match(/^\d+(?=\.)/)?.[0] ?? String(Math.floor(ply / 2) + 1)
}

export function isReviewMistake(moment, entry) {
  if (moment.kind !== 'TurningPoint' && moment.kind !== 'MissedChance') return false
  // A played mating move may be returned as a fallback highlight.
  return !entry?.endsWith('#')
}

function moveSide(entry) {
  return /^\d+\.\.\./.test(entry) ? 'black' : 'white'
}

// The engine can include the opponent's moments even with a focus side.
// Use the actual scoresheet because a FEN can start with Black to play.
export function postgameMoments(moments, moves, focusSide) {
  return moments.filter(moment => {
    const entry = moves[moment.ply]
    return entry && (!focusSide || moveSide(entry) === focusSide) &&
      (moment.kind === 'ResourcefulSave' || isReviewMistake(moment, entry))
  })
}

export function selectPostgameMoment(moments, moves, focusSide) {
  let best = null
  let bestScore = -Infinity
  for (const moment of postgameMoments(moments, moves, focusSide)) {
    const entry = moves[moment.ply]
    const save = moment.kind === 'ResourcefulSave'
    const mate = moment.title === 'Missed mate' || moment.title === 'Allowed mate'
    const drop = Math.max(0, (moment.winBefore ?? 50) - (moment.winAfter ?? 50))
    const score = save ? -1 : drop + (mate ? 100 : 0)
    if (score > bestScore) {
      best = { moment, entry, side: moveSide(entry), save, number: moveNumber(moves, moment.ply) }
      bestScore = score
    }
  }
  return best
}

// Rematch and New game clear Wasm's review. Finish interrupted games on a
// separate instance, one ply per frame, without swapping the live position.
export function createHarvestQueue(drills, openEngine, nextFrame) {
  const pending = new Map()
  return async (record, moves, side) => {
    if (pending.has(record)) return 0
    if (pending.size >= maxPending) throw Error('Too many pending game reviews')
    pending.set(record, { moves: moves.slice(), side })
    if (pending.size > 1) return 0
    let analysis
    let added = 0
    try {
      analysis = await openEngine()
      for (const [source, game] of pending) {
        if (!analysis.loadRecord(source) || !analysis.reviewStart()) throw Error('Could not restart game review')
        let status = 1
        while (status === 1) {
          if (!await nextFrame()) return added
          status = analysis.reviewStep(1, 8000)
        }
        if (status !== 2) throw Error('Interrupted game review failed')
        added += drills.harvest(source, game.moves, analysis.reviewData().moments, game.side)
        pending.delete(source)
      }
      return added
    } finally {
      pending.clear()
      analysis?.dispose()
    }
  }
}

// The engine holds only the displayed position. Keep both the untouched
// game and the full review line so stepping backwards never loses the tail.
export function createStudy(engine) {
  let original = null
  let line = null
  let practice = false

  function snapshot() {
    const { moves, over } = engine.state()
    return { record: engine.record(), moves, over }
  }

  function seek(ply, main = false) {
    const before = snapshot()
    const source = main ? original : line ?? before
    if (!source?.record || !Number.isInteger(ply) || ply < 0 || ply > source.moves.length) return false
    if (source !== before && !engine.loadRecord(source.record)) return false
    // Replaying just the moves would lose resignation and agreed draws.
    if (!(source.over && ply === source.moves.length) && !engine.seek(ply)) {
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

  function enterOpening(index, punish) {
    const before = snapshot()
    if (!engine.startTabiya(index, punish)) return false
    if (!engine.practice()) {
      if (!engine.loadRecord(before.record)) throw Error('Could not restore the position after opening practice')
      return false
    }
    original ??= before
    line = snapshot()
    practice = true
    return true
  }

  function enterPgn(pgn, targetPly = null) {
    const before = snapshot()
    if (!engine.importPgn(pgn)) return false
    const full = snapshot()
    if (Number.isInteger(targetPly) && targetPly >= 0 && targetPly <= full.moves.length) {
      if (!engine.seek(targetPly)) {
        engine.loadRecord(before.record)
        return false
      }
    }
    original ??= before
    line = full
    practice = false
    return true
  }

  function reset() {
    original = line = null
    practice = false
  }

  return {
    reset, seek, enterDrill, enterOpening, enterPgn,
    get active() { return !!original },
    get originalOver() { return original?.over ?? false },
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
const DRILL_DAILY_CAP = 12
const DRILL_INTERVALS = [0, 86400, 259200, 604800, 1209600, 2592000]
const DRILL_INTERVAL_NAMES = ['now', '1 day', '3 days', '7 days', '14 days', '30 days']

// Default FSRS-6 parameters (21 weights), matching play/drills.blood.
const FSRS_W = [
  0.212, 1.2931, 2.3065, 8.2956,
  6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796, 1.4835,
  0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658,
  0.1542,
]

function clampNum(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x))
}

export function fsrsRetrievability(stabilityDays, elapsedDays) {
  if (!Number.isFinite(stabilityDays) || stabilityDays <= 0) return 0
  const t = Number.isFinite(elapsedDays) && elapsedDays > 0 ? elapsedDays : 0
  return 1 / (1 + t / (9 * stabilityDays))
}

function fsrsInitialDifficulty(gradeVal) {
  return clampNum(FSRS_W[4] - Math.exp(FSRS_W[5] * (gradeVal - 1)) + 1, 1, 10)
}

function normalizeGrade(grade) {
  if (typeof grade === 'string') {
    const g = grade.trim().toLowerCase()
    if (g === 'again') return 1
    if (g === 'hard') return 2
    if (g === 'good') return 3
    if (g === 'easy') return 4
  }
  if (Number.isInteger(grade)) {
    if (grade >= 0 && grade <= 3) return grade + 1
  }
  return 3
}

export function fsrsNextState(stability, difficulty, elapsedDays, grade, firstReview = false) {
  const gIdx = normalizeGrade(grade)
  if (firstReview || !Number.isFinite(stability) || stability <= 0) {
    const sNext = clampNum(FSRS_W[gIdx - 1], 0.1, 3650)
    const dNext = fsrsInitialDifficulty(gIdx)
    const intervalSec = gIdx === 1 ? 0 : Math.max(Math.round(sNext * 86400), 60)
    return { stability: sNext, difficulty: dNext, intervalSec }
  }
  const s = clampNum(stability, 0.1, 3650)
  const d = clampNum(Number.isFinite(difficulty) ? difficulty : 5, 1, 10)
  const t = Number.isFinite(elapsedDays) && elapsedDays > 0 ? elapsedDays : 0
  const r = fsrsRetrievability(s, t)
  const d0Easy = fsrsInitialDifficulty(4)
  const deltaD = -FSRS_W[6] * (gIdx - 3)
  const dLinear = d + deltaD * (10 - d) / 9
  const dNext = clampNum(FSRS_W[7] * d0Easy + (1 - FSRS_W[7]) * dLinear, 1, 10)
  if (gIdx === 1) {
    const sFail = FSRS_W[11] *
      Math.pow(dNext, -FSRS_W[12]) *
      (Math.pow(s + 1, FSRS_W[13]) - 1) *
      Math.exp(FSRS_W[14] * (1 - r))
    const sNext = clampNum(Math.min(sFail, s), 0.1, 3650)
    return { stability: sNext, difficulty: dNext, intervalSec: 0 }
  }
  let sRaw
  if (t < 1) {
    sRaw = s * Math.exp(FSRS_W[17] * (gIdx - 3 + FSRS_W[18])) * Math.pow(s, -FSRS_W[19])
  } else {
    const hardPenalty = gIdx === 2 ? FSRS_W[15] : 1
    const easyBonus = gIdx === 4 ? FSRS_W[16] : 1
    const gain = Math.exp(FSRS_W[8]) *
      (11 - dNext) *
      Math.pow(s, -FSRS_W[9]) *
      (Math.exp(FSRS_W[10] * (1 - r)) - 1) *
      hardPenalty * easyBonus
    sRaw = s * (gain + 1)
  }
  const sNext = clampNum(sRaw, 0.1, 3650)
  const intervalSec = Math.max(Math.round(sNext * 86400), 60)
  return { stability: sNext, difficulty: dNext, intervalSec }
}

function boxFromStability(stability) {
  if (stability >= 30) return 5
  if (stability >= 14) return 4
  if (stability >= 7) return 3
  if (stability >= 3) return 2
  if (stability >= 1) return 1
  return 0
}

function initialStabilityFromBox(box) {
  return [0, 1, 3, 7, 14, 30][Math.max(0, Math.min(DRILL_MAX_BOX, box))]
}

export function autoGradeDrill({ cleanSolve = true, usedNudge = false, lateLineSlip = false, solveMs = 0 } = {}) {
  if (!cleanSolve) return 'again'
  if (usedNudge || lateLineSlip) return 'hard'
  if (solveMs > 0 && solveMs <= 5000) return 'easy'
  if (solveMs >= 25000) return 'hard'
  return 'good'
}

export function drillRecommendedTransform(drill) {
  if (!drill || (drill.stability < 14 && drill.box < 3)) return 0
  if ((drill.solved % 2) === 1) return 1
  const rights = String(drill.fen || '').trim().split(/\s+/)[2] || '-'
  if (rights === '-') return 2
  return 1
}

export function transformMove(move, modeId) {
  if (!move || !modeId) return move
  const mapSq = sq => modeId === 1 ? (sq ^ 56) : modeId === 2 ? (sq ^ 7) : sq
  return {
    ...move,
    from: mapSq(move.from),
    to: mapSq(move.to),
  }
}

export function createWoodpecker(ids = []) {
  const list = Array.isArray(ids) ? ids.slice() : []
  let index = 0
  let cycle = 1
  let prevCycleSec = 0
  let elapsedSec = 0
  let cleanSolves = 0
  return {
    get ids() { return list },
    get index() { return index },
    get cycle() { return cycle },
    get prevCycleSec() { return prevCycleSec },
    get elapsedSec() { return elapsedSec },
    get cleanSolves() { return cleanSolves },
    currentId() { return list[index] ?? null },
    targetSec() { return prevCycleSec === 0 ? 0 : Math.max(Math.floor(prevCycleSec / 2), 1) },
    advance(solveSec, clean = true) {
      if (!list.length) return false
      elapsedSec += Math.max(0, Math.round(Number(solveSec) || 0))
      if (clean) cleanSolves++
      index++
      if (index >= list.length) {
        prevCycleSec = Math.max(elapsedSec, 1)
        elapsedSec = 0
        index = 0
        cycle++
        cleanSolves = 0
        return true
      }
      return false
    },
  }
}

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
  const stability = Number.isFinite(raw.stability) && raw.stability >= 0
    ? Math.min(3650, raw.stability)
    : initialStabilityFromBox(box)
  const difficulty = Number.isFinite(raw.difficulty) && raw.difficulty >= 1 && raw.difficulty <= 10
    ? raw.difficulty
    : 5.0
  const lastReview = Number.isSafeInteger(raw.lastReview) && raw.lastReview >= 0 ? raw.lastReview : 0
  const setupFen = typeof raw.setupFen === 'string' && raw.setupFen.length <= 256 ? raw.setupFen : ''
  const setupMove = raw.setupMove && Number.isInteger(raw.setupMove.from) && raw.setupMove.from >= 0 && raw.setupMove.from < 64 &&
    Number.isInteger(raw.setupMove.to) && raw.setupMove.to >= 0 && raw.setupMove.to < 64
    ? {
        from: raw.setupMove.from,
        to: raw.setupMove.to,
        promotion: typeof raw.setupMove.promotion === 'string' && /^[QRBN]$/.test(raw.setupMove.promotion) ? raw.setupMove.promotion : null,
      }
    : null
  const drillKind = raw.drillKind === 'Endgame' ? 'Endgame' : 'Tactic'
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
    stability,
    difficulty,
    lastReview,
    setupFen,
    setupMove,
    drillKind,
  }
}

export function recordDrillAttempt(drills, session, id, outcome, opts = null) {
  if (session.completed) return false
  // The first miss is durable even if the player never finishes this drill.
  const first = !session.hadMiss
  const solved = outcome === 'solved'
  const result = first
    ? (opts?.fsrs ? drills.recordGrade(id, opts.grade ?? (solved ? 'good' : 'again')) : drills.record(id, solved))
    : null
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
    let setupFen = ''
    let setupMove = null
    if (moment.ply >= 1 && snap.last && Number.isInteger(snap.last.from) && Number.isInteger(snap.last.to)) {
      const prevSnap = engine.positionAt(record, moment.ply - 1)
      if (prevSnap && prevSnap.fen) {
        setupFen = prevSnap.fen
        setupMove = { from: snap.last.from, to: snap.last.to, promotion: null }
      }
    }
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
      setupFen,
      setupMove,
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
      if (!isReviewMistake(moment, moves?.[moment.ply])) continue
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

  function retrievabilityKey(d, nowSec) {
    if (!d.stability || d.stability <= 0) return 0
    const ref = d.lastReview > 0 && nowSec > d.lastReview ? d.lastReview : d.created
    const elapsedDays = nowSec > ref ? (nowSec - ref) / 86400 : 0
    return Math.round(clampNum(fsrsRetrievability(d.stability, elapsedDays), 0, 1) * 1e6)
  }

  function dailyBreath(nowSec = Math.floor(Date.now() / 1000), cap = DRILL_DAILY_CAP) {
    if (cap <= 0) return []
    const list = load()
    const attacking = []
    const defensive = []
    const endgame = []
    for (const d of list) {
      if (d.due > nowSec) continue
      if (d.drillKind === 'Endgame') endgame.push(d)
      else if (d.kind === 'MissedChance') attacking.push(d)
      else defensive.push(d)
    }
    const byR = (a, b) => retrievabilityKey(a, nowSec) - retrievabilityKey(b, nowSec) || a.due - b.due || b.created - a.created
    attacking.sort(byR)
    defensive.sort(byR)
    endgame.sort(byR)
    const out = []
    let ia = 0, id = 0, ie = 0
    while (out.length < cap && (ia < attacking.length || id < defensive.length || ie < endgame.length)) {
      if (ia < attacking.length && out.length < cap) out.push(attacking[ia++])
      if (id < defensive.length && out.length < cap) out.push(defensive[id++])
      if (ie < endgame.length && out.length < cap) out.push(endgame[ie++])
    }
    return out
  }

  function recordGrade(id, grade, nowSec = Math.floor(Date.now() / 1000)) {
    const list = load()
    const idx = list.findIndex(d => d.id === id)
    if (idx < 0) return null
    const cur = list[idx]
    const gIdx = normalizeGrade(grade)
    const first = cur.attempts === 0 || !cur.stability || cur.stability <= 0
    const ref = cur.lastReview > 0 && nowSec > cur.lastReview ? cur.lastReview : cur.created
    const elapsedDays = nowSec > ref ? (nowSec - ref) / 86400 : 0
    const { stability, difficulty, intervalSec } = fsrsNextState(cur.stability, cur.difficulty, elapsedDays, grade, first)
    const nextBox = gIdx === 1 ? 0 : boxFromStability(stability)
    const cleanSolve = gIdx !== 1
    const updated = {
      ...cur,
      box: nextBox,
      due: nowSec + intervalSec,
      attempts: cur.attempts + 1,
      solved: cur.solved + (cleanSolve ? 1 : 0),
      stability,
      difficulty,
      lastReview: nowSec,
    }
    stage(id, updated)
    persist()
    return {
      drill: updated,
      box: nextBox,
      mastered: nextBox >= DRILL_MAX_BOX,
      interval: intervalLabel(nextBox),
      stability,
      difficulty,
      intervalSec,
    }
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
      stability: initialStabilityFromBox(nextBox),
      lastReview: nowSec,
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
    entries, counts, topMotifs, practiceQueue, dailyBreath, has,
    statusLabel, intervalLabel, promptDetail,
    harvest, bookmark, record: recordResult, recordGrade, remove,
    get message() { return message },
  }
}

export const REFLECTION_TAGS = [
  { code: 'MR', label: 'Missed a reply' },
  { code: 'RA', label: 'Rushed ahead' },
  { code: 'MM', label: 'Missed the motif' },
  { code: 'IM', label: 'Lost patience' },
]

const PROFILE_TRIUMPHS_KEY = 'rook.profile.triumphs.v1'
const PROFILE_RECORDS_KEY = 'rook.profile.records.v1'
const PROFILE_MAX_TRIUMPHS = 64
const PROFILE_MAX_RECORDS = 256

function cleanProfileField(text, maxLen = 64) {
  return String(text || '')
    .replace(/[|\n\r\t]/g, ' ')
    .replace(/!!/g, '')
    .trim()
    .slice(0, maxLen)
}

export function createProfile(engine) {
  function readJson(key) {
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      return true
    } catch {
      return false
    }
  }

  function triumphs() {
    return readJson(PROFILE_TRIUMPHS_KEY)
      .filter(t => t && typeof t.id === 'string' && typeof t.fen === 'string' && typeof t.san === 'string')
      .slice(0, PROFILE_MAX_TRIUMPHS)
  }

  function addTriumphs(items) {
    if (!Array.isArray(items) || !items.length) return 0
    const list = triumphs()
    const byId = new Map(list.map(t => [t.id, t]))
    let added = 0
    for (const raw of items) {
      if (!raw || typeof raw.id !== 'string' || !raw.fen || !raw.san) continue
      const existing = byId.get(raw.id)
      if (existing) {
        existing.createdSec = Math.min(existing.createdSec || raw.createdSec || 0, raw.createdSec || 0)
      } else {
        byId.set(raw.id, {
          id: raw.id,
          fen: cleanProfileField(raw.fen, 128),
          moveUci: cleanProfileField(raw.moveUci, 8),
          san: cleanProfileField(raw.san, 16),
          title: cleanProfileField(raw.title, 48),
          detail: cleanProfileField(raw.detail, 200),
          kind: raw.kind === 'ResourcefulSave' ? 'ResourcefulSave' : 'Hint',
          createdSec: Number.isFinite(raw.createdSec) ? Math.round(raw.createdSec) : 0,
        })
        added++
      }
    }
    const next = [...byId.values()]
      .sort((a, b) => (b.createdSec || 0) - (a.createdSec || 0))
      .slice(0, PROFILE_MAX_TRIUMPHS)
    writeJson(PROFILE_TRIUMPHS_KEY, next)
    return added
  }

  function records() {
    return readJson(PROFILE_RECORDS_KEY)
      .filter(r => r && typeof r.id === 'string' && (r.humanSide === 'W' || r.humanSide === 'B'))
      .slice(0, PROFILE_MAX_RECORDS)
  }

  function upsertRecord(rec) {
    if (!rec || typeof rec.id !== 'string' || !rec.id) return false
    const list = records()
    const idx = list.findIndex(r => r.id === rec.id)
    const normalized = {
      id: rec.id,
      eco: cleanProfileField(rec.eco, 8),
      opening: cleanProfileField(rec.opening, 64),
      humanSide: rec.humanSide === 'B' ? 'B' : 'W',
      result: rec.result > 0 ? 1 : rec.result < 0 ? -1 : 0,
      blunders: Math.max(0, Math.round(Number(rec.blunders) || 0)),
      saves: Math.max(0, Math.round(Number(rec.saves) || 0)),
      endgameDrops: Math.max(0, Math.round(Number(rec.endgameDrops) || 0)),
      convertedLead: Boolean(rec.convertedLead),
      lostLead: Boolean(rec.lostLead),
      openingExitPly: Math.max(0, Math.round(Number(rec.openingExitPly) || 0)),
      motif: cleanProfileField(rec.motif, 48),
      tags: Array.isArray(rec.tags)
        ? [...new Set(rec.tags.filter(t => REFLECTION_TAGS.some(x => x.code === t)))]
        : [],
      playedSec: Math.max(0, Math.round(Number(rec.playedSec) || 0)),
    }
    if (idx >= 0) list[idx] = normalized
    else list.push(normalized)
    const trimmed = list.slice(-PROFILE_MAX_RECORDS)
    return writeJson(PROFILE_RECORDS_KEY, trimmed)
  }

  function toggleReflectionTag(gameId, tagCode) {
    if (!REFLECTION_TAGS.some(x => x.code === tagCode)) return null
    const list = records()
    const rec = list.find(r => r.id === gameId)
    if (!rec) return null
    const tags = Array.isArray(rec.tags) ? rec.tags.slice() : []
    const pos = tags.indexOf(tagCode)
    if (pos >= 0) tags.splice(pos, 1)
    else tags.push(tagCode)
    rec.tags = tags
    writeJson(PROFILE_RECORDS_KEY, list)
    return tags
  }

  function encodeRecords(list = records()) {
    return list.map(r => [
      'G1',
      cleanProfileField(r.eco, 8),
      cleanProfileField(r.opening, 64),
      r.humanSide === 'B' ? 'B' : 'W',
      r.result > 0 ? '1' : r.result < 0 ? '-1' : '0',
      Math.max(0, Math.round(Number(r.blunders) || 0)),
      Math.max(0, Math.round(Number(r.saves) || 0)),
      Math.max(0, Math.round(Number(r.endgameDrops) || 0)),
      r.convertedLead ? '1' : '0',
      r.lostLead ? '1' : '0',
      Math.max(0, Math.round(Number(r.openingExitPly) || 0)),
      cleanProfileField(r.motif, 48),
      (Array.isArray(r.tags) ? r.tags : []).join(','),
      Math.max(0, Math.round(Number(r.playedSec) || 0)),
    ].join('|')).join('\n')
  }

  function summary(nowSec = Math.floor(Date.now() / 1000)) {
    return engine.profileSummary(encodeRecords(), nowSec)
  }

  function buildGameRecord({ id, state, reviewData, checkup = null, nowSec = Math.floor(Date.now() / 1000) }) {
    const humanSide = state.human === 'black' ? 'B' : 'W'
    const isDraw = state.status.startsWith('Draw')
    const humanWon = !isDraw && state.status.toLowerCase().startsWith(state.human)
    const result = isDraw ? 0 : (humanWon ? 1 : -1)
    const moments = Array.isArray(reviewData?.moments) ? reviewData.moments : []
    const winPct = Array.isArray(reviewData?.winPct) ? reviewData.winPct : []
    let blunders = 0
    let saves = 0
    let endgameDrops = 0
    let motif = ''
    const totalPlies = state.moves?.length ?? 0
    for (const m of postgameMoments(moments, state.moves ?? [], state.human)) {
      if (m.kind === 'ResourcefulSave') saves++
      else {
        blunders++
        if (!motif && m.title) motif = m.title
        if (m.ply >= Math.max(24, Math.floor(totalPlies * 0.65))) endgameDrops++
      }
    }
    let peakLead = 0
    for (const wp of winPct) {
      const sideWp = humanSide === 'W' ? wp : 100 - wp
      if (sideWp > peakLead) peakLead = sideWp
    }
    const hadClearLead = peakLead >= 70
    const convertedLead = hadClearLead && result > 0
    const lostLead = hadClearLead && result < 0
    return {
      id,
      eco: state.opening?.eco || checkup?.eco || '',
      opening: state.opening?.name || checkup?.openingName || '',
      humanSide,
      result,
      blunders,
      saves,
      endgameDrops,
      convertedLead,
      lostLead,
      openingExitPly: checkup?.exitPly ?? state.opening?.ply ?? 0,
      motif,
      tags: [],
      playedSec: nowSec,
    }
  }

  return {
    triumphs, addTriumphs, records, upsertRecord, toggleReflectionTag,
    encodeRecords, summary, buildGameRecord,
  }
}

const FAN_PIECES = {
  white: { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' },
  black: { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞' },
}
const PLAIN_NAMES = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' }

export function formatMoveEntry(entry, style = 'San') {
  if (typeof entry !== 'string' || !entry || style === 'San') return entry
  const parts = entry.trim().split(/\s+/)
  const hasPrefix = parts.length >= 2 && /^\d+\./.test(parts[0])
  const prefix = hasPrefix ? parts[0] : ''
  const black = hasPrefix ? prefix.endsWith('...') : false
  let san = hasPrefix ? parts[1] : parts[0]
  if (!san) return entry
  if (style === 'Fan') {
    const map = FAN_PIECES[black ? 'black' : 'white']
    let out = san
    if (/^[KQRBN]/.test(out)) out = map[out[0]] + out.slice(1)
    out = out.replace(/=([QRBN])/, (_, p) => `=${map[p]}`)
    return hasPrefix ? `${prefix} ${out}` : out
  }
  if (style === 'Plain') {
    const suffix = san.endsWith('#') ? ', checkmate' : san.endsWith('+') ? ', check' : ''
    const core = san.replace(/[+#!?]+$/, '')
    let text
    if (core === 'O-O-O' || core === '0-0-0') {
      text = `${black ? 'Black' : 'White'} castles queenside`
    } else if (core === 'O-O' || core === '0-0') {
      text = `${black ? 'Black' : 'White'} castles kingside`
    } else {
      const promoMatch = core.match(/=([QRBN])$/)
      const promo = promoMatch ? promoMatch[1] : ''
      const body = promo ? core.slice(0, -2) : core
      const pieceChar = /^[KQRBN]/.test(body) ? body[0] : ''
      const rest = pieceChar ? body.slice(1) : body
      const pieceName = pieceChar ? PLAIN_NAMES[pieceChar] : 'Pawn'
      const xIdx = rest.indexOf('x')
      if (xIdx >= 0) {
        const dest = rest.slice(xIdx + 1)
        const fromHint = rest.slice(0, xIdx)
        text = promo
          ? `${pieceName} captures and promotes to ${PLAIN_NAMES[promo]} on ${dest}`
          : fromHint && !pieceChar
          ? `${pieceName} ${fromHint} captures on ${dest}`
          : `${pieceName} captures on ${dest}`
      } else {
        const dest = rest.slice(-2)
        text = promo
          ? `${pieceName} promotes to ${PLAIN_NAMES[promo]} on ${dest}`
          : `${pieceName} to ${dest}`
      }
    }
    return hasPrefix ? `${prefix} ${text}${suffix}` : `${text}${suffix}`
  }
  return entry
}
