// The engine owns the open panel and its commands. Moves and Settings are
// views of More, so the computer stays paused while either is on screen.
import { seats, pieces } from './pieces.mjs'

const settings = {
  coordinates: 'Show coordinates',
  hints: 'Show legal moves',
  animate: 'Animate moves',
}
const promotions = { Queen: 'Q', Rook: 'R', Bishop: 'B', Knight: 'N' }
const confirmations = {
  ConfirmNew: 'Replace this game?',
  ConfirmMode: 'Switch modes and start over?',
  ConfirmResign: 'Resign this game?',
}

function element(tag, className, text = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function button(text, click, className = '') {
  const node = element('button', className, text)
  node.type = 'button'
  node.addEventListener('click', click)
  return node
}

function tool(name, click, className) {
  const node = button('', click, className)
  node.setAttribute('aria-label', name)
  node.title = name
  return node
}

function image(size) {
  const node = new Image(size, size)
  node.alt = ''
  node.draggable = false
  return node
}

function moveList(moves) {
  if (!moves.length) return element('p', 'empty', 'No moves yet.')
  const list = element('ol', 'scoresheet')
  list.tabIndex = 0
  list.setAttribute('aria-label', 'Moves in order')
  for (const move of moves) list.append(element('li', '', move))
  list.lastElementChild.setAttribute('aria-current', 'true')
  return list
}

export function createStrip(root, action, preview) {
  let game, prefs, opener
  let view = 'Closed'
  let subview = ''
  const cancel = () => action('command', 'Cancel')
  const board = document.getElementById('board')

  const bar = element('div', 'bar')
  const turn = element('span', 'turn')
  const rook = image(24)
  turn.append(rook)
  const status = element('span', 'status')
  const offer = element('span', 'offer', 'Draw offered')
  const message = element('span', 'message')
  message.append(status, offer)
  const last = element('span', 'notation')
  const swatch = tool('Settings', () => open('Settings', swatch), 'settings')
  swatch.append(element('span', 'swatch'), element('span', 'caption', 'Settings'))
  const more = tool('More', () => open('More', more), 'more')
  more.setAttribute('aria-keyshortcuts', 'M')
  more.title = 'More (M)'
  const options = tool('Play options', () => open('Options', options), 'mode')
  options.setAttribute('aria-keyshortcuts', 'P')
  const mode = element('span', 'caption')
  const seat = image(20)
  options.append(mode, seat)
  const restart = button('New game', () => action('command', 'New'), 'primary')
  bar.append(turn, message, last, swatch, more, options, restart)

  const continueGame = button('Continue game', event => action('continue-game', event.currentTarget))
  continueGame.hidden = true
  const saveGame = button('Save game', event => action('save-game', event.currentTarget))
  const openGame = button('Open game…', event => action('open-game', event.currentTarget), 'next')
  openGame.setAttribute('aria-haspopup', 'dialog')
  const saveMessage = element('p', 'empty')
  saveMessage.setAttribute('role', 'status')
  saveMessage.hidden = true

  const panel = element('div', 'panel')
  panel.hidden = true
  panel.id = 'game-panel'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-labelledby', 'game-panel-title')
  const heading = element('h2', 'heading')
  heading.id = 'game-panel-title'
  const back = tool('Back to More', () => navigate(''), 'back')
  const close = tool('Close', cancel, 'close')
  const header = element('div', 'panel-header')
  header.append(back, heading, close)
  const items = element('div', 'items')
  panel.append(header, items)
  root.replaceChildren(bar, panel)
  const tools = [swatch, more, options]
  for (const node of tools) {
    node.setAttribute('aria-haspopup', 'dialog')
    node.setAttribute('aria-controls', panel.id)
    node.setAttribute('aria-expanded', 'false')
  }

  function open(name, source) {
    if (name === view) return cancel()
    if (game.panel === 'More' && name !== 'Options') {
      opener = source
      navigate(name === 'More' ? '' : name)
      return
    }
    if (view !== 'Closed' && game.panel !== 'More') cancel()
    opener = source
    subview = name === 'Settings' ? name : ''
    action('command', subview ? 'More' : name)
  }

  function navigate(name) {
    const from = subview
    if (from === 'Settings') preview(prefs)
    subview = name
    showPanel(name || 'More', name ? null : from)
  }

  function undo() {
    if (!game.undo) return
    if (view !== 'Closed') cancel()
    action('undo')
  }

  function moreItems() {
    const moves = button('Moves', () => navigate('Moves'), 'next')
    const flip = button('Flip board', () => action('flip'))
    const takeBack = button('Undo move', undo)
    takeBack.disabled = !game.undo
    takeBack.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z')
    const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z'
    const hint = element('span', 'shortcut', shortcut)
    hint.setAttribute('aria-hidden', 'true')
    takeBack.append(hint)
    const preferences = button('Settings', () => navigate('Settings'), 'next')
    moves.dataset.link = 'Moves'
    preferences.dataset.link = 'Settings'
    items.append(moves, flip, takeBack, preferences, saveGame, openGame, saveMessage)
  }

  function choices() {
    if (view === 'More') items.append(continueGame)
    for (const [index, text] of game.choices.entries()) {
      const item = button(text, () => action('choose', index))
      if (view === 'Options') {
        if (index === game.cursor) item.setAttribute('aria-current', 'true')
      } else if (view === 'Promotion') {
        const icon = image(30)
        const piece = promotions[text]
        icon.src = pieces[game.turn === 'white' ? piece : piece.toLowerCase()]
        item.prepend(icon)
      } else if (view === 'More') {
        if (index === 0) item.className = 'next'
        if (text === 'New game') item.className = 'separate'
        if (text === 'Resign…') item.className = 'danger'
      } else if (index > 0) {
        item.className = view === 'ConfirmResign' ? 'danger' : 'primary'
      }
      items.append(item)
      if (view === 'More' && index === 0) moreItems()
    }
  }

  function switches() {
    // Only Done persists a preview. Escape, Back and outside clicks restore
    // the last saved settings as the panel closes.
    const draft = {}
    function update() {
      for (const item of items.querySelectorAll('[data-pref]')) {
        item.setAttribute('aria-checked', String(draft[item.dataset.pref]))
      }
      preview(draft)
    }
    for (const [key, text] of Object.entries(settings)) {
      draft[key] = prefs[key]
      const item = button(text, () => {
        draft[key] = !draft[key]
        update()
      })
      item.setAttribute('role', 'switch')
      item.setAttribute('aria-checked', String(prefs[key]))
      item.dataset.pref = key
      items.append(item)
    }
    const actions = element('div', 'save-settings')
    actions.append(
      button('Restore defaults', () => {
        for (const key of Object.keys(settings)) draft[key] = true
        update()
      }),
      button('Cancel', cancel),
      button('Done', () => action('save', draft), 'primary'),
    )
    items.append(actions)
  }

  function positionPanel() {
    if (panel.hidden) return
    const fromHeader = view === 'ConfirmNew' && opener?.id === 'new'
    panel.classList.toggle('from-header', fromHeader)
    let anchor = more
    if (view === 'Options' || view === 'ConfirmMode') anchor = options
    if (view === 'Settings' && opener === swatch) anchor = swatch
    if (!anchor.offsetWidth) anchor = more
    for (const node of tools) {
      node.setAttribute('aria-expanded', String(node === anchor && view !== 'Promotion' && !fromHeader))
    }
    if (view === 'Promotion') {
      const square = prefs.flipped ? 63 - game.promotion : game.promotion
      panel.style.setProperty('--center', `${(square % 8 + 0.5) * 12.5}%`)
      panel.classList.toggle('below', square < 8)
    } else if (fromHeader) {
      const { left, width } = opener.getBoundingClientRect()
      panel.style.setProperty('--center', `${left + width / 2 - root.getBoundingClientRect().left}px`)
    } else {
      panel.style.setProperty('--center', `${anchor.offsetLeft + anchor.offsetWidth / 2}px`)
    }
  }

  function showPanel(next, returnTo) {
    view = next
    items.replaceChildren()
    panel.hidden = view === 'Closed'
    root.classList.toggle('open', !panel.hidden)
    if (panel.hidden) {
      for (const node of tools) node.setAttribute('aria-expanded', 'false')
      const target = opener?.offsetWidth ? opener : more
      opener = null
      subview = ''
      target.focus({ preventScroll: true })
      return
    }

    panel.dataset.view = view
    // The page's New game button can open this directly. Safari doesn't
    // necessarily focus a clicked button, so remember the actual control.
    if (!opener && view === 'ConfirmNew') opener = document.getElementById('new')
    opener ??= document.activeElement
    back.hidden = !subview || opener === swatch
    let title = confirmations[view] || view
    if (view === 'Promotion') {
      opener = board
      title = `Promote on ${'abcdefgh'[game.promotion % 8]}${8 - Math.floor(game.promotion / 8)}`
    } else if (view === 'More') {
      title = game.level === 'Local' ? 'Local game' : 'Computer game'
    } else if (view === 'Options') {
      title = 'Play options'
    }
    heading.textContent = title
    if (view === 'Moves') items.append(moveList(game.moves))
    else if (view === 'Settings') switches()
    else choices()

    positionPanel()
    items.scrollTop = 0
    const link = returnTo && items.querySelector(`[data-link="${returnTo}"]`)
    const focus = link || items.querySelector('button[aria-current]') ||
      items.querySelector('button:enabled:not([hidden]), ol') || close
    focus.focus({ preventScroll: true })
    if (focus.tagName === 'OL') focus.scrollTop = focus.scrollHeight
    else focus.scrollIntoView({ block: 'nearest' })
  }

  function render(state, preferences) {
    game = state
    prefs = preferences
    if (view === 'Closed') root.classList.toggle('animate', prefs.animate)
    bar.classList.toggle('started', !!game.moves.length)
    bar.classList.toggle('over', game.over)
    status.classList.toggle('check', game.check && !game.over)
    status.textContent = game.status
    offer.hidden = !game.offered
    more.setAttribute('aria-label', game.offered ? 'More: draw offered' : 'More')
    if (rook.src !== seats[game.turn]) rook.src = seats[game.turn]
    last.textContent = game.moves.at(-1) || ''
    const local = game.level === 'Local'
    const seatImage = local ? seats.vacant : seats[game.human === 'white' ? 'black' : 'white']
    if (seat.src !== seatImage) seat.src = seatImage
    mode.textContent = local ? 'Two players' : `CPU · ${game.level}`
    const label = `Play options: ${mode.textContent}`
    options.setAttribute('aria-label', label)
    options.title = `${label} (P)`
    restart.hidden = !game.over

    const next = game.panel === 'More' && subview ? subview : game.panel
    if (view !== next) showPanel(next)
  }

  function renderGameSave({ canContinue, canSave, message }) {
    continueGame.hidden = !canContinue
    saveGame.disabled = !canSave
    if (saveMessage.textContent !== message) saveMessage.textContent = message
    saveMessage.hidden = !message
    if ((!canContinue && document.activeElement === continueGame) ||
        (!canSave && document.activeElement === saveGame)) openGame.focus({ preventScroll: true })
  }

  function panelKey(event) {
    const { key, target } = event
    if (key === 'Escape') {
      cancel()
      return true
    }
    const tab = key === 'Tab'
    if (!tab && (view === 'Moves' || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key))) return false
    const nodes = [...(tab ? panel : items).querySelectorAll('button:enabled:not([hidden]), ol')]
    const index = nodes.indexOf(target)
    const reverse = tab ? event.shiftKey : key === 'ArrowUp' || key === 'ArrowLeft'
    let next = (index + (reverse ? -1 : 1) + nodes.length) % nodes.length
    if (key === 'Home' || index < 0) next = 0
    if (key === 'End') next = nodes.length - 1
    nodes[next].focus()
    return true
  }

  document.addEventListener('keydown', event => {
    if (!game || event.defaultPrevented || event.isComposing || event.altKey ||
        event.target.isContentEditable || event.target.closest?.('input, textarea, select, dialog')) return
    const key = event.key.toLowerCase()
    if (event.metaKey || event.ctrlKey) {
      if (key !== 'z' || event.shiftKey) return
      if (!event.repeat) undo()
    } else if (key === 'm' || key === 'p') {
      const source = view === 'Closed' ? document.activeElement : opener
      if (!event.repeat) open(key === 'm' ? 'More' : 'Options',
        source === document.body || board.contains(source) ? board : source)
    } else if (view === 'Closed' || !panelKey(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  })

  document.addEventListener('click', event => {
    if (view === 'Closed' || event.target.closest?.('dialog[open]') ||
        panel.contains(event.target) || tools.some(node => node.contains(event.target))) return
    cancel()
  }, true)
  const resize = new ResizeObserver(positionPanel)
  for (const node of [root, ...tools]) resize.observe(node)
  return { render, renderGameSave }
}
