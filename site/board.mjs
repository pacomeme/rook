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
  const previous = cell.querySelector('img')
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

export function createBoard(root, play) {
  const cells = buildGrid(root)
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let state, flipped, hints, position, ply
  let cursor = 52
  let selected = null
  let held = null
  let draggedTo = null
  let glide = null

  // A half-turn is its own inverse. DOM order always follows the visible rows.
  const orient = i => flipped ? 63 - i : i
  const cellAt = i => cells[orient(i)]
  const playable = () => state && !state.bot && !state.over && state.panel === 'Closed'
  const owns = i => state.cells[i] !== '' && color(state.cells[i]) === state.turn
  const legal = i => selected !== null && state.legal.some(([a, b]) => a === selected && b === i)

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
    for (const [slot, cell] of cells.entries()) {
      const i = orient(slot)
      const target = legal(i)
      // A legal diagonal pawn move to an empty square is en passant.
      const capture = target && (state.cells[i] !== '' ||
        (state.cells[selected].toUpperCase() === 'P' && file(i) !== file(selected)))
      const piece = state.cells[i]
      const side = color(piece) === 'white' ? 'White' : 'Black'
      const occupant = piece ? `${side} ${names[piece.toUpperCase()]}` : 'empty'
      let label = `${square(i)}, ${occupant}`
      if (cell.classList.contains('check')) label += ', in check'
      if (target) label += capture ? ', legal capture' : ', legal destination'
      cell.setAttribute('aria-label', label)
      cell.setAttribute('aria-selected', String(i === selected))
      cell.classList.toggle('dot', hints && target && !capture)
      cell.classList.toggle('ring', hints && capture)
    }
  }

  function settle() {
    if (!glide) return
    glide.onfinish = null
    glide.cancel()
    glide = null
    motion.removeEventListener('change', settle)
    document.removeEventListener('visibilitychange', settle)
    document.removeEventListener('pointerdown', settle, true)
    document.removeEventListener('keydown', settle, true)
  }

  function animateMove({ from, to }) {
    const img = cellAt(to).querySelector('img')
    if (!img?.animate || motion.matches || document.hidden) return
    // Translate in artwork units so the path resizes with the board. A 72pt
    // square contains a 64pt image, lifted 3pt on the bottom rank.
    const start = orient(from)
    const end = orient(to)
    const y = i => row(i) * 72 - (row(i) === 7 ? 3 : 0)
    const dx = (file(start) - file(end)) * 72 / 64 * 100
    const dy = (y(start) - y(end)) / 64 * 100
    glide = img.animate([
      { transform: `translate(${dx}%, ${dy}%)`, zIndex: 2 },
      { transform: 'translate(0, 0)', zIndex: 2 },
    ], { duration: 110, easing: 'ease-out' })
    glide.onfinish = settle
    motion.addEventListener('change', settle)
    document.addEventListener('visibilitychange', settle)
    document.addEventListener('pointerdown', settle, true)
    document.addEventListener('keydown', settle, true)
  }

  function render(next, options) {
    const key = next.turn + next.cells.join('.')
    const changed = key !== position || ply !== next.moves.length
    const advanced = ply !== undefined && next.moves.length === ply + 1
    const focused = root.contains(document.activeElement)
    if (changed || flipped !== options.flipped || next.panel !== 'Closed' || !options.animate) settle()
    if (changed || flipped !== options.flipped || next.panel !== 'Closed' || next.over || next.bot) endHold()
    state = next
    flipped = options.flipped
    hints = options.hints
    position = key
    ply = next.moves.length
    if (changed || state.over || state.bot) selected = null
    if (changed) cursor = state.turn === 'white' ? 52 : 12
    root.setAttribute('aria-disabled', String(!playable()))
    root.classList.toggle('coordinates', options.coordinates)
    const game = root.parentElement
    const changedSet = game.dataset.set !== options.set
    if (changedSet) game.dataset.set = options.set
    const king = state.turn === 'white' ? 'K' : 'k'
    for (const [slot, cell] of cells.entries()) {
      const i = orient(slot)
      const name = square(i)
      cell.dataset.square = name
      if (file(slot) === 0) cell.dataset.rank = name[1]
      if (row(slot) === 7) cell.dataset.file = name[0]
      cell.tabIndex = i === cursor ? 0 : -1
      cell.classList.toggle('own', playable() && owns(i))
      cell.classList.toggle('check', state.check && state.cells[i] === king)
      cell.classList.toggle('origin', state.last?.from === i)
      cell.classList.toggle('destination', state.last?.to === i)
      setPiece(cell, state.cells[i], sets[options.set], changedSet)
    }
    markSelection()
    if (focused && document.activeElement !== cellAt(cursor)) focus()
    if (advanced && options.animate && state.last && state.last.to !== draggedTo) animateMove(state.last)
    if (state.panel !== 'Promotion') {
      window.removeEventListener('click', promotionClick, true)
      draggedTo = null
    }
  }

  function commit(to, dragged) {
    const from = selected
    selected = null
    draggedTo = dragged ? to : null
    play(from, to, { dragged })
  }

  function activate(i) {
    if (legal(i)) {
      commit(i, false)
    } else if (owns(i)) {
      selected = selected === i ? null : i
      markSelection()
    }
  }

  function endHold() {
    if (!held) return
    const { id, img } = held
    held = null
    window.removeEventListener('blur', cancel)
    if (img) {
      img.style.removeProperty('transform')
      root.classList.remove('dragging')
    }
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id)
  }

  function cancel() {
    settle()
    endHold()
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

  root.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || held) return
    const i = hit(event.target)
    if (i === null) return
    event.preventDefault()
    if (!playable()) return
    aim(i)
    const toggle = selected === i
    if (owns(i)) {
      selected = i
      markSelection()
    } else if (!legal(i)) return
    held = { id: event.pointerId, i, toggle, x: event.clientX, y: event.clientY, img: null }
    root.setPointerCapture(held.id)
    window.addEventListener('blur', cancel)
  })

  root.addEventListener('pointermove', event => {
    if (!held || event.pointerId !== held.id || held.i !== selected) return
    const { clientX: x, clientY: y } = event
    if (!held.img) {
      const threshold = event.pointerType === 'touch' ? 6 : 3
      if (Math.hypot(x - held.x, y - held.y) < threshold) return
      held.img = cellAt(selected).querySelector('img')
      root.classList.add('dragging')
    }
    const box = cellAt(selected).getBoundingClientRect()
    const dx = x - box.left - box.width / 2
    const dy = y - box.top - box.height / 2 + (row(orient(selected)) === 7 ? box.height / 24 : 0)
    held.img.style.transform = `translate(${dx}px, ${dy}px)`
  })

  // Don't treat the click generated by a promotion's pointerup as an outside
  // click on the dialog that was just opened by that same gesture.
  function promotionClick(event) {
    if (event.detail && root.contains(event.target)) event.stopPropagation()
  }

  root.addEventListener('pointerup', event => {
    if (!held || event.pointerId !== held.id) return
    const { i, toggle, img } = held
    // Native hit testing shares the grid's pixel-rounded edges, even in capture.
    const to = hit(document.elementFromPoint(event.clientX, event.clientY))
    endHold()
    if (!img && i !== to) return
    if (!img && toggle) return cancel()
    if (!legal(to)) return
    commit(to, Boolean(img))
    if (state.panel === 'Promotion') {
      window.addEventListener('click', promotionClick, { capture: true, once: true })
    }
  })

  for (const type of ['pointercancel', 'lostpointercapture']) {
    root.addEventListener(type, event => {
      if (event.pointerId === held?.id) cancel()
    })
  }

  // Assistive technology can dispatch click without any pointer events.
  root.addEventListener('click', event => {
    if (event.detail !== 0 || held || !playable()) return
    const i = hit(event.target)
    if (i === null) return
    settle()
    aim(i)
    activate(i)
  })

  root.addEventListener('keydown', event => {
    if (event.metaKey || event.altKey || event.isComposing) return
    if (!playable()) return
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

  return { render, cancel, focus }
}
