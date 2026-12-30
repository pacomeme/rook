// The engine owns the open panel and its commands. Moves and Settings are
// views of More, so the computer stays paused while either is on screen.
import { seats, sets } from './pieces.mjs'

const settings = {
  coordinates: 'Show coordinates',
  hints: 'Show legal moves',
  animate: 'Animate moves',
  sounds: 'Move sounds',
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

// The gallery applies the choice immediately. Settings uses the same artwork
// and keyboard navigation, but keeps a draft until Done.
export function setPicker(change) {
  const group = element('div', 'sets')
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', 'Chess set')
  const radios = Object.entries(sets).map(([name, pieces]) => {
    const radio = button('', () => change(name), 'set')
    radio.dataset.set = name
    radio.setAttribute('role', 'radio')
    const pair = element('span', 'pair')
    for (const key of ['n', 'R']) {
      const piece = image(44)
      piece.src = pieces[key]
      pair.append(piece)
    }
    radio.append(pair, element('span', 'set-name', name))
    group.append(radio)
    return radio
  })
  group.addEventListener('keydown', event => {
    const { key, target } = event
    const index = radios.indexOf(target)
    if (index < 0 || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
    event.preventDefault()
    const last = radios.length - 1
    const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
    const next = key === 'Home' ? 0 : key === 'End' ? last : (index + step + radios.length) % radios.length
    radios[next].focus()
    radios[next].click()
  })
  function select(set) {
    for (const radio of radios) {
      const checked = radio.dataset.set === set
      radio.setAttribute('aria-checked', String(checked))
      radio.tabIndex = checked ? 0 : -1
    }
  }
  return { group, select }
}

export function scoreMoves(list, moves, ply, action) {
  // Preserve existing buttons and keyboard focus as the line grows.
  for (let i = list.childElementCount; i > moves.length; i--) list.lastChild.remove()
  list.querySelector('[aria-current]')?.removeAttribute('aria-current')
  const previous = list.querySelector('[tabindex="0"]')
  if (previous) previous.tabIndex = -1
  const fragment = document.createDocumentFragment()
  for (const [i, move] of moves.entries()) {
    const existing = list.children[i]?.firstChild
    if (existing) {
      if (existing.textContent !== move) existing.textContent = move
      continue
    }
    const row = element('li', '')
    const entry = button(move, () => action('seek', i + 1))
    entry.tabIndex = -1
    row.append(entry)
    fragment.append(row)
  }
  list.append(fragment)
  if (!moves.length) return
  const selected = list.children[Math.max(0, ply - 1)].firstChild
  if (ply) selected.setAttribute('aria-current', 'step')
  const focus = list.contains(document.activeElement) ? document.activeElement : selected
  focus.tabIndex = 0
  list.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    const steps = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }
    const current = list.querySelector('button[tabindex="0"]')
    if (!current) return
    const index = [...list.children].indexOf(current.parentNode)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? moves.length - 1 : index + steps[event.key]
    if (!Number.isInteger(next)) return
    event.preventDefault()
    const entry = list.children[Math.max(0, Math.min(moves.length - 1, next))].firstChild
    current.tabIndex = -1
    entry.tabIndex = 0
    entry.focus()
  }
}

export function createStrip(root, action, preview) {
  let game, prefs, opener
  let view = 'Closed'
  let subview = ''
  let fromMore = false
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
  const last = button('', () => open('Moves', last), 'notation')
  const swatch = tool('Settings', () => open('Settings', swatch), 'settings')
  swatch.setAttribute('aria-keyshortcuts', ',')
  swatch.title = 'Settings (,)'
  swatch.append(element('span', 'swatch'), element('span', 'caption', 'Settings'))
  const more = tool('More', () => open('More', more), 'more')
  more.setAttribute('aria-keyshortcuts', 'M')
  more.title = 'More (M)'
  const options = tool('Play options', () => open('Options', options), 'mode')
  options.setAttribute('aria-keyshortcuts', 'P')
  const mode = element('span', 'caption')
  const seat = image(24)
  options.append(mode, seat)
  const marker = element('span', 'turn-marker')
  bar.append(turn, message, last, swatch, more, options, marker)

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
  const actions = element('div', 'save-settings')
  actions.hidden = true
  panel.append(header, items, actions)
  root.replaceChildren(bar, panel)
  const tools = [last, swatch, more, options]
  for (const node of tools) {
    node.setAttribute('aria-haspopup', 'dialog')
    node.setAttribute('aria-controls', panel.id)
    node.setAttribute('aria-expanded', 'false')
  }

  function open(name, source) {
    if (prefs.study && name === 'Options') name = 'More'
    if (name === view) return cancel()
    fromMore = name === 'More'
    if (game.panel === 'More' && name !== 'Options') {
      opener = source
      navigate(name === 'More' ? '' : name)
      return
    }
    if (view !== 'Closed' && game.panel !== 'More') cancel()
    opener = source
    subview = name === 'Settings' || name === 'Moves' ? name : ''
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
    const history = button('Game history', () => action('history'), 'next')
    history.setAttribute('aria-haspopup', 'dialog')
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
    const suggest = button(game.over ? 'Turning point' : 'Hint', () => action(game.over ? 'turning' : 'hint'))
    suggest.disabled = game.bot || (game.over && !game.moves.length)
    items.append(moves, suggest)
    if (!game.over && !prefs.practice) items.append(button('Play vs Rook from here', () => action('practice')))
    if (prefs.study) items.append(button('Return to game', () => action('return')))
    history.classList.add('separate')
    items.append(flip, takeBack, preferences, history, saveGame, openGame,
      button('Export PGN', () => action('pgn')),
      button('Copy FEN', () => action('fen')), saveMessage)
  }

  function choices() {
    const levels = element('div', 'levels')
    for (const [index, text] of game.choices.entries()) {
      if (view === 'More' && prefs.study) {
        if (index === 0) moreItems()
        continue
      }
      const item = button(text, () => action('choose', index))
      if (view === 'Options') {
        if (index === game.cursor) item.setAttribute('aria-current', 'true')
        if (text.startsWith('Computer · ')) {
          if (!levels.childElementCount) {
            levels.setAttribute('role', 'group')
            levels.setAttribute('aria-label', 'Computer difficulty')
            items.append(element('h3', 'play-heading', 'Play against Rook'), levels)
          }
          item.textContent = text.slice('Computer · '.length)
          item.setAttribute('aria-label', text)
          item.setAttribute('aria-pressed', String(index === game.cursor))
          levels.append(item)
          continue
        }
        if (index > 0) item.className = 'side'
      } else if (view === 'Promotion') {
        const icon = image(30)
        const piece = promotions[text]
        icon.src = sets[prefs.set][game.turn === 'white' ? piece : piece.toLowerCase()]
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
    const draft = { set: prefs.set }
    const picker = setPicker(set => {
      draft.set = set
      update()
    })
    picker.select(draft.set)
    items.append(picker.group, element('h3', 'play-heading', 'Play'))
    function update() {
      picker.select(draft.set)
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
    actions.replaceChildren(
      button('Restore defaults', () => {
        draft.set = 'Graphite'
        for (const key of Object.keys(settings)) draft[key] = key !== 'sounds'
        update()
      }),
      button('Cancel', cancel),
      button('Done', () => action('save', draft), 'primary'),
    )
  }

  function positionPanel() {
    if (panel.hidden) return
    const fromHeader = view === 'ConfirmNew' && opener?.id === 'new'
    panel.classList.toggle('from-header', fromHeader)
    let anchor = more
    if (view === 'Options' || view === 'ConfirmMode') anchor = options
    if (view === 'Settings' && !fromMore) anchor = swatch
    if (view === 'Moves' && !fromMore) anchor = last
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
    actions.hidden = view !== 'Settings'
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
    back.hidden = !subview || !fromMore
    let title = confirmations[view] || view
    if (view === 'Promotion') {
      opener = board
      title = `Promote on ${'abcdefgh'[game.promotion % 8]}${8 - Math.floor(game.promotion / 8)}`
    } else if (view === 'More') {
      title = prefs.study ? 'Review' : game.level === 'Local' ? 'Local game' : 'Computer game'
    } else if (view === 'Options') {
      title = 'Play options'
    } else if (view === 'Settings') {
      title = 'Chess set'
    }
    heading.textContent = title
    if (view === 'Moves') {
      if (prefs.moves.length) {
        const list = element('ol', 'scoresheet')
        list.setAttribute('aria-label', 'Moves in order')
        scoreMoves(list, prefs.moves, game.moves.length, action)
        items.append(button('Starting position', () => action('seek', 0)), list)
      } else items.append(element('p', 'empty', 'No moves yet.'))
    }
    else if (view === 'Settings') switches()
    else choices()

    positionPanel()
    items.scrollTop = 0
    const link = returnTo && items.querySelector(`[data-link="${returnTo}"]`)
    const focus = link || items.querySelector('button[aria-current], [role="radio"][aria-checked="true"]') ||
      items.querySelector('button:enabled:not([hidden]), ol') || close
    focus.focus({ preventScroll: true })
    focus.scrollIntoView({ block: 'nearest' })
  }

  function render(state, preferences) {
    game = state
    prefs = preferences
    root.classList.toggle('animate', prefs.animate)
    bar.classList.toggle('started', !!game.moves.length)
    bar.classList.toggle('over', game.over)
    status.classList.toggle('check', game.check && !game.over)
    status.textContent = game.status
    offer.hidden = !game.offered
    more.setAttribute('aria-label', game.offered ? 'More: draw offered' : 'More')
    last.textContent = game.moves.at(-1) || (prefs.study ? 'Start' : '')
    last.title = last.textContent ? `Moves: ${last.textContent}` : 'Moves'
    last.setAttribute('aria-label', last.title)
    const local = game.level === 'Local'
    const left = local ? 'white' : game.human
    const right = left === 'white' ? 'black' : 'white'
    rook.alt = left === 'white' ? 'White' : 'Black'
    if (rook.src !== seats[left]) rook.src = seats[left]
    if (seat.src !== seats[right]) seat.src = seats[right]
    mode.textContent = local ? 'Two players' : `Rook · ${game.level}`
    const label = `${prefs.study ? 'Review options' : 'Play options'}: ${mode.textContent}, ${right}`
    options.setAttribute('aria-label', label)
    options.title = `${label} (P)`
    marker.hidden = game.over
    marker.classList.toggle('right', game.turn === right)

    const next = game.panel === 'More' && subview ? subview : game.panel
    if (view !== next) showPanel(next)
  }

  function renderGameSave({ canSave, message }) {
    saveGame.disabled = !canSave
    if (saveMessage.textContent !== message) saveMessage.textContent = message
    saveMessage.hidden = !message
    if (!canSave && document.activeElement === saveGame) openGame.focus({ preventScroll: true })
  }

  function panelKey(event) {
    const { key, target } = event
    if (key === 'Escape') {
      cancel()
      return true
    }
    const tab = key === 'Tab'
    if (!tab && (view === 'Moves' || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key))) return false
    const nodes = [...panel.querySelectorAll('button:enabled:not([hidden]):not([tabindex="-1"])')]
      .filter(node => !node.closest('[hidden]') && (tab || !header.contains(node)))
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
    } else if (key === 'm' || key === 'p' || key === ',') {
      const source = view === 'Closed' ? document.activeElement : opener
      if (!event.repeat) open(key === ',' ? 'Settings' : key === 'm' ? 'More' : 'Options',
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
