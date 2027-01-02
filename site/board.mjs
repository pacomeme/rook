// The engine owns the position. Only focus, selection and direct manipulation live here.
import { sets } from './pieces.mjs'

const names = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' }
const file = i => i % 8
const row = i => Math.floor(i / 8)
const square = i => 'abcdefgh'[file(i)] + (8 - row(i))
const color = piece => piece === piece.toUpperCase() ? 'white' : 'black'

function buildGrid(root) {
  root.tabIndex = -1
  root.setAttribute('role', 'grid')
  root.setAttribute('aria-label', 'Chessboard')
  root.setAttribute('aria-description', 'Arrow keys move focus. Space or Enter selects or moves a piece. Escape cancels.')
  const cells = []
  for (let y = 0; y < 8; y++) {
    const rank = document.createElement('div')
    rank.setAttribute('role', 'row')
    for (let x = 0; x < 8; x++) {
      const cell = document.createElement('div')
      cell.setAttribute('role', 'gridcell')
      cell.className = (x + y) % 2 ? 'dark' : 'light'
      const marks = document.createElement('span')
      marks.setAttribute('aria-hidden', 'true')
      cell.append(marks)
      rank.append(cell)
      cells.push(cell)
    }
    root.append(rank)
  }
  return cells
}

function setPiece(cell, piece, pieces, changedSet) {
  if (!changedSet && cell.dataset.piece === piece) return
  cell.dataset.piece = piece
  cell.dataset.pieceColor = piece ? color(piece) : ''
  cell.dataset.pieceKind = piece ? piece.toUpperCase() : ''
  const previous = cell.querySelector('img:not(.ghost):not(.guide-ghost)')
  if (!piece) {
    previous?.remove()
    return
  }
  const img = previous ?? document.createElement('img')
  img.alt = ''
  img.draggable = false
  img.src = pieces[piece]
  if (!previous) cell.append(img)
}

function maskHas(lo, hi, sq) {
  return sq < 32 ? Boolean((lo >>> sq) & 1) : Boolean((hi >>> (sq - 32)) & 1)
}

// Only committed moves reach this point. The old board still tells us what
// disappeared, including the pawn beside an en passant destination.
function transition(before, after) {
  const { from, to } = after.last
  const piece = before.cells[from]
  const pawn = piece.toUpperCase() === 'P'
  const isKing = piece.toUpperCase() === 'K'
  const targetPiece = before.cells[to]
  const isKxr = isKing && Boolean(targetPiece) && targetPiece.toUpperCase() === 'R' && color(targetPiece) === color(piece)
  const castle = isKxr || (isKing && Math.abs(from - to) === 2)
  let kingDest = to
  let rookFrom = null
  let rookDest = null
  if (castle) {
    const base = row(from) * 8
    const kingside = to > from
    kingDest = base + (kingside ? 6 : 2)
    rookDest = base + (kingside ? 5 : 3)
    rookFrom = isKxr ? to : base + (kingside ? 7 : 0)
  }
  const victim = castle ? null : (targetPiece ? to : pawn && file(from) !== file(to)
    ? row(from) * 8 + file(to) : null)
  return { from, to, kingDest, rookFrom, rookDest, piece, victim, castle, promotion: pawn && piece !== after.cells[to] }
}

// A soft, filtered contact excites several quickly damped, inharmonic modes.
// Four cached grains keep repeated moves from sounding mechanically identical.
function wood(context, frequency, set) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.12), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const overtone = set === 'Prism' ? 2.65 : 2.37
  let grain = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / context.sampleRate
    const phase = 2 * Math.PI * frequency * t
    grain += 0.18 * (Math.random() * 2 - 1 - grain)
    samples[i] = (1 - Math.exp(-3500 * t)) * (
      0.24 * Math.sin(phase) * Math.exp(-75 * t) +
      0.12 * Math.sin(phase * overtone) * Math.exp(-135 * t) +
      0.06 * Math.sin(phase * 4.11) * Math.exp(-240 * t) +
      0.30 * grain * Math.exp(-270 * t))
  }
  return buffer
}

function contacts() {
  let context
  const buffers = new Map()
  return ({ castle, victim, promotion }, check, delay, outcome = null, set = 'Graphite') => {
    if (!window.AudioContext || document.hidden) return
    try {
      context ??= new window.AudioContext()
      if (context.state === 'suspended') {
        if (navigator.userActivation && !navigator.userActivation.isActive) return
        context.resume().catch(error => console.warn('Rook sound unavailable', error))
      }
      const at = context.currentTime + delay
      const scale = set === 'Atelier' ? 1.08 : set === 'Prism' ? 1.18 : 1
      function tap(offset, frequency, volume) {
        const variation = Math.floor(Math.random() * 4)
        const key = `${set}:${frequency}:${variation}`
        if (!buffers.has(key)) buffers.set(key, wood(context, frequency * scale * (0.97 + variation * 0.02), set))
        const source = context.createBufferSource()
        source.buffer = buffers.get(key)
        const gain = context.createGain()
        gain.gain.value = volume
        source.connect(gain).connect(context.destination)
        source.start(at + offset)
      }
      if (outcome === 'win') {
        tap(0, 300, 0.58)
        tap(0.075, 445, 0.52)
        tap(0.145, 525, 0.44)
      } else if (outcome === 'draw') {
        tap(0, 325, 0.42)
        tap(0.085, 300, 0.38)
      } else if (promotion) {
        tap(0, 370, 0.50)
        tap(0.048, 485, 0.58)
      } else if (castle) {
        tap(0, check ? 345 : 310, 0.62)
        tap(0.065, 375, 0.48)
      } else if (victim !== null) {
        tap(0, 490, 0.35)
        tap(0.021, check ? 340 : 285, 0.70)
      } else {
        tap(0, check ? 410 : 350, check ? 0.64 : 0.55)
      }
    } catch (error) {
      console.warn('Rook sound unavailable', error)
    }
  }
}

export function createBoard(root, play) {
  const cells = buildGrid(root)
  const guide = root.querySelector('#guide')
  const underline = document.createElement('i')
  underline.className = 'underline'
  underline.setAttribute('aria-hidden', 'true')
  const contact = contacts()
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let state, flipped, hints, position, ply
  let studyMode = false
  let currentTip = null
  let cursor = 52
  let selected = null
  let preselect = null
  let queuedPremove = null
  let held = null
  let dropOffset = null
  let glide = null
  let userMarks = []
  let markDrag = null
  let tapHandler = null
  let fogActive = null

  const paletteColor = (kind) => {
    const oi = document.body.dataset.contrast === 'okabe-ito'
    if (kind === 'alert') return oi ? '#D55E00' : '#ff9792'
    if (kind === 'soft') return oi ? '#56B4E9' : '#8ecae6'
    if (kind === 'sage') return oi ? '#009E73' : '#8cd8a0'
    return oi ? '#0072B2' : '#ffb577'
  }

  // A half-turn is its own inverse. DOM order always follows the visible rows.
  const orient = i => flipped ? 63 - i : i
  const guideCheck = guide.querySelector('#guide-check')
  const guideLens = guide.querySelector('#guide-lens')
  const guidePlan = guide.querySelector('#guide-plan')
  const guideStudy = guide.querySelector('#guide-study')
  const guideMarks = guide.querySelector('#guide-marks')
  const guideFocal = guide.querySelector('#guide-focal')
  const guideSuggestion = guide.querySelector('#guide-suggestion')
  const guideRefutation = guide.querySelector('#guide-refutation')

  function markColor(event) {
    if (event.ctrlKey || event.metaKey || (event.shiftKey && event.altKey)) return '#8ecae6'
    if (event.shiftKey) return '#ff9792'
    if (event.altKey) return '#8cd8a0'
    return '#ffb577'
  }

  function premoveTarget(piece, origin, target) {
    if (!piece || origin < 0 || origin >= 64 || target < 0 || target >= 64 || origin === target) return null
    const ox = file(origin), oy = row(origin), tx = file(target), ty = row(target)
    const dx = Math.abs(tx - ox), dy = Math.abs(ty - oy)
    const white = color(piece) === 'white'
    switch (piece.toUpperCase()) {
      case 'P': {
        const forward = white ? -1 : 1
        const step = ty - oy
        if (step === forward && dx <= 1) return target
        if (oy === (white ? 6 : 1) && step === forward * 2 && dx === 0) return target
        return null
      }
      case 'N': return dx * dy === 2 ? target : null
      case 'B': return dx === dy ? target : null
      case 'R': return dx === 0 || dy === 0 ? target : null
      case 'Q': return dx === dy || dx === 0 || dy === 0 ? target : null
      case 'K': {
        if (dx <= 1 && dy <= 1) return target
        const home = white ? 7 : 0
        if (oy === home && ty === home && ox === 4) {
          if (tx === 6 || tx === 7) return home * 8 + 6
          if (tx === 2 || tx === 0) return home * 8 + 2
        }
        return null
      }
      default: return null
    }
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(guide.namespaceURI, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
    return node
  }

  function syncGuideVisibility() {
    const hasOverlay = Boolean(
      guideLens?.childElementCount ||
      guidePlan?.childElementCount ||
      guideStudy?.childElementCount,
    )
    guide.toggleAttribute('hidden', !currentTip && userMarks.length === 0 && !markDrag && !guideCheck.childElementCount && !hasOverlay)
  }

  function renderLensOverlay(lens) {
    if (!guideLens) return
    guideLens.replaceChildren()
    if (!lens?.active || previewing) return syncGuideVisibility()
    // 1. Rule of the Square (subtle sky/amber wash around the bounding box)
    if (Array.isArray(lens.squareOfPawn) && lens.squareOfPawn.length) {
      let minF = 7, maxF = 0, minR = 7, maxR = 0
      for (const sq of lens.squareOfPawn) {
        if (sq < 0 || sq >= 64) continue
        const s = orient(sq)
        const f = file(s), r = row(s)
        if (f < minF) minF = f
        if (f > maxF) maxF = f
        if (r < minR) minR = r
        if (r > maxR) maxR = r
      }
      guideLens.append(svgEl('rect', {
        x: minF * 100 + 4,
        y: minR * 100 + 4,
        width: (maxF - minF + 1) * 100 - 8,
        height: (maxR - minR + 1) * 100 - 8,
        rx: 8,
        fill: '#8ecae6',
        'fill-opacity': 0.11,
        stroke: '#8ecae6',
        'stroke-opacity': 0.55,
        'stroke-width': 3,
        'stroke-dasharray': '10 8',
      }))
    }
    // 2. Rook Cut-off stripe
    if (Array.isArray(lens.cutoff) && lens.cutoff.length) {
      for (const sq of lens.cutoff) {
        if (sq < 0 || sq >= 64) continue
        const s = orient(sq)
        guideLens.append(svgEl('rect', {
          x: file(s) * 100 + 2,
          y: row(s) * 100 + 2,
          width: 96,
          height: 96,
          fill: '#58c4c6',
          'fill-opacity': 0.13,
          stroke: '#58c4c6',
          'stroke-opacity': 0.3,
          'stroke-width': 1.5,
        }))
      }
    }
    // 3. Key Squares (amber diamonds)
    if (Array.isArray(lens.keySquares) && lens.keySquares.length) {
      for (const sq of lens.keySquares) {
        if (sq < 0 || sq >= 64) continue
        const s = orient(sq)
        const cx = file(s) * 100 + 50, cy = row(s) * 100 + 50
        guideLens.append(svgEl('polygon', {
          points: `${cx},${cy - 18} ${cx + 18},${cy} ${cx},${cy + 18} ${cx - 18},${cy}`,
          fill: '#ffb577',
          'fill-opacity': 0.32,
          stroke: '#ffb577',
          'stroke-opacity': 0.85,
          'stroke-width': 2.5,
        }))
      }
    }
    // 4. Opposition connecting line
    if (lens.opposition && Number.isInteger(lens.opposition.attacker) && Number.isInteger(lens.opposition.defender)) {
      const a = orient(lens.opposition.attacker)
      const d = orient(lens.opposition.defender)
      const x1 = file(a) * 100 + 50, y1 = row(a) * 100 + 50
      const x2 = file(d) * 100 + 50, y2 = row(d) * 100 + 50
      guideLens.append(
        svgEl('line', {
          x1, y1, x2, y2,
          stroke: '#101316',
          'stroke-opacity': 0.45,
          'stroke-width': 8,
          'stroke-linecap': 'round',
        }),
        svgEl('line', {
          x1, y1, x2, y2,
          stroke: '#ffb577',
          'stroke-opacity': 0.85,
          'stroke-width': 4,
          'stroke-dasharray': '10 8',
          'stroke-linecap': 'round',
        }),
      )
    }
    syncGuideVisibility()
  }

  function renderPlanOverlay(arrows) {
    if (!guidePlan) return
    guidePlan.replaceChildren()
    if (!Array.isArray(arrows) || !arrows.length || previewing) return syncGuideVisibility()
    const palette = { PawnBreak: '#ffb577', Maneuver: '#58c4c6', Target: '#ff9792' }
    for (const a of arrows) {
      if (!Number.isInteger(a?.from) || !Number.isInteger(a?.to) || a.from === a.to) continue
      const col = palette[a.kind] || '#ffb577'
      const { shaft, head } = arrowGeometry(orient(a.from), orient(a.to), 10)
      const g = svgEl('g', { opacity: 0.72 })
      const base = { d: shaft, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
      g.append(
        svgEl('path', { ...base, stroke: '#101316', 'stroke-width': 11, 'stroke-opacity': 0.55 }),
        svgEl('path', { ...base, stroke: col, 'stroke-width': 6.5 }),
        svgEl('path', { d: head, fill: col, stroke: '#101316', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }),
      )
      guidePlan.append(g)
    }
    syncGuideVisibility()
  }

  function renderStudyOverlay(marks) {
    if (!guideStudy) return
    guideStudy.replaceChildren()
    if (!marks || previewing) return syncGuideVisibility()
    const palette = {
      G: paletteColor('sage'),
      R: paletteColor('alert'),
      Y: paletteColor('accent'),
      B: paletteColor('soft'),
    }
    for (const sq of marks.squares ?? []) {
      if (!Number.isInteger(sq?.square) || sq.square < 0 || sq.square >= 64) continue
      const col = palette[sq.color] || palette.G
      const s = orient(sq.square)
      const cx = file(s) * 100 + 50, cy = row(s) * 100 + 50
      guideStudy.append(
        svgEl('circle', { cx, cy, r: 43, fill: col, 'fill-opacity': 0.16, stroke: '#101316', 'stroke-width': 9, 'stroke-opacity': 0.35 }),
        svgEl('circle', { cx, cy, r: 42, fill: 'none', stroke: col, 'stroke-width': 5.5, opacity: 0.88 }),
      )
    }
    for (const a of marks.arrows ?? []) {
      if (!Number.isInteger(a?.from) || !Number.isInteger(a?.to) || a.from === a.to) continue
      const col = palette[a.color] || palette.G
      const { shaft, head } = arrowGeometry(orient(a.from), orient(a.to), 8)
      const g = svgEl('g', { opacity: 0.78 })
      const base = { d: shaft, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
      g.append(
        svgEl('path', { ...base, stroke: '#101316', 'stroke-width': 11, 'stroke-opacity': 0.5 }),
        svgEl('path', { ...base, stroke: col, 'stroke-width': 6.8 }),
        svgEl('path', { d: head, fill: col, stroke: '#101316', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }),
      )
      guideStudy.append(g)
    }
    syncGuideVisibility()
  }

  function attackersOf(cells, targetSq, byWhite, skipSq = -1) {
    const res = []
    const tx = file(targetSq), ty = row(targetSq)
    const [pawn, knight, king, bishop, rook, queen] = byWhite ? 'PNKBRQ' : 'pnkbrq'
    const py = ty + (byWhite ? 1 : -1)
    if (py >= 0 && py < 8) {
      for (const dx of [-1, 1]) {
        const px = tx + dx
        if (px >= 0 && px < 8 && cells[py * 8 + px] === pawn) res.push(py * 8 + px)
      }
    }
    for (const [dx, dy] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const nx = tx + dx, ny = ty + dy
      if (nx >= 0 && nx < 8 && ny >= 0 && ny < 8 && cells[ny * 8 + nx] === knight) res.push(ny * 8 + nx)
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const nx = tx + dx, ny = ty + dy
        if (nx >= 0 && nx < 8 && ny >= 0 && ny < 8 && cells[ny * 8 + nx] === king) res.push(ny * 8 + nx)
      }
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ortho = !dx || !dy
      for (let nx = tx + dx, ny = ty + dy; nx >= 0 && nx < 8 && ny >= 0 && ny < 8; nx += dx, ny += dy) {
        const sq = ny * 8 + nx
        if (sq === skipSq) continue
        const p = cells[sq]
        if (!p) continue
        if (p === queen || p === (ortho ? rook : bishop)) res.push(sq)
        break
      }
    }
    return res
  }

  function renderCheckAndMate() {
    guideCheck.replaceChildren()
    for (const cell of cells) cell.classList.remove('mate-dim', 'mate-escape')
    if (!state?.check || previewing) return syncGuideVisibility()
    const kSq = state.cells.indexOf(state.turn === 'white' ? 'K' : 'k')
    if (kSq < 0) return syncGuideVisibility()
    const byWhite = state.turn !== 'white'
    const checkers = attackersOf(state.cells, kSq, byWhite)
    const ks = orient(kSq)
    const kx = 100 * file(ks) + 50, ky = 100 * row(ks) + 50
    guideCheck.append(svgEl('circle', {
      cx: kx, cy: ky, r: 43, fill: '#ff9792', 'fill-opacity': 0.16,
      stroke: '#ff9792', 'stroke-opacity': 0.62, 'stroke-width': 3.5,
    }))
    for (const cSq of checkers) {
      const cs = orient(cSq)
      const cx = 100 * file(cs) + 50, cy = 100 * row(cs) + 50
      const dx = kx - cx, dy = ky - cy, len = Math.hypot(dx, dy) || 1
      const ux = dx / len, uy = dy / len
      const d = `M${(cx + ux * 24).toFixed(1)} ${(cy + uy * 24).toFixed(1)}L${(kx - ux * 38).toFixed(1)} ${(ky - uy * 38).toFixed(1)}`
      const base = { d, fill: 'none', 'stroke-linecap': 'round' }
      const ray = { ...base, stroke: '#ff9792', 'stroke-opacity': 0.6, 'stroke-width': 5.5 }
      if (state.cells[cSq].toUpperCase() === 'N') ray['stroke-dasharray'] = '10 9'
      guideCheck.append(
        svgEl('path', { ...base, stroke: '#101316', 'stroke-opacity': 0.3, 'stroke-width': 10 }),
        svgEl('path', ray),
      )
    }
    if (state.over && /Checkmate/i.test(state.status)) {
      const net = new Set([kSq, ...checkers])
      const escape = new Set()
      const kCol = file(kSq), kRow = row(kSq)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = kCol + dx, ny = kRow + dy
          if (nx < 0 || nx >= 8 || ny < 0 || ny >= 8) continue
          const nSq = ny * 8 + nx, occ = state.cells[nSq]
          if (occ && color(occ) === state.turn) continue
          const ctrl = attackersOf(state.cells, nSq, byWhite, kSq)
          if (ctrl.length) {
            escape.add(nSq)
            for (const a of ctrl) net.add(a)
          }
        }
      }
      for (const sq of escape) cellAt(sq).classList.add('mate-escape')
      for (let i = 0; i < 64; i++) {
        if (state.cells[i] && !net.has(i)) cellAt(i).classList.add('mate-dim')
      }
    }
    syncGuideVisibility()
  }

  function renderMarks() {
    guideMarks.replaceChildren()
    const items = markDrag
      ? [...userMarks.map(m => ({ ...m, opacity: 0.84 })), { from: markDrag.from, to: markDrag.to, color: markDrag.color, opacity: 0.56 }]
      : userMarks.map(m => ({ ...m, opacity: 0.84 }))
    for (const m of items) {
      const g = svgEl('g', { opacity: m.opacity })
      if (m.from === m.to) {
        const s = orient(m.from)
        const cx = 100 * file(s) + 50, cy = 100 * row(s) + 50
        g.append(
          svgEl('circle', { cx, cy, r: 44, fill: m.color, 'fill-opacity': 0.14, stroke: '#101316', 'stroke-width': 10, 'stroke-opacity': 0.42 }),
          svgEl('circle', { cx, cy, r: 43, fill: 'none', stroke: m.color, 'stroke-width': 6.5 }),
        )
      } else {
        const { shaft, head } = arrowGeometry(orient(m.from), orient(m.to))
        const base = { d: shaft, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
        g.append(
          svgEl('path', { ...base, stroke: '#101316', 'stroke-width': 12 }),
          svgEl('path', { ...base, stroke: m.color, 'stroke-width': 7.5 }),
          svgEl('path', { d: head, fill: m.color, stroke: '#101316', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
        )
      }
      guideMarks.append(g)
    }
    syncGuideVisibility()
  }

  function clearMarks() {
    if (!userMarks.length && !markDrag) return
    userMarks = []
    markDrag = null
    renderMarks()
  }

  function clearPremove() {
    if (!queuedPremove && preselect === null) return
    queuedPremove = null
    preselect = null
    if (state) markSelection()
  }

  function takePremove() {
    const next = queuedPremove
    queuedPremove = null
    preselect = null
    if (state) markSelection()
    return next
  }

  function arrowGeometry(a, z, tipPull = 6) {
    const x1 = 100 * file(a) + 50
    const y1 = 100 * row(a) + 50
    const x2 = 100 * file(z) + 50
    const y2 = 100 * row(z) + 50
    const dx = x2 - x1
    const dy = y2 - y1
    const stop = tipPull + 18
    let shaft, ux, uy
    if (Math.abs(dx * dy) === 20000) {
      const sx = Math.sign(dx)
      const sy = Math.sign(dy)
      if (Math.abs(dx) > Math.abs(dy)) {
        ux = 0
        uy = sy
        shaft = `M${x1 + sx * 28} ${y1}L${x2 - sx * 32} ${y1}Q${x2} ${y1} ${x2} ${y1 + sy * 32}L${x2} ${y2 - sy * stop}`
      } else {
        ux = sx
        uy = 0
        shaft = `M${x1} ${y1 + sy * 28}L${x1} ${y2 - sy * 32}Q${x1} ${y2} ${x1 + sx * 32} ${y2}L${x2 - sx * stop} ${y2}`
      }
    } else {
      const len = Math.hypot(dx, dy) || 1
      ux = dx / len
      uy = dy / len
      shaft = `M${x1 + ux * 28} ${y1 + uy * 28}L${x2 - ux * stop} ${y2 - uy * stop}`
    }
    const tipX = x2 - ux * tipPull
    const tipY = y2 - uy * tipPull
    const bx = x2 - ux * (tipPull + 20)
    const by = y2 - uy * (tipPull + 20)
    const px = -uy * 13
    const py = ux * 13
    const head = `M${tipX} ${tipY}L${bx + px} ${by + py}L${bx - px} ${by - py}Z`
    return { shaft, head }
  }

  function setArrow(group, from, to, tipPull = 6) {
    const { shaft, head } = arrowGeometry(orient(from), orient(to), tipPull)
    group.querySelector('.casing').setAttribute('d', shaft)
    group.querySelector('.shaft').setAttribute('d', shaft)
    group.querySelector('.head').setAttribute('d', head)
  }

  function clearGuideCues() {
    for (const el of root.querySelectorAll('.guide-ghost')) el.remove()
    for (const el of root.querySelectorAll('.hint-source')) el.classList.remove('hint-source')
  }

  function pointOut(move, setName) {
    currentTip = move || null
    clearGuideCues()
    for (const cell of cells) cell.classList.remove('threat-focus')
    const isThreat = Boolean(move?.threat)
    root.classList.toggle('threat-lens', isThreat)
    guideSuggestion.toggleAttribute('hidden', true)
    guideRefutation.toggleAttribute('hidden', true)
    guideFocal.replaceChildren()
    syncGuideVisibility()
    if (!move) return
    const hasSuggestion = Number.isInteger(move.from) && move.from >= 0 && move.from < 64 &&
      Number.isInteger(move.to) && move.to >= 0 && move.to < 64 && move.from !== move.to
    guideFocal.setAttribute('stroke', isThreat ? '#ff9792' : '#ffb577')
    guideSuggestion.toggleAttribute('hidden', isThreat || !hasSuggestion)
    let hasGhost = false
    if (move.nudgeOnly && Number.isInteger(move.from) && move.from >= 0 && move.from < 64) {
      cellAt(move.from).querySelector('img:not(.ghost):not(.guide-ghost)')?.classList.add('hint-source')
    } else if (!move.nudgeOnly && hasSuggestion) {
      const piece = state?.cells[move.from]
      const pieces = sets[setName || root.parentElement.dataset.set]
      if (piece && pieces) {
        const code = move.promotion
          ? (color(piece) === 'white' ? move.promotion.toUpperCase() : move.promotion.toLowerCase())
          : piece
        if (pieces[code]) {
          const ghost = document.createElement('img')
          ghost.className = 'guide-ghost'
          ghost.alt = ''
          ghost.draggable = false
          ghost.setAttribute('aria-hidden', 'true')
          ghost.src = pieces[code]
          cellAt(move.to).append(ghost)
          hasGhost = true
        }
      }
    }
    if (!isThreat && hasSuggestion) {
      const a = orient(move.from)
      const source = guideSuggestion.querySelector('rect')
      source.setAttribute('x', 100 * file(a) + 3)
      source.setAttribute('y', 100 * row(a) + 3)
      source.toggleAttribute('hidden', Boolean(move.blunder))
      guideSuggestion.setAttribute('opacity', move.blunder ? '.55' : '.84')
      const showArrow = !move.nudgeOnly
      for (const part of guideSuggestion.querySelectorAll('.casing, .shaft, .head')) {
        part.toggleAttribute('hidden', !showArrow)
      }
      if (showArrow) setArrow(guideSuggestion, move.from, move.to, hasGhost ? 14 : 6)
    }
    if (isThreat && hasSuggestion) {
      cellAt(move.from).classList.add('threat-focus')
      cellAt(move.to).classList.add('threat-focus')
    }

    for (const sq of move.focal ?? []) {
      if (!Number.isInteger(sq) || sq < 0 || sq >= 64) continue
      // Stage-1 nudge must never highlight the destination square.
      if (move.nudgeOnly && sq === move.to) continue
      if (isThreat) cellAt(sq).classList.add('threat-focus')
      const s = orient(sq)
      if (isThreat) {
        const wash = document.createElementNS(guide.namespaceURI, 'rect')
        wash.setAttribute('x', String(100 * file(s) + 3))
        wash.setAttribute('y', String(100 * row(s) + 3))
        wash.setAttribute('width', '94')
        wash.setAttribute('height', '94')
        wash.setAttribute('rx', '5')
        wash.setAttribute('fill', '#ff9792')
        wash.setAttribute('fill-opacity', '.14')
        wash.setAttribute('stroke', 'none')
        guideFocal.append(wash)
      }
      // Match the native corner marks. Keep the piece, file and rank readable.
      const corners = document.createElementNS(guide.namespaceURI, 'path')
      corners.setAttribute('transform', `translate(${100 * file(s)} ${100 * row(s)})`)
      corners.setAttribute('d', 'M28 5H5V28 M72 5H95V28 M5 72V95H28 M95 72V95H72')
      const outline = corners.cloneNode()
      outline.setAttribute('stroke', '#101316')
      outline.setAttribute('stroke-width', '5')
      outline.setAttribute('stroke-opacity', '.55')
      guideFocal.append(outline, corners)
    }

    // Threat Lens reuses the coral arrow directly; otherwise show previewReply.
    const ref = isThreat && hasSuggestion ? { from: move.from, to: move.to } : move.previewReply
    const hasRefutation = ref && Number.isInteger(ref.from) && ref.from >= 0 && ref.from < 64 &&
      Number.isInteger(ref.to) && ref.to >= 0 && ref.to < 64 && ref.from !== ref.to
    guideRefutation.setAttribute('opacity', isThreat ? '.76' : '.88')
    guideRefutation.toggleAttribute('hidden', !hasRefutation)
    if (hasRefutation) setArrow(guideRefutation, ref.from, ref.to, isThreat && hasGhost ? 14 : 6)
  }
  const cellAt = i => cells[orient(i)]
  let previewing = false
  const playable = () => state && !previewing && !state.bot && !state.over && state.panel === 'Closed'
  const canPremove = () => Boolean(state && state.bot && !state.over && state.panel === 'Closed' && !studyMode)
  const owns = i => state.cells[i] !== '' && color(state.cells[i]) === state.turn
  const ownsHuman = i => state.cells[i] !== '' && color(state.cells[i]) === state.human
  const legal = i => selected !== null && state.legal.some(([a, b]) => a === selected && b === i)
  function castleTarget(from, to) {
    if (from === null || to === null || from === to || row(from) !== row(to)) return null
    const a = state.cells[from]
    const b = state.cells[to]
    if (!a || !b || color(a) !== state.turn || color(b) !== state.turn) return null
    if (a.toUpperCase() !== 'K' || b.toUpperCase() !== 'R') return null
    if (state.legal.some(([orig, dst]) => orig === from && dst === to)) return to
    const dest = to > from ? from + 2 : from - 2
    return state.legal.some(([orig, dst]) => orig === from && dst === dest) ? dest : null
  }
  const resolveTarget = i => {
    if (i === null || selected === null) return null
    const castle = castleTarget(selected, i)
    if (castle !== null) return castle
    return legal(i) ? i : null
  }

  function focus() {
    cellAt(cursor).focus({ preventScroll: true })
  }

  function aim(i) {
    cellAt(cursor).tabIndex = -1
    cursor = i
    cellAt(i).tabIndex = 0
    if (document.activeElement !== cellAt(i)) focus()
  }

  function markSelection() {
    const prePiece = preselect !== null ? state.cells[preselect] : ''
    for (const [slot, cell] of cells.entries()) {
      const i = orient(slot)
      const fogged = Boolean(fogActive && !maskHas(fogActive.lo, fogActive.hi, i))
      const target = !fogged && selected !== null && legal(i)
      // A legal diagonal pawn move to an empty square is en passant.
      // In Chess960, king-on-own-rook castling is not a capture.
      const enemyHere = state.cells[i] !== '' && color(state.cells[i]) !== state.turn
      const capture = target && (enemyHere ||
        (state.cells[selected].toUpperCase() === 'P' && file(i) !== file(selected)))
      const piece = fogged ? '' : state.cells[i]
      const side = color(piece) === 'white' ? 'White' : 'Black'
      const occupant = fogged ? 'fogged' : (piece ? `${side} ${names[piece.toUpperCase()]}` : 'empty')
      let label = `${square(i)}, ${occupant}`
      if (cell.classList.contains('check')) label += ', in check'
      if (target) label += capture ? ', legal capture' : ', legal destination'
      cell.setAttribute('aria-label', label)
      cell.setAttribute('aria-selected', String(i === selected))
      cell.classList.toggle('dot', hints && target && !capture)
      cell.classList.toggle('ring', hints && capture)
      cell.classList.toggle('premove-from', queuedPremove?.from === i)
      cell.classList.toggle('premove-to', queuedPremove?.to === i)
      cell.classList.toggle('premove-selected', preselect === i)
      const preDest = hints && preselect !== null && premoveTarget(prePiece, preselect, i) === i
      cell.classList.toggle('pretarget', preDest)
    }
  }

  function settle() {
    if (!glide) return
    for (const animation of glide.animations) {
      animation.onfinish = null
      animation.cancel()
    }
    for (const img of glide.extras) img.remove()
    glide = null
    motion.removeEventListener('change', settle)
    document.removeEventListener('visibilitychange', settle)
    document.removeEventListener('pointerdown', settle, true)
    document.removeEventListener('keydown', settle, true)
  }

  function animateMove({ from, to, kingDest, rookFrom, rookDest, piece, victim, promotion, castle }, before, pieces, drop) {
    const destSq = castle ? kingDest : to
    const img = cellAt(destSq).querySelector('img:not(.ghost):not(.guide-ghost)')
    if (!img?.animate || motion.matches || document.hidden) return 0
    glide = { animations: [], extras: [] }
    const weights = {
      N: { h: 1.75, d: 130, sh: 1.15, s: 1 },
      P: { h: 0.45, d: 95, sh: 0.85, s: 0.8 },
      Q: { h: 0.85, d: 125, sh: 1.0, s: 1.2 },
      R: { h: 0.85, d: 125, sh: 1.0, s: 1.2 },
      B: { h: 1.05, d: 115, sh: 1.0, s: 1 },
      K: { h: 0.95, d: 115, sh: 1.0, s: 1.1 },
    }
    const w = weights[piece.toUpperCase()] ?? weights.B
    const timing = { duration: drop ? 110 : w.d, easing: 'cubic-bezier(.333,.667,.667,1)', fill: 'both' }
    function run(node, frames, opts = timing) {
      const animation = node.animate(frames, opts)
      glide.animations.push(animation)
      return animation
    }
    function extra(i, code) {
      const ghost = img.cloneNode()
      ghost.src = pieces[code]
      ghost.setAttribute('aria-hidden', 'true')
      cellAt(i).append(ghost)
      glide.extras.push(ghost)
      return ghost
    }
    // Translate in artwork units so the path resizes with the board. A 72pt
    // square contains a 64pt image, lifted 3pt on the bottom rank.
    const y = i => row(i) * 72 - (row(i) === 7 ? 3 : 0)
    function path(a, b, height, zIndex, shadow = 1, settleScale = 1) {
      const dx = drop ? drop.x : (file(orient(a)) - file(orient(b))) * 72 / 64 * 100
      const dy = drop ? drop.y : (y(orient(a)) - y(orient(b))) / 64 * 100
      return [0, 0.25, 0.5, 0.74, 0.92, 0.98, 1].map(offset => {
        // Touch down at 72% of elapsed time (92% of eased travel).
        const t = Math.min(1, offset / 0.92)
        const lift = height * (drop ? 1 - t : 4 * t * (1 - t))
        const compression = offset === 0.92 ? Math.min(1, height) * settleScale : 0
        const x = dx * (1 - offset)
        const y = dy * (1 - offset) - lift * 8 + compression
        return {
          offset, zIndex,
          transform: `translate(${x}%, ${y}%) scale(${1 + lift * 0.065 - compression * 0.014})`,
          filter: `drop-shadow(0 ${lift * shadow}cqw ${lift * 0.65 * shadow}cqw rgb(16 19 22 / ${Math.min(0.42, lift * 0.29 * shadow)}))`,
        }
      })
    }
    if (!drop && victim !== null) {
      run(extra(victim, before.cells[victim]), [
        { offset: 0.56, opacity: 1, transform: 'scale(1)' },
        { offset: 0.94, opacity: 0, transform: 'scale(.84)' },
        { opacity: 0, transform: 'scale(.84)' },
      ])
    }
    let rookAnim = null
    if (!drop && castle && rookFrom !== null && rookDest !== null && rookFrom !== rookDest) {
      const rookImg = cellAt(rookDest).querySelector('img:not(.ghost):not(.guide-ghost)')
      if (rookImg) {
        rookAnim = run(rookImg, path(rookFrom, rookDest, 0.35, 2, 0.8, 1),
          { duration: w.d, easing: 'cubic-bezier(.22,.68,.36,1)', fill: 'both' })
      }
    }
    let primaryAnim = null
    if (!castle || from !== destSq) {
      const frames = drop ? path(from, destSq, 1, 3) : path(from, destSq, w.h, 3, w.sh, w.s)
      // Reveal the reply when settle() clears the attempted move's glide.
      if (currentTip?.previewReply) run(guideRefutation, [{ opacity: 0 }, { opacity: 0 }])
      if (promotion) {
        for (const frame of frames) frame.opacity = Math.max(0, Math.min(1, (frame.offset - 0.74) / 0.24))
        run(extra(destSq, piece), frames.map(frame => ({ ...frame, opacity: 1 - frame.opacity })))
      }
      primaryAnim = run(img, frames)
    }
    const finishTarget = primaryAnim ?? rookAnim
    if (!finishTarget) {
      glide = null
      return 0
    }
    finishTarget.onfinish = settle
    motion.addEventListener('change', settle)
    document.addEventListener('visibilitychange', settle)
    document.addEventListener('pointerdown', settle, true)
    document.addEventListener('keydown', settle, true)
    // Contact comes just before the lift settles. Web Audio uses seconds.
    return drop ? 0 : timing.duration / 1000 * 0.72
  }

  function render(next, options) {
    const before = state
    const key = next.turn + next.cells.join('.')
    const changed = key !== position || ply !== next.moves.length
    const advanced = ply !== undefined && next.moves.length === ply + 1
    const focused = root.contains(document.activeElement)
    const wasBot = Boolean(before?.bot)
    if (changed || flipped !== options.flipped || next.panel !== 'Closed' || !options.animate) settle()
    if (changed || flipped !== options.flipped || next.panel !== 'Closed' || next.over || (next.bot && !wasBot)) endHold()
    state = next
    previewing = Boolean(options.preview)
    if (options.study !== undefined) studyMode = Boolean(options.study)
    const flipChanged = flipped !== options.flipped
    flipped = options.flipped
    if (changed || next.panel !== 'Closed') {
      userMarks = []
      markDrag = null
    }
    if (changed || flipChanged || next.panel !== 'Closed') renderMarks()
    hints = options.hints
    position = key
    ply = next.moves.length
    if (changed || state.over || state.bot) selected = null
    if (state.over || state.panel !== 'Closed' || studyMode) {
      preselect = null
      queuedPremove = null
    } else if (wasBot && !state.bot && !queuedPremove && preselect !== null) {
      if (owns(preselect)) selected = preselect
      preselect = null
    }
    if (changed) cursor = state.turn === 'white' ? 52 : 12
    root.setAttribute('aria-disabled', String(!playable() && !tapHandler))
    root.classList.toggle('coordinates', options.coordinates)
    root.classList.toggle('tap-mode', Boolean(tapHandler))
    root.dataset.visibility = options.peeking ? 'Full' : (options.visibility || 'Full')
    fogActive = !previewing && options.fogMask ? options.fogMask : null
    const maze = !previewing ? (options.maze ?? null) : null
    const game = root.parentElement
    const changedSet = game.dataset.set !== options.set
    if (changedSet) game.dataset.set = options.set
    const king = state.turn === 'white' ? 'K' : 'k'
    for (const [slot, cell] of cells.entries()) {
      const i = orient(slot)
      const name = square(i)
      const visible = !fogActive || maskHas(fogActive.lo, fogActive.hi, i)
      const displayPiece = maze
        ? (i === maze.current ? 'N' : '')
        : (visible ? state.cells[i] : '')
      cell.dataset.square = name
      if (file(slot) === 0) cell.dataset.rank = name[1]
      if (row(slot) === 7) cell.dataset.file = name[0]
      cell.tabIndex = i === cursor ? 0 : -1
      cell.classList.toggle('fogged', !visible)
      cell.classList.toggle('maze-blocked', Boolean(maze && maskHas(maze.blockedMaskLo, maze.blockedMaskHi, i)))
      cell.classList.toggle('maze-goal', Boolean(maze && maze.goal === i))
      cell.classList.toggle('maze-step', Boolean(maze && Array.isArray(maze.path) && maze.path.includes(i)))
      cell.classList.toggle('own', !tapHandler && playable() && visible && owns(i))
      cell.classList.toggle('premove-own', !tapHandler && canPremove() && visible && ownsHuman(i))
      cell.classList.toggle('check', visible && state.check && state.cells[i] === king)
      cell.classList.toggle('origin', !maze && state.last?.from === i && (!fogActive || visible || maskHas(fogActive.lo, fogActive.hi, state.last.to)))
      cell.classList.toggle('destination', !maze && state.last?.to === i && visible)
      setPiece(cell, displayPiece, sets[options.set], changedSet || Boolean(fogActive) || Boolean(maze))
    }
    if (!maze && state.last && (!fogActive || maskHas(fogActive.lo, fogActive.hi, state.last.to))) cellAt(state.last.to).prepend(underline)
    else underline.remove()
    renderCheckAndMate()
    renderLensOverlay(options.lens ?? null)
    renderPlanOverlay(options.planArrows ?? null)
    renderStudyOverlay(options.studyMarks ?? null)
    pointOut(options.tip, options.set)
    markSelection()
    if (focused && document.activeElement !== cellAt(cursor)) focus()
    if (advanced && options.moved && state.last) {
      const move = transition(before, state)
      // The app skips the glide and reply delay for direct manipulation.
      const drop = move.promotion ? null : dropOffset
      const delay = drop || options.animate
        ? animateMove(move, before, sets[options.set], drop) : 0
      const outcome = state.over ? (state.status.startsWith('Draw') ? 'draw' : 'win') : null
      if (options.sounds) contact(move, state.check, delay, outcome, options.set)
    }
    if (state.panel !== 'Promotion') {
      clearPromotionGuard()
      dropOffset = null
    }
  }

  function commit(to, dragged) {
    const from = selected
    selected = null
    play(from, to, { dragged })
  }

  function activate(i) {
    const dest = resolveTarget(i)
    if (dest !== null) {
      commit(dest, false)
    } else if (owns(i)) {
      selected = selected === i ? null : i
      markSelection()
    }
  }

  function endHold() {
    if (!held) return
    const { id, img, ghost, drop } = held
    held = null
    window.removeEventListener('blur', cancel)
    ghost?.remove()
    if (img) {
      drop?.classList.remove('drop')
      img.style.removeProperty('transform')
      root.classList.remove('dragging', 'lifted')
    }
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id)
  }

  function cancel() {
    settle()
    endHold()
    if (markDrag) {
      if (root.hasPointerCapture(markDrag.id)) root.releasePointerCapture(markDrag.id)
      markDrag = null
      renderMarks()
    }
    if (selected !== null) {
      selected = null
      markSelection()
    }
  }

  function hit(element) {
    const slot = cells.indexOf(element?.closest('[role="gridcell"]'))
    return slot < 0 ? null : orient(slot)
  }

  // A dialog can return focus to the whole board by its ID.
  root.addEventListener('focus', focus)
  root.addEventListener('focusin', event => {
    const i = hit(event.target)
    if (i !== null && i !== cursor) aim(i)
  })

  root.addEventListener('contextmenu', event => {
    event.preventDefault()
  })

  root.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.target.closest?.('#blunder-pill')) return
    if (event.button === 2) {
      if (!state || state.panel !== 'Closed') return
      event.preventDefault()
      if (queuedPremove || preselect !== null) {
        clearPremove()
        return
      }
      const i = hit(event.target)
      if (i === null) return
      markDrag = { id: event.pointerId, from: i, to: i, color: markColor(event) }
      root.setPointerCapture(markDrag.id)
      renderMarks()
      return
    }
    if (event.button !== 0 || held) return
    const i = hit(event.target)
    if (i === null) return
    event.preventDefault()
    if (tapHandler) {
      aim(i)
      tapHandler(i)
      return
    }
    if (userMarks.length) clearMarks()
    if (canPremove()) {
      aim(i)
      if (preselect !== null) {
        const dest = premoveTarget(state.cells[preselect], preselect, i)
        if (dest !== null) {
          queuedPremove = { from: preselect, to: dest }
          preselect = null
          markSelection()
          return
        }
      }
      if (ownsHuman(i)) {
        const toggle = preselect === i
        queuedPremove = null
        preselect = i
        markSelection()
        held = {
          id: event.pointerId, i, toggle, x: event.clientX, y: event.clientY,
          img: null, ghost: null, touch: event.pointerType === 'touch', premove: true,
        }
        root.setPointerCapture(held.id)
        window.addEventListener('blur', cancel)
      } else {
        clearPremove()
      }
      return
    }
    if (!playable()) return
    aim(i)
    const toggle = selected === i
    const castle = castleTarget(selected, i)
    if (castle !== null) {
      // Clicking own rook while king is selected completes castling.
    } else if (owns(i)) {
      selected = i
      markSelection()
    } else if (!legal(i)) return
    held = {
      id: event.pointerId, i, toggle, x: event.clientX, y: event.clientY,
      img: null, ghost: null, touch: event.pointerType === 'touch', premove: false,
    }
    root.setPointerCapture(held.id)
    window.addEventListener('blur', cancel)
  })

  root.addEventListener('pointermove', event => {
    if (markDrag && event.pointerId === markDrag.id) {
      const target = hit(document.elementFromPoint(event.clientX, event.clientY))
      const next = target ?? markDrag.from
      if (next !== markDrag.to) {
        markDrag.to = next
        renderMarks()
      }
      return
    }
    const activeSq = held?.premove ? preselect : selected
    if (!held || event.pointerId !== held.id || held.i !== activeSq) return
    const { clientX: x, clientY: y } = event
    if (!held.img) {
      const threshold = held.touch ? 6 : 3
      if (Math.hypot(x - held.x, y - held.y) < threshold) return
      const cell = cellAt(activeSq)
      held.img = cell.querySelector('img:not(.ghost):not(.guide-ghost)')
      if (held.img) {
        const ghost = held.img.cloneNode()
        ghost.className = 'ghost'
        ghost.setAttribute('aria-hidden', 'true')
        cell.append(ghost)
        held.ghost = ghost
      }
      root.classList.add('dragging')
      root.classList.toggle('lifted', !!document.querySelector('#strip.animate'))
    }
    const box = cellAt(activeSq).getBoundingClientRect()
    const liftY = held.touch ? box.height * 0.75 : 0
    const dx = x - box.left - box.width / 2
    const dy = y - liftY - box.top - box.height / 2 + (row(orient(activeSq)) === 7 ? box.height / 24 : 0)
    const target = hints ? hit(document.elementFromPoint(x, y - liftY)) : null
    const resolved = target === null ? null
      : held.premove ? premoveTarget(state.cells[activeSq], activeSq, target)
      : resolveTarget(target)
    const drop = resolved !== null ? cellAt(resolved) : null
    if (held.drop !== drop) {
      held.drop?.classList.remove('drop')
      drop?.classList.add('drop')
      held.drop = drop
    }
    held.img.style.transform = `translate(${dx}px, ${dy}px) var(--lift)`
  })

  // Opening the panel can move the board under a touch. Its synthetic click
  // may land on the strip or even a choice. A new gesture is always intentional.
  function clearPromotionGuard() {
    window.removeEventListener('click', promotionClick, true)
    window.removeEventListener('pointerdown', clearPromotionGuard, true)
  }

  function promotionClick(event) {
    clearPromotionGuard()
    if (event.detail) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  root.addEventListener('pointerup', event => {
    if (markDrag && event.pointerId === markDrag.id) {
      const { from, to: prevTo, color: col, id } = markDrag
      markDrag = null
      if (root.hasPointerCapture(id)) root.releasePointerCapture(id)
      const released = hit(document.elementFromPoint(event.clientX, event.clientY))
      const to = released ?? prevTo
      const existing = userMarks.findIndex(m => m.from === from && m.to === to)
      if (existing >= 0) {
        if (userMarks[existing].color === col) userMarks.splice(existing, 1)
        else userMarks[existing] = { from, to, color: col }
      } else if (userMarks.length < 32) {
        userMarks.push({ from, to, color: col })
      }
      renderMarks()
      return
    }
    if (!held || event.pointerId !== held.id) return
    const { i, toggle, img, touch, premove } = held
    const lifted = root.classList.contains('lifted')
    const activeSq = premove ? preselect : selected
    const liftY = img && touch && activeSq !== null ? cellAt(activeSq).getBoundingClientRect().height * 0.75 : 0
    // Native hit testing shares the grid's pixel-rounded edges, even in capture.
    const rawTo = hit(document.elementFromPoint(event.clientX, event.clientY - liftY))
    endHold()
    if (premove) {
      if (!img) {
        if (toggle && i === rawTo) {
          preselect = null
          markSelection()
        }
        return
      }
      const dest = rawTo !== null && activeSq !== null ? premoveTarget(state.cells[activeSq], activeSq, rawTo) : null
      if (dest !== null) {
        queuedPremove = { from: activeSq, to: dest }
        preselect = null
        markSelection()
      }
      return
    }
    if (!img && i !== rawTo) return
    if (!img && toggle) return cancel()
    const to = resolveTarget(rawTo)
    if (to === null) return
    if (img && lifted) {
      const box = cellAt(to).getBoundingClientRect()
      dropOffset = {
        x: ((event.clientX - box.left) / box.width - 0.5) * 72 / 64 * 100,
        y: ((event.clientY - liftY - box.top) / box.height - 0.5 + (row(orient(to)) === 7 ? 1 / 24 : 0)) * 72 / 64 * 100,
      }
    }
    commit(to, Boolean(img))
    if (state.panel === 'Promotion') {
      window.addEventListener('click', promotionClick, { capture: true, once: true })
      window.addEventListener('pointerdown', clearPromotionGuard, { capture: true, once: true })
    }
  })

  for (const type of ['pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, event => {
      if (markDrag && event.pointerId === markDrag.id) {
        markDrag = null
        renderMarks()
      }
      if (event.pointerId === held?.id) cancel()
    })
  }

  // Assistive technology can dispatch click without any pointer events.
  root.addEventListener('click', event => {
    if (event.detail !== 0 || held || event.target.closest?.('#blunder-pill')) return
    const i = hit(event.target)
    if (i === null) return
    if (tapHandler) {
      aim(i)
      tapHandler(i)
      return
    }
    if (!playable()) return
    settle()
    aim(i)
    activate(i)
  })

  root.addEventListener('keydown', event => {
    if (event.metaKey || event.altKey || event.isComposing || event.target.closest('#blunder-pill')) return
    if (!playable() && !tapHandler) return
    let x = file(orient(cursor))
    let y = row(orient(cursor))
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        cancel()
        return
      case ' ':
      case 'Enter':
        event.preventDefault()
        if (tapHandler) {
          if (!event.repeat) tapHandler(cursor)
          return
        }
        if (!held && !event.repeat) activate(cursor)
        return
      case 'ArrowLeft': x = Math.max(0, x - 1); break
      case 'ArrowRight': x = Math.min(7, x + 1); break
      case 'ArrowUp': y = Math.max(0, y - 1); break
      case 'ArrowDown': y = Math.min(7, y + 1); break
      case 'Home': x = 0; if (event.ctrlKey) y = 0; break
      case 'End': x = 7; if (event.ctrlKey) y = 7; break
      default: return
    }
    event.preventDefault()
    if (!held) aim(orient(y * 8 + x))
  })

  root.addEventListener('focusout', event => {
    if (held && !root.contains(event.relatedTarget)) cancel()
  })

  return {
    render, cancel, focus, clearMarks, clearPremove, takePremove,
    hasMarks: () => userMarks.length > 0 || markDrag !== null,
    hasPremove: () => queuedPremove !== null || preselect !== null,
    setTapHandler: fn => { tapHandler = typeof fn === 'function' ? fn : null },
  }
}
