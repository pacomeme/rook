// The engine owns the open panel and its commands. Moves and Settings are
// views of More, so the computer stays paused while either is on screen.
import { seats, sets } from './pieces.mjs'

const settings = {
  coordinates: 'Show coordinates',
  hints: 'Show legal moves',
  animate: 'Animate moves',
  sounds: 'Move sounds',
  blunderGuard: 'Blunder guard',
  highContrast: 'High contrast',
}
const styleSummaries = {
  Balanced: 'Mixes tactics, structure and steady play.',
  Tactician: 'Hunts for sharp attacks and combinations.',
  Positional: 'Builds space, structure and slow pressure.',
  Greedy: 'Grabs material and defends what it takes.',
}
const promotions = { Queen: 'Q', Rook: 'R', Bishop: 'B', Knight: 'N' }
const confirmations = {
  ConfirmNew: 'Replace this game?',
  ConfirmMode: 'Start over with these options?',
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

const paths = {
  Undo: 'M9 5 3 11l6 6M3 11h10c5 0 7.5 3 7.5 8',
  Hint: 'M9 17c0-3-3.5-4-3.5-8A6.5 6.5 0 0 1 18.5 9c0 4-3.5 5-3.5 8ZM10 21h4',
  Flip: 'M3 9a9.5 9.5 0 0 1 16-3l2 3m0-5v5h-5M21 15a9.5 9.5 0 0 1-16 3l-2-3m0 5v-5h5',
  Settings: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  More: 'M4.5 12h.1m7.4 0h.1m7.4 0h.1',
  down: 'M5 9l7 7 7-7',
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}

function control(name, click) {
  const node = tool(name, click, name.toLowerCase())
  node.append(icon(name), element('span', 'caption', name))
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
  const paired = list.classList.contains('scoresheet')
  // Preserve existing buttons and keyboard focus as the line grows.
  for (let i = list.childElementCount; i > moves.length; i--) list.lastChild.remove()
  list.querySelector('[aria-current]')?.removeAttribute('aria-current')
  const previous = list.querySelector('[tabindex="0"]')
  if (previous) previous.tabIndex = -1
  const fragment = document.createDocumentFragment()
  for (const [i, move] of moves.entries()) {
    let entry = list.children[i]?.firstChild
    if (!entry) {
      const row = element('li', '')
      entry = button('', () => action('seek', i + 1))
      entry.tabIndex = -1
      row.append(entry)
      fragment.append(row)
    }
    if (!paired) {
      if (entry.textContent !== move) entry.textContent = move
    } else if (entry.getAttribute('aria-label') !== move) {
      const [number, ...words] = move.split(' ')
      const black = number.endsWith('...')
      entry.setAttribute('aria-label', move)
      entry.parentNode.style.gridColumn = black ? '2' : '1'
      entry.textContent = words.join(' ')
      if (!black || i === 0) entry.prepend(element('span', 'number', number))
    }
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
  let viewFromOptions = false
  let subview = ''
  let fromMore = false
  const cancel = () => action('command', 'Cancel')
  const board = document.getElementById('board')

  const bar = element('div', 'bar')
  const rook = image(24)
  const turn = element('span', 'turn')
  const status = element('span', 'status')
  const offer = element('span', 'offer', 'Draw offered')
  const leftSub = element('span', 'seat-sub')
  const leftCaptured = element('span', 'captured')
  leftCaptured.setAttribute('aria-hidden', 'true')
  const leftMaterial = element('span', 'material-badge')
  leftMaterial.hidden = true
  leftSub.append(leftCaptured, leftMaterial)
  const message = element('span', 'message')
  message.append(status, offer, leftSub)
  turn.append(rook, message)
  const center = element('div', 'center')
  const notation = element('span', 'move')
  const last = button('', () => {
    if (prefs.study) open('Moves', last)
    else action('seek', game.moves.length)
  }, 'notation')
  last.append(notation, icon('down'))
  const drawCue = element('span', 'draw-cue')
  drawCue.hidden = true
  center.append(last, drawCue)
  const controls = element('div', 'controls')
  const takeBack = control('Undo', undo)
  takeBack.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z')
  takeBack.title = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)'
  const hint = control('Hint', () => action('hint'))
  const flip = control('Flip', () => action('flip'))
  flip.title = 'Flip board'
  const settingsButton = control('Settings', () => open('Settings', settingsButton))
  settingsButton.setAttribute('aria-keyshortcuts', ',')
  settingsButton.title = 'Settings (,)'
  const more = control('More', () => open('More', more))
  more.setAttribute('aria-keyshortcuts', 'M')
  more.title = 'More (M)'
  controls.append(takeBack, hint, flip, settingsButton, more)
  const options = tool('Play options', () => open('Options', options), 'mode')
  options.setAttribute('aria-keyshortcuts', 'P')
  const modeMeta = element('span', 'mode-meta')
  const rightSub = element('span', 'seat-sub')
  const rightCaptured = element('span', 'captured')
  rightCaptured.setAttribute('aria-hidden', 'true')
  const rightMaterial = element('span', 'material-badge')
  rightMaterial.hidden = true
  rightSub.append(rightCaptured, rightMaterial)
  const mode = element('span', 'caption')
  const compactMode = element('span', 'compact')
  modeMeta.append(mode, compactMode, rightSub)
  const seat = image(24)
  options.append(modeMeta, icon('down'), seat)
  const marker = element('span', 'turn-marker')
  bar.append(turn, center, options, marker)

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
  root.replaceChildren(bar, controls, panel)
  const tools = [settingsButton, more, options]
  for (const node of tools) {
    node.setAttribute('aria-haspopup', 'dialog')
    node.setAttribute('aria-controls', panel.id)
    node.setAttribute('aria-expanded', 'false')
  }

  function open(name, source = view === 'Closed' ? document.activeElement : opener) {
    if (!source || source === document.body || board.contains(source)) source = board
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
    if (takeBack.disabled) return
    if (view !== 'Closed') cancel()
    action('undo')
  }

  function moreItems() {
    function group(title, ...actions) {
      const heading = element('h3', 'more-heading', title)
      heading.id = `more-${title.toLowerCase().replaceAll(' ', '-')}`
      const section = element('div', 'more-group')
      section.setAttribute('role', 'group')
      section.setAttribute('aria-labelledby', heading.id)
      section.append(heading, ...actions)
      items.append(section)
    }

    // Keep each engine choice tied to its original index, even when grouped.
    const gameActions = prefs.study ? [] : game.choices.flatMap((text, index) => {
      if (index === 0 || text === 'New game') return []
      return [button(text, () => action('choose', index), text === 'Resign…' ? 'danger' : '')]
    })
    if (game.offered && gameActions.length) group('Game actions', ...gameActions.splice(0))

    const moves = button('Moves', () => navigate('Moves'), 'next')
    moves.dataset.link = 'Moves'
    moves.disabled = !prefs.moves.length
    const boardActions = prefs.retry || prefs.postgame || prefs.resultStudy ? [] : [moves]
    if (!prefs.retry && !game.over && !game.bot) {
      if (prefs.study) boardActions.push(button('Hint', () => action('hint')))
      boardActions.push(button('Show threat', () => action('threat')))
    }
    if (!prefs.retry && !prefs.resultStudy && !game.over && !prefs.practice) {
      boardActions.push(button('Play Rook from here', () => action('practice')))
    }
    if (prefs.study) {
      const settings = button('Settings', () => navigate('Settings'), 'next')
      settings.dataset.link = 'Settings'
      if (!prefs.resultStudy) boardActions.unshift(button('Return to game', () => action('return')))
      boardActions.push(button('Flip board', () => action('flip')), settings)
    }
    if (boardActions.length) group('Board', ...boardActions)
    group('Game files', openGame, saveGame,
      button('Export PGN', () => action('pgn')),
      button('Copy FEN', event => action('fen', event.currentTarget)), saveMessage)
    if (gameActions.length) group('Game actions', ...gameActions)
  }

  const adaptivePct = () => `${Math.max(0, Math.min(100, Math.round((game?.adaptive ?? 500) / 10)))}%`

  function playOptions() {
    const local = game.level === 'Local'
    const level = game.difficulty
    const style = game.style || 'Balanced'
    // Reorder the presentation only. Each click commits its engine choice,
    // which may open a confirmation before replacing a game in progress.
    function group(title, extraClass = '') {
      const row = element('div', extraClass ? `segments ${extraClass}` : 'segments')
      row.setAttribute('role', 'group')
      row.setAttribute('aria-label', title)
      items.append(element('h3', 'play-heading', title), row)
      return row
    }
    function option(row, text, index, selected) {
      const item = button(text, () => action('choose', index))
      item.setAttribute('aria-pressed', String(selected))
      row.append(item)
      return item
    }
    const opponent = group('Opponent')
    const levels = ['Adaptive', 'Beginner', 'Easy', 'Normal', 'Hard']
    const styles = ['Balanced', 'Tactician', 'Positional', 'Greedy']
    const levelIdx = Math.max(0, levels.indexOf(level))
    option(opponent, 'Rook', levelIdx + 1, !local)
    option(opponent, 'Two players', 0, local)
    const difficulty = group(local ? 'Rook difficulty' : 'Difficulty', 'levels')
    const difficultyNote = element('p', 'difficulty-note',
      !local && level === 'Adaptive'
        ? 'Adapts after each game; change anytime.'
        : 'Change difficulty or style anytime; your position stays.')
    difficultyNote.id = 'difficulty-note'
    for (const [i, name] of levels.entries()) {
      const item = option(difficulty, name, i + 1, !local && level === name)
      item.setAttribute('aria-describedby', difficultyNote.id)
      if (name === 'Adaptive') {
        item.classList.add('adaptive')
        item.append(element('span', 'adaptive-hint', 'Matches your play'))
        if (!local && level === 'Adaptive') {
          const band = element('div', 'adaptive-band')
          band.setAttribute('aria-hidden', 'true')
          band.style.setProperty('--rating', adaptivePct())
          band.append(element('span', 'adaptive-pip'))
          difficulty.append(band)
        }
      }
    }
    items.append(difficultyNote)
    const styleRow = group('Style', 'styles')
    const styleNote = element('p', 'style-note', styleSummaries[style] || styleSummaries.Balanced)
    styleNote.id = 'style-note'
    for (const [i, name] of styles.entries()) {
      const item = option(styleRow, name, 6 + i, !local && style === name)
      item.title = styleSummaries[name]
      item.setAttribute('aria-describedby', styleNote.id)
      const previewSummary = () => { styleNote.textContent = styleSummaries[name] }
      const restoreSummary = () => { styleNote.textContent = styleSummaries[style] || styleSummaries.Balanced }
      item.addEventListener('mouseenter', previewSummary)
      item.addEventListener('focus', previewSummary)
      item.addEventListener('mouseleave', restoreSummary)
      item.addEventListener('blur', restoreSummary)
    }
    items.append(styleNote)
    const sides = group(local ? 'Play against Rook as' : 'Play as')
    const pieces = { White: 'K', Random: 'Kk', Black: 'k' }
    for (const [i, name] of Object.keys(pieces).entries()) {
      const item = option(sides, name, 10 + i, !local && game.human === name.toLowerCase())
      const art = element('span', 'side-art')
      for (const key of pieces[name]) {
        const piece = image(26)
        piece.src = sets[prefs.set][key]
        art.append(piece)
      }
      item.prepend(art)
    }
    items.append(button('New game', () => action('choose', 13), 'primary'))
  }

  function choices() {
    if (view === 'Options') return playOptions()
    if (view === 'More') return moreItems()
    for (const [index, text] of game.choices.entries()) {
      const item = button(text, () => action('choose', index))
      if (view === 'Promotion') {
        const art = image(30)
        const piece = promotions[text]
        art.src = sets[prefs.set][game.turn === 'white' ? piece : piece.toLowerCase()]
        item.prepend(art)
      } else if (index > 0) {
        item.className = view === 'ConfirmResign' ? 'danger' : 'primary'
      }
      items.append(item)
    }
  }

  function switches() {
    // Only Done persists a preview. Escape, Back and outside clicks restore
    // the last saved settings as the panel closes.
    const draft = { set: prefs.set, notation: prefs.notation }
    const notationGroup = element('div', 'segments')
    notationGroup.setAttribute('role', 'group')
    notationGroup.setAttribute('aria-label', 'Move notation')
    const picker = setPicker(set => {
      draft.set = set
      update()
    })
    picker.select(draft.set)
    items.append(element('h3', 'play-heading', 'Chess set'), picker.group, element('h3', 'play-heading', 'Play'))
    function update() {
      picker.select(draft.set)
      for (const item of items.querySelectorAll('[data-pref]')) {
        item.setAttribute('aria-checked', String(draft[item.dataset.pref]))
      }
      for (const item of notationGroup.children) {
        item.setAttribute('aria-pressed', String(item.dataset.style === draft.notation))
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
    for (const [style, label] of [['San', 'SAN'], ['Fan', 'FAN'], ['Plain', 'Plain']]) {
      const item = button(label, () => {
        draft.notation = style
        update()
      })
      item.dataset.style = style
      item.setAttribute('aria-pressed', String(style === draft.notation))
      notationGroup.append(item)
    }
    items.append(element('h3', 'play-heading', 'Move notation'), notationGroup)
    actions.replaceChildren(
      button('Restore defaults', () => {
        draft.set = 'Graphite'
        draft.notation = 'San'
        for (const key of Object.keys(settings)) draft[key] = key !== 'blunderGuard' && key !== 'highContrast'
        update()
      }),
      button('Cancel', cancel),
      button('Done', () => action('save', draft), 'primary'),
    )
  }

  function positionPanel() {
    if (panel.hidden) return
    const fromHeader = view === 'ConfirmNew' && !viewFromOptions && opener?.id === 'new'
    panel.classList.toggle('from-header', fromHeader)
    let anchor = more
    if (view === 'Options' || view === 'ConfirmMode' || (view === 'ConfirmNew' && viewFromOptions)) anchor = options
    if (view === 'More' && opener === options) anchor = options
    if (view === 'Settings' && !fromMore) anchor = settingsButton
    if (view === 'Moves' && !fromMore) anchor = last
    if (!anchor.offsetWidth) anchor = prefs.study ? options : more
    for (const node of prefs.study ? [...tools, last] : tools) {
      node.setAttribute('aria-expanded', String(node === anchor && view !== 'Promotion' && !fromHeader))
    }
    if (view === 'Promotion') {
      const square = prefs.flipped ? 63 - game.promotion : game.promotion
      panel.style.setProperty('--center', `${(square % 8 + 0.5) * 12.5}%`)
      panel.classList.toggle('below', square < 8)
    } else {
      const { left, width } = (fromHeader ? opener : anchor).getBoundingClientRect()
      panel.style.setProperty('--center', `${left + width / 2 - root.getBoundingClientRect().left}px`)
    }
  }

  function showPanel(next, returnTo) {
    viewFromOptions = view === 'Options'
    view = next
    items.replaceChildren()
    actions.hidden = view !== 'Settings'
    panel.hidden = view === 'Closed'
    root.classList.toggle('open', !panel.hidden)
    if (panel.hidden) {
      for (const node of tools) node.setAttribute('aria-expanded', 'false')
      if (prefs.study) last.setAttribute('aria-expanded', 'false')
      const target = opener?.offsetWidth && !opener.disabled ? opener : board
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
    } else if (view === 'Options') {
      title = 'Play options'
    }
    heading.textContent = title
    if (view === 'Moves') {
      if (game.opening) {
        items.append(element('p', 'opening-tag', `${game.opening.eco} · ${game.opening.name}`))
      }
      if (prefs.moves.length) {
        const list = element('ol', 'scoresheet')
        list.setAttribute('aria-label', 'Moves in order')
        scoreMoves(list, prefs.moves, game.moves.length, action)
        const start = button('Starting position', () => action('seek', 0))
        if (!game.moves.length) start.setAttribute('aria-current', 'step')
        items.append(start, list)
      } else items.append(element('p', 'empty', 'No moves yet.'))
    }
    else if (view === 'Settings') switches()
    else choices()

    positionPanel()
    items.scrollTop = 0
    const link = returnTo && items.querySelector(`[data-link="${returnTo}"]`)
    const focus = link || items.querySelector('button[aria-current], [aria-pressed="true"], [role="radio"][aria-checked="true"]') ||
      items.querySelector('button:enabled:not([hidden]), ol') || close
    focus.focus({ preventScroll: true })
    focus.scrollIntoView({ block: 'nearest' })
  }

  function render(state, preferences) {
    game = state
    prefs = preferences
    root.classList.toggle('animate', prefs.animate)
    bar.classList.toggle('over', game.over)
    root.classList.toggle('study', prefs.study)
    root.classList.toggle('postgame', prefs.postgame)
    root.classList.toggle('retry', prefs.retry)
    takeBack.disabled = prefs.retry || game.panel === 'Promotion' ||
      (prefs.study && !prefs.practice ? !game.moves.length : !game.undo)
    hint.disabled = game.bot || game.over
    status.classList.toggle('check', game.check && !game.over)
    status.textContent = prefs.postgame ? 'Final position' : prefs.retry ? 'Retry position' : game.status
    offer.hidden = !game.offered
    more.setAttribute('aria-label', game.offered ? 'More: draw offered' : 'More')
    const entry = prefs.moves[game.moves.length - 1]
    notation.textContent = prefs.notation === 'Plain' ? game.moves.at(-1) || 'Start' : entry || 'Start'
    last.hidden = !prefs.moves.length || prefs.postgame || prefs.retry || prefs.resultStudy
    last.disabled = !prefs.moves.length
    last.title = last.disabled ? 'No moves yet' : `${prefs.study ? 'Moves' : 'Review moves'}: ${entry || 'Start'}`
    last.setAttribute('aria-label', last.title)
    if (prefs.study) {
      last.setAttribute('aria-haspopup', 'dialog')
      last.setAttribute('aria-controls', panel.id)
      last.setAttribute('aria-expanded', String(view === 'Moves' && !fromMore))
    } else {
      last.removeAttribute('aria-haspopup')
      last.removeAttribute('aria-controls')
      last.removeAttribute('aria-expanded')
    }
    const local = game.level === 'Local'
    const left = local ? 'white' : game.human
    const right = left === 'white' ? 'black' : 'white'
    rook.alt = left === 'white' ? 'White' : 'Black'
    if (rook.src !== seats[left]) rook.src = seats[left]
    if (seat.src !== seats[right]) seat.src = seats[right]
    const mat = game.material ?? 0
    const absMat = Math.abs(mat)
    const leftAdv = (left === 'white' && mat > 0) || (left === 'black' && mat < 0)
    const rightAdv = (right === 'white' && mat > 0) || (right === 'black' && mat < 0)
    leftMaterial.textContent = leftAdv ? `+${absMat}` : ''
    leftMaterial.hidden = !leftAdv
    rightMaterial.textContent = rightAdv ? `+${absMat}` : ''
    rightMaterial.hidden = !rightAdv

    function renderCaptured(node, letters) {
      const key = `${prefs.set}:${letters}`
      if (node.dataset.key === key) return
      node.dataset.key = key
      node.replaceChildren()
      let prev = ''
      for (const ch of letters) {
        const img = image(14)
        img.src = sets[prefs.set][ch]
        if (prev && prev === ch) img.className = 'same'
        else if (prev) img.className = 'gap'
        node.append(img)
        prev = ch
      }
      node.hidden = !letters.length
    }
    const leftCaps = game.captured?.[left] ?? ''
    const rightCaps = game.captured?.[right] ?? ''
    renderCaptured(leftCaptured, game.offered ? '' : leftCaps)
    renderCaptured(rightCaptured, rightCaps)
    leftSub.hidden = leftMaterial.hidden && leftCaptured.hidden
    rightSub.hidden = rightMaterial.hidden && rightCaptured.hidden

    const quiet = game.quiet ?? 0
    const reps = game.reps ?? 1
    const showDrawCue = !game.over && (quiet >= 60 || reps >= 2)
    drawCue.hidden = !showDrawCue
    if (showDrawCue) {
      if (reps >= 2) {
        drawCue.textContent = `${reps}×`
        drawCue.classList.add('urgent')
        drawCue.title = 'Position repeated'
      } else {
        drawCue.textContent = `${Math.floor(quiet / 2)}/50`
        drawCue.classList.toggle('urgent', quiet >= 90)
        drawCue.title = '50-move rule progress'
      }
    } else {
      drawCue.textContent = ''
      drawCue.classList.remove('urgent')
    }
    const review = prefs.study
    mode.textContent = review ? 'More' : local ? 'Two players' : `Rook · ${game.level}`
    compactMode.textContent = review ? 'More' : local ? '2 players' : `Rook · ${game.level[0]}`
    const label = prefs.study ? 'More review tools' : `Play options: ${mode.textContent}, ${right}`
    options.setAttribute('aria-label', label)
    options.title = `${label} (P)`
    marker.hidden = game.over
    marker.classList.toggle('snap', Boolean(prefs.replaced))
    marker.classList.toggle('right', game.turn === right)
    marker.classList.toggle('thinking', Boolean(game.bot && !game.over && game.panel === 'Closed'))

    const next = game.panel === 'More' && subview ? subview : game.panel
    if (view !== next) showPanel(next)
    else if (view === 'Options') panel.querySelector('.adaptive-band')?.style.setProperty('--rating', adaptivePct())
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
    } else if (view !== 'Promotion' && (key === 'm' || key === 'p' || key === ',')) {
      if (!event.repeat) open(key === ',' ? 'Settings' : key === 'm' ? 'More' : 'Options')
    } else if (view === 'Closed' || !panelKey(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  })

  document.addEventListener('click', event => {
    if (view === 'Closed' || event.target.closest?.('dialog[open]') ||
        panel.contains(event.target) || (prefs.study && last.contains(event.target)) ||
        tools.some(node => node.contains(event.target))) return
    cancel()
  }, true)
  const resize = new ResizeObserver(positionPanel)
  for (const node of [root, ...tools, last]) resize.observe(node)
  return { render, renderGameSave, open }
}
