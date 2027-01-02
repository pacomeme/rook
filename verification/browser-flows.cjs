// Run after make web, with playwright-core and its Chromium headless shell.
// Every case uses a fresh, temporary profile. No server or internet required.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright-core')

async function opening() {
  const { createEngine } = await import('../site/engine.mjs')
  const game = await createEngine(readFileSync('build/rook.wasm'))
  try {
    // Start after 1. f3 e5, so a random book reply can't change the exercise.
    assert.ok(game.loadRecord(`R2|${game.fen()}|C|H|W|-|P|53,45,0;12,28,0`))
    return { name: 'opening.rook', mimeType: 'application/octet-stream', buffer: Buffer.from(game.save()) }
  } finally {
    game.dispose()
  }
}

async function exercise(page, hosted, file) {
  const { width } = page.viewportSize()
  const label = `${hosted ? 'hosted' : 'offline'}-${width}`
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  const $ = selector => page.locator(selector)
  const square = name => $(`#board [aria-label^="${name},"]`)
  const position = () => $('#board [role=gridcell]').evaluateAll(squares =>
    squares.map(square => [square.dataset.square, square.dataset.piece]))
  const move = async (from, to) => {
    for (const name of [from, to]) {
      if (width < 800) await square(name).tap()
      else await square(name).click()
    }
  }
  async function capture(state) {
    await page.screenshot({ path: `build/browser-flows/${label}-${state}.png`, animations: 'disabled' })
    const clipped = await page.evaluate(() => {
      const surface = document.querySelector('dialog[open]') ?? document.documentElement
      return surface.scrollWidth > surface.clientWidth + 1
    })
    assert.equal(clipped, false, `${label}: horizontal overflow in ${state}`)
  }

  if (hosted) {
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname
      if (!['/', '/home.css', '/graphite.webp', '/rook.png'].includes(path)) return route.abort()
      return route.fulfill({ path: `build/site${path === '/' ? '/index.html' : path}` })
    })
    await page.goto('https://rook.test/')
    await page.getByRole('link', { name: 'Play in browser' }).click()
  } else {
    await page.context().setOffline(true)
    await page.goto(pathToFileURL(resolve('build/Rook.html')).href)
  }
  await $('#drills-btn:enabled').waitFor()
  await capture('play')
  assert.equal((await position()).length, 64)
  assert.match(await $('#drills-btn').innerText(), /Learn/)
  assert.match(await $('#games').innerText(), /Games/)
  await $('#games').click()
  await $('#library-import').click()
  await $('#game-file').setInputFiles(file)
  await $('#load-game').click()
  await $('#board [aria-label^="f3, White pawn"]').waitFor()
  const live = await position()
  await $('#strip .more').click()
  await $('#strip .panel[data-view=More]').waitFor()
  await capture('more')
  assert.equal(await $('#strip .more-group').getByText('Game files').count(), 1)
  await $('#strip [data-link=Moves]').click()
  await $('#strip .panel[data-view=Moves]').waitFor()
  await $('#strip .back').click()
  await $('#strip .panel[data-view=More]').waitFor()
  await page.keyboard.press('Escape')
  await $('#strip .panel:visible').waitFor({ state: 'hidden' })
  await $('#palette-btn').click()
  await $('#palette-input').fill('Puzzles')
  await $('#palette-input').press('Enter')
  await $('#drills [data-tab=puzzles][aria-selected=true]').waitFor()
  await page.keyboard.press('Escape')
  await $('#drills').waitFor({ state: 'hidden' })
  assert.deepEqual(await position(), live, 'browsing commands and scores leaves the game intact')
  await $('#drills-btn').click()
  await page.getByRole('dialog', { name: /Learn/ }).waitFor()
  await capture('learn')
  await page.keyboard.press('Escape')
  await $('#drills-btn:focus').waitFor()
  await page.keyboard.press('l')
  await $('#learn-start').click()
  await move('d1', 'd8')
  await $('#advice strong').getByText(/Solved/).waitFor()
  await $('#advice [data-action=return]').click()
  assert.deepEqual(await position(), live, 'return from the starter')
  await $('#drills-btn').click()
  await $('[data-tab=overview]').press('ArrowRight')
  await $('[data-tab=puzzles][aria-selected=true]:focus').waitFor()
  await page.keyboard.press('Escape')
  await $('#drills-btn:focus').waitFor()
  for (const [tab, list] of [['puzzles', 'puzzle'], ['stories', 'stories'], ['endgames', 'endgame'], ['openings', 'openings']]) {
    await $('#drills-btn').click()
    await $(`[data-tab=${tab}]`).click()
    await $(`#${list}-list button`).first().click()
    await $('#advice:visible').waitFor()
    assert.notDeepEqual(await position(), live, `enter ${tab}`)
    if (tab === 'stories') await $('#play-nav').click()
    else await $('#advice [data-action=return]').click()
    await $('#advice').waitFor({ state: 'hidden' })
    assert.deepEqual(await position(), live, `return from ${tab}`)
  }
  await page.reload()
  await $('#drills-btn:enabled').waitFor()
  assert.deepEqual(await position(), live, 'learning must not overwrite the resumed game')

  await move('g2', 'g4')
  await $('#board [aria-label^="h4, Black queen"]').waitFor({ timeout: 12000 })
  await $('#drills-badge:visible').waitFor()
  const final = await position()
  const retry = page.getByRole('button', { name: /Retry move 2/i }).first()
  await retry.waitFor()
  await capture('result')
  const action = await retry.boundingBox()
  assert.ok(action.y >= 0 && action.y + action.height <= page.viewportSize().height + 1,
    `${label}: retry should be visible immediately after mate`)
  if (hosted && width >= 780) {
    const board = await $('#board').boundingBox()
    const result = await $('#finish').boundingBox()
    assert.ok(result.x >= board.x + board.width && result.width >= 230, 'result fits beside the board')
  }
  await retry.click()
  await $('#advice:visible').waitFor()
  assert.deepEqual(await position(), live, 'retry starts before the human mistake')
  assert.doesNotMatch(await $('#advice').innerText(), /\be4\b/)
  await capture('retry')
  await move('g2', 'g4')
  await $('#advice').getByText(/Qh4#|Look closer/).first().waitFor()
  assert.deepEqual(await position(), live, 'an unsuccessful attempt does not commit')
  if (width === 320 || width === 1280) {
    await $('#preview-line').click()
    await $('#board [aria-label^="h4, Black queen"]').waitFor()
    await $('#board [aria-label^="d8, Black queen"]').waitFor()
    assert.deepEqual(await position(), live, 'preview returns to the decision')
  }
  await $('#take-back').click()
  await move('e2', 'e4')
  await $('#board [aria-label^="e4, White pawn"]').waitFor()
  await capture('solved')
  await $('#advice [data-action=return]').click()
  await retry.waitFor()
  assert.deepEqual(await position(), final)
  await $('[data-action=review]:visible').first().click()
  await $('#review:visible').waitFor()
  await capture('review')
  assert.deepEqual(await $('#ribbon button').allTextContents(), ['1. f3', '1... e5', '2. g4', '2... Qh4#'])
  await $('#scrub').press('Home')
  await $('#board [aria-label^="f2, White pawn"]').waitFor()
  await $('#moment-pips [data-ply="2"]').click()
  await $('#show-idea').click()
  assert.match(await $('#advice').innerText(), /\be4\b/)
  await $('#take-back').click()
  assert.doesNotMatch(await $('#advice').innerText(), /\be4\b/)
  assert.deepEqual(await position(), live, 'chart marker opens the same retry')
  await $('#advice [data-action=return]').click()
  await $('#finish [data-action=review]').click()
  await $('#review [data-action=return]').click()
  assert.deepEqual(await position(), final)
  await $('#drills-btn').click()
  await $('#drills[open]').waitFor()
  await capture('practice')
  assert.match(await $('#learn-start').innerText(), /Practice/)
  await $('#learn-start').click()
  await $('#advice:visible').waitFor()
  await $('#advice [data-action=return]').click()
  assert.deepEqual(await position(), final, 'return from due practice')
  await page.reload()
  await $('#games:enabled').click()
  const saved = $('#records .record')
  assert.equal(await saved.count(), 1, 'practice must not create extra history')
  assert.match(await saved.innerText(), /checkmate/i)
  await saved.click()
  await retry.waitFor()
  assert.deepEqual(await position(), final, 'reopening the finished game')
  if (width === 1280 || width === 320) {
    const load = async pgn => {
      await $('#games').click()
      await $('#library-import').click()
      await $('#game-text').fill(pgn)
      await $('#load-game').click()
      await $('#game-text').waitFor({ state: 'hidden' })
    }
    // A fragment starting with Black must use the scoresheet's move number.
    await load('[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 23"]\n\n23... e5 24. g4 Qh4# 0-1')
    await page.getByRole('button', { name: /Retry move 24/i }).first().click()
    assert.deepEqual(await position(), live)
    await $('#advice [data-action=return]').click()
    await load('[SetUp "1"]\n[FEN "r6k/1P4pp/8/8/8/8/8/7K w - - 0 42"]\n\n42. b8=Q+ Rxb8 0-1')
    const beforePromotion = await position()
    await $('#finish').getByRole('button', { name: /Retry move 42/i }).click()
    if (width === 320) await move('b7', 'a8')
    else await square('b7').dragTo(square('a8'))
    await $('#strip .panel[data-view=Promotion]').getByRole('button', { name: 'Queen' }).click()
    await $('#board [aria-label^="a8, White queen"]').waitFor()
    await $('#advice [data-action=return]').click()
    assert.deepEqual(await position(), beforePromotion, 'promotion retry restores the original result')
    await load('1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Nf3 Be7 1/2-1/2')
    await page.getByText(/no clear turning point/i).first().waitFor()
    assert.equal(await page.getByRole('button', { name: /Retry move/i }).count(), 0)
    await capture('draw')
  }
  assert.deepEqual(errors, [])
}

async function main() {
  const file = await opening()
  const browser = await chromium.launch()
  try {
    for (const hosted of [false, true]) {
      for (const [width, height] of [[1280, 800], [780, 850], [320, 568], [667, 375], [375, 667]]) {
        console.log(hosted ? 'Hosted' : 'Offline', width, height)
        const page = await browser.newPage({
          viewport: { width, height }, hasTouch: width < 800,
          reducedMotion: hosted ? 'no-preference' : 'reduce',
        })
        try {
          await exercise(page, hosted, file)
        } catch (error) {
          await page.screenshot({ path: 'build/browser-flows/failure.png' })
          throw error
        } finally {
          await page.close()
        }
      }
    }
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
