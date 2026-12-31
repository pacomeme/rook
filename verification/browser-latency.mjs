// Paste this entire file into DevTools on a built Rook page in a disposable,
// fresh browser profile. Run once for hosted HTML and once for Rook.html.
// Keep the tab visible and focused. Results are printed as JSON in the console.
// This script drives accessible DOM controls; it does not patch the app.
;(async () => {
  const samplesPerTier = 20
  const timeoutMs = 30000
  const openings = [['e2', 'e4'], ['d2', 'd4'], ['g1', 'f3'], ['c2', 'c4'], ['b1', 'c3']]
  const $ = selector => document.querySelector(selector)
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const board = $('#board')
  const announcement = $('#announce')
  assert(board && announcement && $('#new') && $('#game-panel'), 'Open a built Rook page first.')
  assert(!document.hidden, 'Keep the page visible throughout the run.')
  assert(confirm('This test creates and replaces games. Run ONLY in a disposable fresh browser profile, never your normal profile. Continue?'), 'Cancelled.')
  try {
    assert(!Object.keys(localStorage).some(key => key.startsWith('rook.')), 'Rook data already exists in this profile. Use a fresh profile.')
  } catch (error) {
    if (error.message.includes('already exists')) throw error
    throw Error('Cannot verify browser storage is fresh; use a fresh profile with storage enabled.')
  }
  const square = name => board.querySelector(`[data-square="${name}"]`)
  const click = node => { assert(node && !node.disabled, 'Expected control missing or disabled'); node.click() }
  const button = (parent, text) => parent && [...parent.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  const waitFor = async (test, description, timeout = timeoutMs) => {
    const until = performance.now() + timeout
    while (!test()) {
      assert(!document.hidden, 'Page became hidden; timings invalid.')
      if (performance.now() > until) throw Error(`Timed out waiting for ${description}`)
      await pause(10)
    }
  }
  const starting = () => square('e2')?.dataset.piece === 'P' && square('e7')?.dataset.piece === 'p' &&
    !square('e4')?.dataset.piece && !square('d4')?.dataset.piece && !square('f3')?.dataset.piece &&
    !square('c4')?.dataset.piece && !square('c3')?.dataset.piece
  await waitFor(() => !$('#new').disabled && square('e2'), 'app startup')
  assert(starting() && board.getAttribute('aria-disabled') === 'false', 'Expected a fresh starting game with White to move.')

  // Announcements are updated synchronously during the render immediately after
  // each engine commit. MutationObserver timestamps the completed DOM update at
  // the next microtask, not the internal WASM commit itself.
  let events = []
  const observer = new MutationObserver(() => events.push({ time: performance.now(), text: announcement.textContent }))
  observer.observe(announcement, { childList: true, characterData: true, subtree: true })
  const results = {}
  const p95 = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
  async function reset() {
    click($('#new'))
    if (!$('#game-panel').hidden) {
      assert($('#game-panel').dataset.view === 'ConfirmNew', 'Unexpected new-game panel')
      click(button($('#game-panel'), 'New game'))
    }
    await waitFor(starting, 'new starting position')
    assert(board.getAttribute('aria-disabled') === 'false', 'Expected human White to move')
  }
  function level(name) {
    click($('#strip button.mode'))
    const group = $('#game-panel [role="group"][aria-label="Difficulty"]')
    click(button(group, name))
    assert($('#game-panel').hidden && $('#strip button.mode').getAttribute('aria-label').includes(`Rook · ${name}`), `Could not select ${name}`)
  }
  async function move(from, to) {
    events = []
    click(square(from))
    assert(square(to)?.getAttribute('aria-label')?.includes('legal destination'), `Illegal opening ${from}-${to}`)
    click(square(to))
    await waitFor(() => events.length >= 1, 'human commit')
    assert(square(to)?.dataset.piece && !square(from)?.dataset.piece, 'Human move did not commit')
    return events[0]
  }
  async function reply(human) {
    await waitFor(() => events.length >= 2, 'bot commit')
    assert(events.length === 2 && board.getAttribute('aria-disabled') === 'false', 'Unexpected game state or extra announcement')
    const bot = events[1]
    // Two frames provide a paint opportunity, then wait for any move glide.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const animations = board.getAnimations({ subtree: true }).filter(a => a.playState === 'running')
    await Promise.all(animations.map(a => a.finished.catch(() => {})))
    return { commitMs: bot.time - human.time, presentationMs: performance.now() - human.time, human: human.text, bot: bot.text }
  }
  try {
    for (const tier of ['Easy', 'Normal', 'Hard']) {
      await reset()
      level(tier)
      const samples = []
      for (let i = 0; i < samplesPerTier; i++) {
        if (i) await reset()
        const human = await move(...openings[i % openings.length])
        samples.push(await reply(human))
      }
      results[tier] = {
        count: samples.length,
        commitP95Ms: p95(samples.map(s => s.commitMs)),
        presentationP95Ms: p95(samples.map(s => s.presentationMs)),
        samples,
      }
      console.log(`Rook browser latency: ${tier}`, results[tier])
    }
    // Let the normal glide finish and give Hard a chance to start searching.
    // Keep this deliberately suspended reply out of the timing sample.
    await reset()
    await move('e2', 'e4')
    await pause(145)
    assert(events.length === 1, 'Hard already replied before the suspension check')
    click($('#help'))
    assert($('#instructions').open, 'Help dialog did not open')
    await pause(1_150)
    assert(events.length === 1, 'Bot moved while the dialog was open')
    click($('#instructions form button'))
    await waitFor(() => events.length === 2 && board.getAttribute('aria-disabled') === 'false', 'reply after closing dialog')
    console.log('Rook browser latency complete', {
      url: location.href, userAgent: navigator.userAgent,
      note: 'DOM announcement microtask approximates each commit; presentation is after two animation frames and board animations, not a hardware display timestamp. Includes normal human-move animation delay.',
      suspendedDialog: 'passed',
      results,
    })
  } finally {
    observer.disconnect()
  }
})().catch(error => console.error('Rook browser latency aborted:', error))
