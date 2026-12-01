import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { applyAction } from '../src/engine/actions.ts'
import { sectionKey } from '../src/engine/alignment.ts'
import { addCalendarMonths } from '../src/engine/calendar.ts'
import { newGame } from '../src/engine/simulation.ts'

const executablePath = [process.env.METROLAB_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path))
assert.ok(executablePath, 'Set METROLAB_CHROME to a Chromium executable.')
const browser = await chromium.launch({ executablePath })
const url = process.env.METROLAB_URL ?? 'http://localhost:4173/MetroLab/'
const exact = (scope, name) => scope.getByRole('button', { name, exact: true })
const dock = (page) => page.getByTestId('draw-controls')
const map = (page) => page.getByTestId('city-map')
const errors = []
const screenshots = process.env.METROLAB_SCREENSHOTS

async function pageFrom(game) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error) })
  if (game) await page.addInitScript((initial) => {
    if (!localStorage.getItem('metrolab.save')) localStorage.setItem('metrolab.save', JSON.stringify({ savedAt: new Date().toISOString(), game: initial }))
  }, game)
  assert.equal((await page.goto(url))?.status(), 200)
  await page.getByRole('button', { name: game ? /Continue game/ : /Sandbox mode/ }).click()
  await page.locator('[data-testid="hk-map-canvas"][data-assets="ready"]').waitFor({ timeout: 18000 })
  return page
}

async function coordinates(page, [x, y]) {
  return map(page).evaluate((svg, point) => {
    const screen = new DOMPoint(...point).matrixTransform(svg.getScreenCTM())
    return { x: screen.x, y: screen.y }
  }, [x, y])
}

async function clickPoint(page, point) {
  const screen = await coordinates(page, point)
  await page.mouse.click(screen.x, screen.y)
}

async function drag(page, from, to) {
  const a = await coordinates(page, from), b = await coordinates(page, to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 7 })
  await page.mouse.up()
}

async function zoom(page, world, wheels) {
  for (let i = 0; i < wheels; i++) {
    const camera = await map(page).getAttribute('viewBox')
    const screen = await coordinates(page, world)
    await page.mouse.move(screen.x, screen.y)
    await page.mouse.wheel(0, -190)
    await page.waitForFunction((old) => document.querySelector('[data-testid="city-map"]').getAttribute('viewBox') !== old, camera)
  }
}

async function saved(page) {
  await exact(page, 'Settings').click()
  await page.getByRole('dialog').getByRole('button', { name: /Save game/ }).click()
  return page.evaluate(() => JSON.parse(localStorage.getItem('metrolab.save')))
}

function act(game, command) {
  const result = applyAction(game, command)
  assert.ok(result.game, command.type + ': ' + result.error)
  return result.game
}

function makeLine(game, points, name, props = {}) {
  const stops = points.map((_, index) => 'new-' + index)
  const proposed = Object.fromEntries(stops.map((id, index) => [id, { x: points[index][0], y: points[index][1] }]))
  return act(game, { type: 'saveLine', design: { stops, proposed, name, color: '#2864d4', circular: false, ...props } })
}

async function planning() {
  const page = await pageFrom()
  const points = [[380, 905], [381.5, 905], ...Array.from({ length: 16 }, (_, index) => [394 + index * 12, 905])]
  await zoom(page, [480, 905], 6)
  await exact(page, 'Draw line').click()
  const original = await saved(page)
  for (const point of points) await clickPoint(page, point)
  assert.equal(await page.getByTestId('proposed-station').count(), 18)
  await map(page).focus()
  await page.keyboard.press('Enter')
  assert.ok(await page.getByTestId('confirm-construction').isDisabled())
  const blocker = page.locator('[data-testid="draft-blocker"][data-error="tooClose"]').first()
  const before = await map(page).getAttribute('viewBox')
  await blocker.click()
  await page.waitForFunction((old) => document.querySelector('[data-testid="city-map"]').getAttribute('viewBox') !== old, before)
  await page.keyboard.press('Escape')
  assert.equal(await page.getByTestId('proposed-station').count(), 18)
  await exact(page, 'Draw line').click()
  const sections = page.getByTestId('draft-sections')
  await sections.locator('summary').click()
  await exact(sections, 'Remove planned track').first().click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  await exact(sections, 'Remove planned track').nth(7).click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  assert.equal(await page.getByTestId('draft-gap-track').count(), 2)
  const interrupted = await saved(page)
  assert.equal(interrupted.game.funds, original.game.funds)
  assert.equal(interrupted.planning.active.stops.length, 18)
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  await page.getByTestId('draft-gap').first().waitFor()
  assert.equal(await page.getByTestId('draft-gap').count(), 2)
  await blocker.click()
  await exact(dock(page), 'Finish drawing').click()
  const first = page.locator('.draft-stops li').first().locator('.draft-pick-stop')
  await first.click()
  await drag(page, points[0], [373, 905])
  await exact(dock(page), 'Finish drawing').click()
  assert.equal(await blocker.count(), 0)
  await page.getByTestId('draft-gap').first().click()
  await exact(dock(page), 'Apply section geometry').click()
  assert.equal(await page.getByTestId('draft-gap').count(), 1)
  await page.getByTestId('draft-gap').first().click()
  await clickPoint(page, [472, 908])
  const control = page.getByTestId('track-control').first()
  await control.waitFor()
  await drag(page, [472, 908], [473, 906])
  await page.getByTestId('curve-radius').first().waitFor()
  await exact(dock(page), 'Apply section geometry').click()
  assert.equal(await page.getByTestId('draft-gap-track').count(), 0)
  assert.equal((await saved(page)).game.funds, original.game.funds)
  await page.getByTestId('confirm-construction').click()
  assert.equal((await saved(page)).game.stations.length, 18)
  await page.close()
}

async function splitAndConnect() {
  let seed = makeLine(newGame('sandbox', 'hong-kong'), [350, 400, 450, 500, 550, 600].map((x) => [x, 905]), 'West corridor')
  seed = act(seed, { type: 'buyTrain', id: seed.lines[0].id })
  const page = await pageFrom(seed)
  await zoom(page, [475, 905], 4)
  await exact(page, 'Demolish').click()
  const middle = await coordinates(page, [475, 905])
  await page.mouse.move(middle.x, middle.y)
  await page.getByTestId('demolition-preview').waitFor({ state: 'attached' })
  assert.equal(await page.getByTestId('demolition-preview').locator('path').count(), 1)
  await clickPoint(page, [475, 905])
  await exact(page, 'Demolish section').click()
  await page.getByRole('dialog').getByText(/West corridor.*Cost|This affects West corridor/).waitFor()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  const split = (await saved(page)).game
  assert.equal(split.lines.length, 2)
  assert.equal(split.lines[0].id, seed.lines[0].id)
  assert.equal(split.lines[1].splitFrom.name, 'West corridor')
  await exact(page, 'Undo').click()
  assert.deepEqual((await saved(page)).game.lines, seed.lines)
  await exact(page, 'Redo').click()
  assert.deepEqual((await saved(page)).game.lines, split.lines)
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  await exact(page, 'Through running').click()
  const [first, second] = split.lines
  await page.getByTestId('through-first').selectOption(first.id)
  await page.getByTestId('through-second').selectOption(second.id)
  await page.getByTestId('through-from').selectOption(first.stops.at(-1))
  await page.getByTestId('through-to').selectOption(second.stops[0])
  const panel = page.getByTestId('through-panel')
  await panel.getByText(/no physical route/).waitFor()
  assert.equal(await exact(panel, 'Confirm through running').count(), 0)
  await exact(panel, 'Build physical link').click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  await page.getByTestId('physical-connection').waitFor({ state: 'attached' })
  const linked = (await saved(page)).game
  assert.deepEqual(linked.lines, split.lines)
  await page.getByTestId('through-keep').selectOption(second.id)
  await page.getByTestId('through-map-preview').waitFor({ state: 'attached' })
  await exact(panel, 'Confirm through running').click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  const merged = (await saved(page)).game
  assert.equal(merged.lines[0].id, second.id)
  assert.deepEqual(merged.lines[0].stops, seed.lines[0].stops)
  assert.equal(merged.archivedLines[0].line.id, first.id)
  await exact(page, 'Undo').click()
  assert.deepEqual((await saved(page)).game.lines, linked.lines)
  await exact(page, 'Redo').click()
  assert.deepEqual((await saved(page)).game.lines, merged.lines)
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  assert.deepEqual((await saved(page)).game.lines, merged.lines)
  await page.close()
}

async function historicalOperations() {
  const page = await pageFrom()
  const messages = []
  page.on('worker', (worker) => messages.push(worker.url()))
  assert.match(await page.getByTestId('game-date').innerText(), /October 1, 1979/)
  const construct = async (points) => {
    await exact(page, 'Draw line').click()
    for (const point of points) {
      await clickPoint(page, point)
      const connection = page.getByTestId('construction-connection')
      if (await connection.isVisible()) await exact(connection, 'New line').click()
    }
    await page.getByTestId('finish-drawing').click()
    await page.getByTestId('confirm-construction').click()
  }
  const central = [642.7, 913.5]
  await construct([[303.5, 907.4], [400.5, 887.8], central])
  const inaugural = (await saved(page)).game
  assert.equal(inaugural.lines[0].operations.mode, 'auto')
  assert.ok(inaugural.trains.some((train) => train.vehicle?.model === 'm' && train.active))
  assert.ok(inaugural.lifetime.fleetCapital > 0)
  const panel = page.getByTestId('line-detail')
  assert.ok(Number(await panel.getAttribute('data-interval')) > 0)
  const manager = panel.locator('summary').filter({ hasText: 'Operations management' })
  await manager.click()
  await page.getByLabel('Fleet management').selectOption('manual')
  await page.getByLabel('Total trains', { exact: true }).fill('3')
  await page.getByLabel('Reserve train', { exact: true }).fill('1')
  await page.getByLabel('Morning peak', { exact: true }).fill('8')
  await exact(page, 'Apply operating plan').click()
  assert.equal((await saved(page)).game.lines[0].operations.settings.headways.morning, 8)
  await exact(page, 'Reset fields to automatic').click()
  await exact(page, 'Apply operating plan').click()
  assert.equal((await saved(page)).game.lines[0].operations.mode, 'auto')
  await manager.click()
  await exact(page, '4× speed').click()
  const moving = map(page).getByTestId('map-train').first()
  await moving.waitFor()
  const firstPosition = await moving.getAttribute('transform')
  await page.waitForFunction((previous) => [...document.querySelectorAll('[data-testid="map-train"]')].some((train) =>
    train.getAttribute('transform') !== previous), firstPosition)
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="metric-ridership"]')?.textContent?.replace(/\D/g, '')) > 0)
  await exact(page, 'Pause').click()
  await construct([central, [798.4, 722.9], [961.4, 376.5]])
  let game = (await saved(page)).game
  assert.equal(game.lines.length, 2)
  assert.equal(game.lines[0].stops.at(-1), game.lines[1].stops[0])
  assert.ok(game.trains.some((train) => train.lineId === game.lines[1].id && train.vehicle && train.active))
  await exact(page, '4× speed').click()
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="metric-ridership"]')?.textContent?.replace(/\D/g, '')) > 30)
  await exact(page, 'Pause').click()
  await page.locator('.inspector .entity-row').filter({ hasText: /T\d+/ }).first().click()
  await page.getByTestId('train-detail').getByText('Next station', { exact: true }).waitFor()
  await exact(page.getByTestId('train-detail'), 'Back').click()
  game = (await saved(page)).game
  assert.ok(game.today.arrived && game.hongKong.boardings > 0)
  if (screenshots) {
    mkdirSync(screenshots, { recursive: true })
    await page.getByLabel('Map layer').selectOption('trains')
    await page.getByRole('status').filter({ hasText: 'Game saved locally.' }).waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(screenshots, 'hong-kong-dispatch.png'), animations: 'disabled' })
  }
  const advance = page.getByTestId('calendar-advance')
  await advance.selectOption('3')
  const cancel = page.getByRole('dialog', { name: 'Advance calendar' }).getByRole('button', { name: 'Cancel', exact: true })
  await cancel.click()
  assert.equal((await saved(page)).game.minute, game.minute)
  const report = page.getByRole('dialog', { name: 'Operations report' }).getByTestId('operating-report')
  const runAdvance = async (months) => {
    const before = performance.now()
    await advance.selectOption(String(months))
    try { await report.waitFor({ timeout: 170000 }) } catch (error) {
      console.error({ date: await page.getByTestId('game-date').innerText(), workers: messages,
        dialogs: await page.getByRole('dialog').allTextContents(), notices: await page.getByRole('status').allTextContents() })
      throw error
    }
    assert.ok(Number(await report.getAttribute('data-arrivals')) > 0)
    assert.ok(Number(await report.getAttribute('data-expenses')) > 0)
    if (screenshots && months === 1) await page.screenshot({ path: join(screenshots, 'hong-kong-month-report.png'), animations: 'disabled' })
    await exact(page.getByRole('dialog'), 'Close').click()
    const advanced = (await saved(page)).game
    console.log('Advance', months, 'months', Math.round(performance.now() - before), 'ms; completed trips',
      advanced.operatingBook.lastAdvance.totals.arrived, 'transfers', advanced.operatingBook.lastAdvance.totals.transfers,
      'sampled days', advanced.operatingBook.lastAdvance.estimatedDays)
    return advanced
  }
  const month = await runAdvance(1)
  assert.equal(month.minute, addCalendarMonths(game, 1))
  assert.ok(month.operatingBook.lastAdvance.totals.transfers > 0)
  assert.equal(month.operatingBook.lastAdvance.totals.fares, month.lifetime.fares - game.lifetime.fares)
  const advanced = await runAdvance(12)
  assert.equal(advanced.minute, addCalendarMonths(month, 12))
  assert.equal(advanced.operatingBook.lastAdvance.totals.fares, advanced.lifetime.fares - month.lifetime.fares)
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  assert.match(await page.getByTestId('game-date').innerText(), /November 1, 1980/)
  const resumed = (await saved(page)).game
  assert.deepEqual(resumed.trains, advanced.trains)
  assert.equal(resumed.funds, advanced.funds)
  assert.deepEqual(resumed.operatingBook, advanced.operatingBook)
  await zoom(page, [723, 817], 2)
  await drag(page, [725, 820], [765, 835])
  await exact(page, '繁中').click()
  assert.match(await page.getByTestId('game-date').innerText(), /1980年11月1日/)
  await exact(page, 'English').click()
  await exact(page, 'Analytics').click()
  const timeline = page.locator('.calendar-timeline')
  await timeline.locator('summary').click()
  await timeline.getByText('The first MTR services open', { exact: true }).waitFor()
  assert.match(await timeline.getByRole('link', { name: 'Source', exact: true }).first().getAttribute('href'), /^https:\/\//)
  await exact(timeline, 'Show on map').first().click()
  const quarter = await runAdvance(3)
  assert.equal(quarter.minute, addCalendarMonths(advanced, 3))
  assert.equal(quarter.operatingBook.lastAdvance.totals.expenses, quarter.lifetime.expenses - advanced.lifetime.expenses)
  await page.close()

  game = makeLine(newGame('sandbox', 'hong-kong'), [[303.5, 907.4], central], 'Western route')
  const main = game.lines[0]
  const [from, to] = main.stops
  for (let i = 2; i <= 10; i++) {
    game = makeLine(game, [], 'Service ' + i, { stops: [from, to], reuse: { [sectionKey(from, to)]: main.track[0].rails } })
  }
  const shared = await pageFrom(game)
  const station = shared.locator(`[data-testid="map-station"][data-id="${from}"]`)
  assert.equal(await station.count(), 1)
  assert.equal(await station.locator('.station-glyph').count(), 1)
  await station.focus()
  await shared.keyboard.press('Enter')
  assert.equal(await shared.getByTestId('station-line-list').getByRole('button').count(), 10)
  await shared.close()
}

try {
  const suite = process.env.METROLAB_WORKSPACE_SUITE
  if (!suite || suite === 'planning') {
    await planning()
    console.log('18 stops, error focus, two local gaps, control and station movement, capital and reload passed.')
  }
  if (!suite || suite === 'through') {
    await splitAndConnect()
    console.log('Demolition, split identity, isolated physical connection, explicit through service, undo/redo and saves passed.')
  }
  if (!suite || suite === 'history') {
    await historicalOperations()
    console.log('1979 opening, automatic dispatch, two-line transfers, manual settings, month/quarter/year reports, reload and ten-line interchange passed.')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
