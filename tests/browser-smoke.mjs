import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { applyAction } from '../src/engine/actions.ts'
import { exampleGame } from '../src/engine/example.ts'
import { quoteBranch, quoteLine } from '../src/engine/planning.ts'
import { newGame, SAVE_VERSION } from '../src/engine/simulation.ts'
import { pointOnTrack, trackLength } from '../src/engine/track.ts'

const executablePath = [process.env.METROLAB_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((path) => path && existsSync(path))
assert.ok(executablePath, 'Set METROLAB_CHROME to a Chromium executable.')

const url = process.env.METROLAB_URL ?? 'http://localhost:4173/MetroLab/'
const screenshots = process.env.METROLAB_SCREENSHOTS
if (screenshots) mkdirSync(screenshots, { recursive: true })

const browser = await chromium.launch({ executablePath })
const errors = []
const workers = []
const map = (page) => page.getByTestId('city-map')
const stations = (page) => page.getByTestId('map-station')
const exact = (page, name) => page.getByRole('button', { name, exact: true })
const dock = (page) => page.getByTestId('draw-controls')
const trackControls = (page) => exact(dock(page), 'Track control points')
const hoverName = (page) => page.getByTestId('draft-station-preview-name')
const central = [635.2, 911.6]
const tsimShaTsui = [798.4, 722.9]
const kennedyTown = [303.5, 907.4]
const hku = [400.5, 887.8]
const shekTongTsui = [407.3, 870.4]
const peakGarden = [490.6, 1001]
const westShore = [325, 898], harbourBend = [415, 754], offshoreEnd = [575, 789], kowloonShore = [799, 720]
const harbourWarning = 'Place both ends of the alignment on land.'
const start = [944, 407], finish = [1004, 234]

async function screen(page, point) {
  return map(page).evaluate((svg, point) => {
    const result = new DOMPoint(...point).matrixTransform(svg.getScreenCTM())
    return { x: result.x, y: result.y }
  }, point)
}

async function clickMap(page, point, shift = false, chooseNewLine = true) {
  const xy = await screen(page, point)
  if (shift) await page.keyboard.down('Shift')
  try { await page.mouse.click(xy.x, xy.y) } finally { if (shift) await page.keyboard.up('Shift') }
  const connection = page.getByTestId('construction-connection')
  if (chooseNewLine && await connection.isVisible()) {
    await connection.getByRole('button', { name: /New line|新建線路/ }).click()
  }
}

async function review(page) {
  const finish = page.getByTestId('finish-drawing')
  const confirm = page.getByTestId('confirm-construction')
  if (!await confirm.isVisible()) {
    await finish.click()
    await confirm.waitFor()
  }
  return confirm
}

async function build(page) {
  await (await review(page)).click()
}

async function discard(page) {
  await review(page)
  await dock(page).getByRole('button', { name: 'Discard draft', exact: true }).click()
  await exact(page.getByRole('dialog'), 'Discard draft').click()
}

async function moveMap(page, point) {
  const xy = await screen(page, point)
  await page.mouse.move(xy.x, xy.y)
}

async function dragMap(page, from, to) {
  const a = await screen(page, from), b = await screen(page, to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  try { await page.mouse.move(b.x, b.y, { steps: 7 }) } finally { await page.mouse.up() }
}

async function ready(page) {
  await page.locator('[data-testid="hk-map-canvas"][data-assets="ready"]').waitFor({ timeout: 15000 })
}

async function screenshot(page, name) {
  if (!screenshots) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' })
}

async function open(page) {
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('requestfailed', (request) => { if (!request.failure()?.errorText.includes('ERR_ABORTED')) errors.push(request.url() + ': ' + request.failure()?.errorText) })
  page.on('worker', (worker) => workers.push(worker.url()))
  const response = await page.goto(url)
  assert.equal(response?.status(), 200)
}

async function save(page, zh = false) {
  await exact(page, zh ? '設定' : 'Settings').click()
  await page.getByRole('dialog').getByRole('button', { name: zh ? /儲存|保存/ : /Save game/ }).click()
  return page.evaluate(() => JSON.parse(localStorage.getItem('metrolab.save')).game)
}

async function verifyStationNetwork() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(10000)
  const island = [[642.7, 913.5], [705.5, 942.3], [785.4, 958.6], [893.6, 931.6], [981.8, 906.7]]
  const names = ['Central', 'Admiralty', 'Wan Chai', 'Causeway Bay', 'Tin Hau']
  const station = (name) => exact(map(page), name)
  const glyphWidth = (marker) => marker.locator('.station-glyph').evaluate((glyph) => glyph.getBoundingClientRect().width)
  const detail = page.getByTestId('station-detail')
  const toolTip = page.getByTestId('station-services')
  const labels = page.getByTestId('map-station-label')
  await open(page)
  await exact(page, '繁中').click()
  await page.getByRole('button', { name: /沙盒模式/ }).click()
  await ready(page)
  await exact(page, '繪製路線').click()
  assert.equal(await exact(dock(page), '加入車站').getAttribute('aria-pressed'), 'true')
  await moveMap(page, island[0])
  await hoverName(page).filter({ hasText: /^中環$/ }).waitFor()
  await page.getByTestId('draft-station-preview-marker').waitFor()
  for (const point of island) await clickMap(page, point)
  assert.equal(await page.getByTestId('draft-stop-count').innerText(), '5 座車站')
  const namesZh = ['中環', '金鐘', '灣仔', '銅鑼灣', '天后']
  assert.deepEqual(await page.getByTestId('draft-station-name').allTextContents(), namesZh)
  assert.ok(await map(page).evaluate((svg) => {
    const names = Array.from(svg.querySelectorAll('[data-testid="draft-station-name"]'), (label) => label.getBoundingClientRect())
    const radii = Array.from(svg.querySelectorAll('.curve-label'), (label) => label.getBoundingClientRect())
    return names.every((name) => radii.every((radius) =>
      name.right <= radius.left || name.left >= radius.right || name.bottom <= radius.top || name.top >= radius.bottom))
  }))
  await screenshot(page, 'hong-kong-drawing-stations-zh')
  await page.getByLabel('線路名稱', { exact: true }).fill('Island Five')
  await build(page)
  assert.deepEqual(await stations(page).evaluateAll((markers) => markers.map((marker) => marker.getAttribute('aria-label'))), namesZh)
  await exact(page, 'English').click()
  await exact(page, 'Network').click()
  assert.equal(await stations(page).count(), 5)
  assert.deepEqual(await labels.allTextContents(), names)
  assert.deepEqual(await stations(page).evaluateAll((elements) => elements.map((element) => element.dataset.stationKind)),
    ['terminal', 'ordinary', 'ordinary', 'ordinary', 'terminal'])
  const hubId = await station('Wan Chai').getAttribute('data-id')
  const originalWidth = await glyphWidth(station('Wan Chai'))
  await exact(page, 'Zoom out').click()
  await exact(page, 'Zoom out').click()
  assert.equal(await stations(page).count(), 5)
  assert.ok(Math.abs(await glyphWidth(station('Wan Chai')) - originalWidth) < 0.5)
  assert.ok(await labels.count() <= 5)
  await exact(page, 'Reset map view').click()

  await exact(page, 'Draw line').click()
  const nearHub = [804, 965]
  await moveMap(page, nearHub)
  await page.getByTestId('station-snap-tip').waitFor()
  assert.equal(await page.getByTestId('station-snap-tip').innerText(), 'Click to connect to this station and create an interchange.')
  assert.equal(await station('Wan Chai').getAttribute('data-snap'), 'true')
  await toolTip.getByText('Island Five', { exact: true }).waitFor()
  await clickMap(page, nearHub)
  await clickMap(page, [814.6, 914])
  await page.getByLabel('Line name', { exact: true }).fill('Exhibition Link')
  await build(page)
  assert.equal(await stations(page).count(), 6)
  assert.equal(await station('Wan Chai').getAttribute('data-id'), hubId)
  assert.equal(await station('Wan Chai').getAttribute('data-station-kind'), 'interchange')
  assert.ok(await glyphWidth(station('Wan Chai')) > originalWidth + 5)

  await clickMap(page, island[2])
  await detail.getByRole('heading', { name: 'Wan Chai' }).waitFor()
  await detail.getByTestId('station-line-list').getByRole('button', { name: /Island Five/ }).waitFor()
  await detail.getByTestId('station-line-list').getByRole('button', { name: /Exhibition Link/ }).waitFor()
  await detail.getByTestId('station-neighbors').getByRole('button', { name: /Admiralty/ }).waitFor()
  await detail.getByTestId('station-neighbors').getByRole('button', { name: /Causeway Bay/ }).waitFor()
  await detail.getByTestId('station-neighbors').getByRole('button', { name: /Exhibition Centre/ }).waitFor()
  await detail.getByText('Boardings today', { exact: true }).waitFor()
  await detail.getByText('Service scheduled', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-testid="committed-track"][data-highlighted="true"]').count(), 2)
  await exact(page, 'Network').click()
  await station('Wan Chai').focus()
  await toolTip.getByText('Exhibition Link', { exact: true }).waitFor()
  await page.keyboard.press('Enter')
  await detail.getByRole('heading', { name: 'Wan Chai' }).waitFor()
  const view = page.locator('.view-switch')
  for (const mode of ['true', 'false']) {
    if (await view.getAttribute('aria-pressed') !== mode) await view.click()
    await ready(page)
    assert.equal(await view.getAttribute('aria-pressed'), mode)
    assert.equal(await stations(page).count(), 6)
    assert.equal(await station('Wan Chai').getAttribute('data-id'), hubId)
  }
  const overview = await save(page)
  assert.ok(overview.lines.every((line) => line.stops.includes(hubId)))
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  assert.equal(await station('Wan Chai').getAttribute('data-id'), hubId)
  assert.equal(await station('Wan Chai').getAttribute('data-interchange'), 'true')
  assert.deepEqual((await save(page)).stations, overview.stations)
  for (let i = 0; i < 2; i++) {
    const camera = await map(page).getAttribute('viewBox')
    await moveMap(page, [799, 943])
    await page.mouse.wheel(0, -85)
    await page.waitForFunction((before) => document.querySelector('[data-testid="city-map"]').getAttribute('viewBox') !== before, camera)
  }
  await clickMap(page, island[2])
  await labels.filter({ hasText: /^Wan Chai$/ }).waitFor()
  await screenshot(page, 'hong-kong-station-network')

  await detail.getByTestId('station-line-list').getByRole('button', { name: /Exhibition Link/ }).click()
  await exact(page, 'Remove line').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  assert.equal(await station('Wan Chai').getAttribute('data-id'), hubId)
  assert.equal(await station('Wan Chai').getAttribute('data-station-kind'), 'ordinary')
  await exact(page, 'Undo').click()
  assert.equal(await station('Wan Chai').getAttribute('data-interchange'), 'true')
  await exact(page, 'Redo').click()
  assert.equal(await station('Wan Chai').getAttribute('data-interchange'), 'false')
  await exact(page, 'Undo').click()
  await exact(page, '繁中').click()
  await clickMap(page, island[2])
  await detail.getByRole('heading', { name: '灣仔' }).waitFor()
  await detail.getByRole('heading', { name: '相鄰車站' }).waitFor()
  await page.close()

  const night = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  night.setDefaultTimeout(10000)
  await night.addInitScript((game) => localStorage.setItem('metrolab.save', JSON.stringify({
    savedAt: new Date().toISOString(), game: { ...game, minute: 18 * 60 + 59.75 },
  })), overview)
  await open(night)
  await night.getByRole('button', { name: /Continue game/ }).click()
  assert.equal(await night.getByTestId('station-layer').getAttribute('data-night'), 'false')
  await exact(night, 'Run simulation').click()
  await night.locator('[data-testid="station-layer"][data-night="true"]').waitFor()
  await exact(night, 'Pause').click()
  assert.equal(await stations(night).count(), 6)
  assert.equal(await night.locator('.station-night-glow').count(), 6)
  assert.equal(await exact(map(night), 'Wan Chai').getAttribute('data-id'), hubId)
  await night.close()
}

async function verifyStationCulling() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(10000)
  const game = newGame('sandbox', 'hong-kong')
  game.stations = Array.from({ length: 1000 }, (_, index) => ({
    id: 'station-' + (index + 1), number: index + 1, name: '', names: { en: 'Stop ' + (index + 1), zh: '車站 ' + (index + 1) },
    position: { x: 305 + index % 40 * 26, y: 325 + Math.floor(index / 40) * 26 },
    district: '', level: 1, interchange: false, builtCost: 0, method: 'underground',
  }))
  game.nextId = game.stations.length + 1
  await page.addInitScript((slot) => localStorage.setItem('metrolab.save', JSON.stringify(slot)),
    { savedAt: new Date().toISOString(), game })
  await open(page)
  await page.getByRole('button', { name: /Continue game/ }).click()
  await ready(page)
  const overviewCount = await stations(page).count()
  assert.equal(overviewCount, 1000)
  assert.ok(await page.getByTestId('map-station-label').count() < overviewCount / 2)
  assert.equal(await page.locator('.network-panel .compact-row').count(), 48)
  await exact(page, 'Show more stations').click()
  assert.equal(await page.locator('.network-panel .compact-row').count(), 96)
  for (let i = 0; i < 5; i++) await exact(page, 'Zoom in').click()
  const zoomCount = await stations(page).count()
  assert.ok(zoomCount > 0 && zoomCount < overviewCount / 2)
  await exact(page, 'Reset map view').click()
  assert.equal(await stations(page).count(), overviewCount)
  await page.close()
}

async function verifyTopology() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(12000)
  await open(page)
  await page.getByRole('button', { name: /Sandbox mode/ }).click()
  await ready(page)
  const loop = [[570, 890], [790, 891], [905, 960], [719, 993]]
  await exact(page, 'Draw line').click()
  for (const point of loop) await clickMap(page, point)
  await moveMap(page, loop[0])
  await map(page).getByTestId('loop-snap').waitFor()
  await dock(page).getByText('Close the line to form a loop.').waitFor()
  await clickMap(page, loop[0])
  assert.equal(await map(page).getByTestId('draft-station-name').count(), 4)
  await build(page)
  let saved = await save(page)
  const ring = saved.lines[0]
  assert.equal(ring.circular, true)
  assert.equal(ring.stops.length, 4)
  assert.equal(ring.track.at(-1).to, ring.stops[0])
  assert.deepEqual(new Set(saved.trains.filter((train) => train.active).map((train) => train.loopDirection)), new Set([1, -1]))
  await exact(page, '4× speed').click()
  const fleet = map(page).getByTestId('map-train')
  await fleet.nth(1).waitFor()
  const positions = await map(page).getByTestId('map-train').evaluateAll((trains) =>
    Object.fromEntries(trains.map((train) => [train.dataset.train, train.getAttribute('transform')])))
  await page.waitForFunction((previous) => [...document.querySelectorAll('[data-testid="map-train"]')].filter((train) =>
    previous[train.dataset.train] && train.getAttribute('transform') !== previous[train.dataset.train]).length >= 2, positions)
  await exact(page, 'Pause').click()
  await page.getByTestId('train-route').getByRole('option', { name: 'Clockwise', exact: true }).waitFor({ state: 'attached' })
  await page.getByTestId('train-route').getByRole('option', { name: 'Counterclockwise', exact: true }).waitFor({ state: 'attached' })
  await exact(page, 'Draw line').click()
  await dock(page).getByTestId('construction-type').selectOption('branch')
  await dock(page).getByTestId('branch-owner').selectOption(ring.id)
  await dock(page).getByText('Loop lines do not support branches. Choose New line.').waitFor()
  assert.ok(await (await review(page)).isDisabled())
  await discard(page)

  const corridor = [[642.7, 913.5], [785.4, 958.6], [981.8, 906.7]]
  await exact(page, 'Draw line').click()
  for (const point of corridor) await clickMap(page, point)
  await build(page)
  saved = await save(page)
  const main = saved.lines[1], through = main.track[1]
  const location = { from: through.from, to: through.to, offset: trackLength(through.pieces) * .45 }
  const turnout = pointOnTrack(through.pieces, location.offset)
  const turnoutPoint = [turnout.x, turnout.y]
  await exact(page, 'Draw line').click()
  await clickMap(page, turnoutPoint, false, false)
  const connection = page.getByTestId('construction-connection')
  await connection.waitFor()
  await connection.getByRole('button', { name: 'Branch line', exact: true }).click()
  const preview = page.getByTestId('turnout-preview')
  await moveMap(page, [905, 909])
  await dock(page).getByText('Speed restriction required on this branch.').waitFor()
  const before = await map(page).getByTestId('planned-track').first().getAttribute('d')
  assert.equal(await preview.getAttribute('data-direction'), '1')
  const quote = quoteBranch(saved, main, { ...main, stops: ['new'], proposed: { new: { x: 905, y: 909 } } }, location)
  assert.ok(Math.abs(Number(await preview.getAttribute('data-radius')) - quote.radius) < .5)
  if (screenshots) {
    await exact(page, 'Zoom in').click()
    await exact(page, 'Zoom in').click()
    await moveMap(page, [905, 909])
    await dock(page).getByText('Speed restriction required on this branch.').waitFor()
    await screenshot(page, 'hong-kong-turnout-preview')
  }
  await moveMap(page, [830, 937])
  await preview.and(page.locator('[data-direction="-1"]')).waitFor()
  assert.notEqual(await map(page).getByTestId('planned-track').first().getAttribute('d'), before)
  await moveMap(page, [888, 976])
  await dock(page).getByText(/turnout is too sharp/).waitFor()
  assert.ok(await (await review(page)).isDisabled())
  await exact(dock(page), 'Continue drawing').click()
  await clickMap(page, [905, 909])
  await build(page)
  saved = await save(page)
  const branch = saved.lines[1].branches[0]
  assert.equal(saved.lines.length, 2)
  assert.equal(saved.lines[1].color, main.color)
  assert.equal(saved.lines[1].number, main.number)
  assert.equal(saved.stations.length, 8)
  const detail = page.getByTestId('branch-detail')
  await detail.waitFor()
  assert.ok(saved.trains.some((train) => train.lineId === main.id && train.routeId === branch.id))

  await exact(detail, 'Edit branch').click()
  await exact(page, 'Move turnout').click()
  const newPoint = pointOnTrack(through.pieces, location.offset - 9)
  await clickMap(page, [newPoint.x, newPoint.y])
  assert.ok(await (await review(page)).isEnabled())
  await build(page)
  const edited = await save(page)
  assert.notEqual(edited.lines[1].branches[0].junction, branch.junction)
  await exact(page, 'Undo').click()
  assert.equal((await save(page)).lines[1].branches[0].junction, branch.junction)
  await exact(page, 'Redo').click()
  assert.deepEqual((await save(page)).lines[1].branches[0], edited.lines[1].branches[0])
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  await ready(page)
  await page.getByTestId('committed-turnout').waitFor()
  await page.locator('.inspector .entity-row').filter({ hasText: 'M2' }).first().click()
  await exact(detail, 'Remove branch').click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  saved = await save(page)
  assert.equal(saved.lines[1].branches.length, 0)
  assert.equal(saved.stations.length, 8)
  await page.locator('.inspector').getByRole('button', { name: 'Back', exact: true }).click()
  await page.locator('.inspector .entity-row').filter({ hasText: 'M1' }).first().click()
  await page.locator('summary').filter({ hasText: 'Track section' }).click()
  await page.getByLabel('Track section', { exact: true }).selectOption(String(ring.track.length - 1))
  await exact(page, 'Remove track section').click()
  await exact(page.getByRole('dialog'), 'Confirm').click()
  assert.equal((await save(page)).lines[0].circular, false)
  await page.close()
  console.log('Loop snapping, two directions, turnout previews, branch ownership, route assignments, edit history, save reload and removal passed.')
}

async function verifyExistingGame() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => {
    const paintText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.dataset.testid === 'hk-map-canvas') this.canvas.dataset.paintedLabel = 'true'
      return paintText.apply(this, args)
    }
  })
  await open(page)
  await page.getByRole('heading', { name: 'Hong Kong' }).waitFor()
  await ready(page)
  assert.equal(await stations(page).count(), 0)
  assert.equal(await page.getByTestId('committed-track').count(), 0)
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  await screenshot(page, 'hong-kong-city')
  const canvas = page.getByTestId('hk-map-canvas')
  const highPixels = await canvas.evaluate((element) => element.width)
  await exact(page, 'Settings').click()
  const settings = page.getByRole('dialog')
  const quality = settings.getByLabel('Graphics quality')
  assert.deepEqual(await quality.locator('option').allTextContents(), ['Low', 'Medium', 'High', 'Ultra'])
  await quality.selectOption('low')
  assert.ok((await canvas.evaluate((element) => element.width)) < highPixels)
  await settings.getByLabel('Show performance monitor').check()
  await exact(settings, 'Close').click()
  const monitor = page.getByTestId('performance-panel')
  await monitor.getByText('Canvas draw calls', { exact: true }).waitFor()
  await monitor.locator('dd').first().filter({ hasText: /^[0-9]/ }).waitFor()
  await exact(page, 'Settings').click()
  await settings.getByLabel('Show performance monitor').uncheck()
  await quality.selectOption('high')
  await exact(settings, 'Close').click()
  await monitor.waitFor({ state: 'hidden' })

  const initialCamera = await map(page).getAttribute('viewBox')
  await exact(page, 'Zoom in').click()
  assert.notEqual(await map(page).getAttribute('viewBox'), initialCamera)
  const cameraPoint = await screen(page, [870, 900])
  const zoomedCamera = await map(page).getAttribute('viewBox')
  await page.mouse.move(cameraPoint.x, cameraPoint.y)
  await page.mouse.down()
  await page.mouse.move(cameraPoint.x + 76, cameraPoint.y + 23, { steps: 8 })
  await page.mouse.up()
  assert.notEqual(await map(page).getAttribute('viewBox'), zoomedCamera)
  await exact(page, 'Reset map view').click()
  assert.equal(await map(page).getAttribute('viewBox'), initialCamera)
  assert.equal(await page.getByTestId('hk-map-canvas').getAttribute('data-painted-label'), null)

  await page.getByRole('button', { name: /Career mode/ }).click()
  const startupBudget = await page.getByTestId('metric-budget').innerText()
  assert.match(startupBudget, /HKD.*38/)
  await exact(page, 'Draw line').click()
  await moveMap(page, hku)
  await hoverName(page).filter({ hasText: /^HKU$/ }).waitFor()
  await clickMap(page, hku)
  await moveMap(page, shekTongTsui)
  await hoverName(page).filter({ hasText: /^Shek Tong Tsui$/ }).waitFor()
  await clickMap(page, shekTongTsui)
  const localNames = page.getByTestId('draft-station-name')
  assert.deepEqual(await localNames.allTextContents(), ['HKU', 'Shek Tong Tsui'])
  await exact(page, '繁中').click()
  await localNames.filter({ hasText: /^香港大學$/ }).waitFor()
  assert.deepEqual(await localNames.allTextContents(), ['香港大學', '石塘咀'])
  assert.ok(await localNames.evaluateAll(([first, second]) => {
    const a = first.getBoundingClientRect(), b = second.getBoundingClientRect()
    return b.bottom <= a.top
  }))
  await screenshot(page, 'hong-kong-station-names')
  await exact(page, 'English').click()
  await discard(page)
  await exact(page, 'Draw line').click()
  await trackControls(page).click()
  for (const point of [westShore, harbourBend, offshoreEnd]) await clickMap(page, point)
  await dock(page).getByText(harbourWarning, { exact: false }).waitFor()
  await page.getByTestId('water-alignment-end').waitFor()
  assert.ok(await (await review(page)).isDisabled())
  assert.equal(await page.getByTestId('committed-track').count(), 0)
  assert.equal(await page.getByTestId('metric-budget').innerText(), startupBudget)
  await screenshot(page, 'hong-kong-water-end')
  await discard(page)
  await exact(page, 'Draw line').click()
  await moveMap(page, central)
  await hoverName(page).filter({ hasText: /^Central$/ }).waitFor()
  await moveMap(page, kennedyTown)
  await hoverName(page).filter({ hasText: /^Kennedy Town$/ }).waitFor()
  await moveMap(page, [735, 819])
  await hoverName(page).waitFor({ state: 'hidden' })
  await clickMap(page, [735, 819])
  await page.getByRole('status').filter({ hasText: 'Stations must be built on land.' }).waitFor()
  await moveMap(page, peakGarden)
  await hoverName(page).waitFor({ state: 'hidden' })
  await clickMap(page, peakGarden)
  const parkNotice = page.getByRole('status').filter({ hasText: 'Stations cannot be built inside parks' })
  await parkNotice.waitFor()
  assert.equal(await page.getByTestId('proposed-station').count(), 0)
  await parkNotice.getByRole('button', { name: 'Close' }).click()
  await trackControls(page).click()
  await clickMap(page, central)
  await clickMap(page, [(central[0] + tsimShaTsui[0]) / 2, (central[1] + tsimShaTsui[1]) / 2])
  assert.equal(await hoverName(page).count(), 0)
  assert.equal(await page.getByTestId('proposed-station').count(), 0)
  assert.equal(await stations(page).count(), 0)
  assert.equal(await page.getByTestId('metric-budget').innerText(), startupBudget)
  await dock(page).getByLabel('Construction method').selectOption('elevated')
  await clickMap(page, central, true)
  await clickMap(page, tsimShaTsui, true)
  assert.equal(await page.getByTestId('proposed-station').count(), 2)
  assert.deepEqual(await page.getByTestId('draft-station-name').allTextContents(), ['Central', 'Tsim Sha Tsui'])
  assert.ok(await (await review(page)).isDisabled())
  await exact(dock(page), 'Continue drawing').click()
  await exact(page, 'Reset map view').click()
  await dock(page).getByLabel('Construction method').selectOption('underground')
  await exact(dock(page), 'Add stations').click()
  await exact(page, '繁中').click()
  await page.getByTestId('draft-station-name').filter({ hasText: /^中環$/ }).waitFor()
  assert.deepEqual(await page.getByTestId('draft-station-name').allTextContents(), ['中環', '尖沙咀'])
  await moveMap(page, kennedyTown)
  await hoverName(page).filter({ hasText: /^堅尼地城$/ }).waitFor()
  await exact(page, 'English').click()
  const budget = page.getByTestId('construction-budget')
  assert.match(await budget.innerText(), /Marine tunnel supplement/)
  assert.match(await budget.innerText(), /Station works/)
  assert.match(await budget.innerText(), /Budget after confirmation/)
  await ready(page)
  await screenshot(page, 'hong-kong-construction')
  await build(page)
  assert.notEqual(await page.getByTestId('metric-budget').innerText(), startupBudget)
  assert.deepEqual(await stations(page).evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))), ['Central', 'Tsim Sha Tsui'])
  assert.equal(await page.getByTestId('committed-track').count(), 1)

  const lineDetail = page.getByTestId('line-detail')
  assert.ok(Number(await lineDetail.getAttribute('data-fleet')) > 0)
  assert.ok(Number(await lineDetail.getAttribute('data-interval')) > 0)
  await page.getByRole('button', { name: 'Analytics', exact: true }).click()
  await page.getByText('Fare management', { exact: false }).first().click()
  await page.getByLabel('Single fare · HKD').fill('3')
  await page.getByRole('button', { name: 'Preview fare impact' }).click()
  await page.getByTestId('fare-forecast').waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Confirm fare policy' }).click()
  await page.getByRole('button', { name: 'Network', exact: true }).click()
  await page.locator('.inspector .entity-row').filter({ hasText: 'M1' }).first().click()
  await exact(page, 'Suspend service').click()
  assert.equal(await page.getByTestId('map-train').count(), 0)
  await exact(page, 'Resume service').click()
  await exact(page, '4× speed').click()
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="metric-ridership"]')?.textContent?.replace(/\D/g, '')) > 0,
    undefined, { timeout: 22000 })
  await exact(page, 'Pause').click()
  assert.ok(workers.some((worker) => worker.includes('simulation.worker')))
  let stored = await save(page)
  assert.equal(stored.cityId, 'hong-kong')
  assert.equal(stored.version, SAVE_VERSION)
  assert.equal(stored.fareBook.changes.at(-1).policy.flat.cents, 300)
  assert.equal(stored.today.fares, 3 * stored.today.arrived)
  assert.equal(stored.today.subsidy, 0)

  await exact(page, 'Build station').click()
  await moveMap(page, [1020.2, 1193.1])
  await page.locator('.map-build-tip.invalid').getByText('Stations must be built on land.').waitFor()
  await clickMap(page, [1020.2, 1193.1])
  await page.getByRole('status').filter({ hasText: 'Stations must be built on land.' }).waitFor()
  await clickMap(page, kennedyTown)
  await page.getByRole('heading', { name: 'Confirm construction' }).waitFor()
  assert.equal(await stations(page).count(), 2)
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click()
  await page.getByRole('heading', { name: 'Kennedy Town', exact: true }).waitFor()

  await exact(page, 'Draw line').click()
  await moveMap(page, kennedyTown)
  await page.mouse.down()
  try {
    await moveMap(page, [961.4, 376.5])
    await hoverName(page).filter({ hasText: /^Kowloon City$/ }).waitFor()
    await moveMap(page, [1003.9, 247.8])
    await hoverName(page).filter({ hasText: /^Wong Tai Sin$/ }).waitFor()
    assert.equal(await stations(page).filter({ hasText: 'Kennedy Town' }).locator('.station-name').textContent(), 'Kennedy Town')
  } finally { await page.mouse.up() }
  await map(page).focus()
  await page.keyboard.press('Enter')
  await discard(page)
  await hoverName(page).waitFor({ state: 'hidden' })

  await exact(page, 'Draw line').click()
  await trackControls(page).click()
  await clickMap(page, start)
  await clickMap(page, finish)
  assert.equal(await page.getByTestId('proposed-station').count(), 0)
  assert.equal(await page.getByTestId('draft-stop-count').innerText(), '0 stations')
  await build(page)
  assert.equal(await stations(page).count(), 3)
  await page.getByText('Add at least two stations to run trains on this alignment.').waitFor()
  const trackOnly = (await save(page)).lines[1]
  await exact(page, '繁中').click()
  await exact(page, '在軌道上加站').click()
  await exact(page, 'English').click()
  await clickMap(page, start.map((coordinate, i) => coordinate + (finish[i] - coordinate) * .28))
  await page.getByRole('status').filter({ hasText: 'Stations cannot be built inside parks' }).waitFor()
  assert.equal(await stations(page).count(), 3)
  for (const fraction of [.18, .81]) {
    await exact(page, 'Build station').click()
    await clickMap(page, start.map((coordinate, i) => coordinate + (finish[i] - coordinate) * fraction))
    await page.getByRole('heading', { name: 'Insert station', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Insert station', exact: true }).click()
  }
  assert.equal(await stations(page).count(), 5)
  stored = await save(page)
  assert.deepEqual(stored.lines.map((line) => line.stops.length), [2, 2])
  assert.equal(stored.lines[1].id, trackOnly.id)
  assert.equal(stored.lines[1].track.length, 1)
  assert.ok(stored.lines[1].openEnds.head && stored.lines[1].openEnds.tail)

  await exact(page, 'Inspect').click()
  await page.getByLabel('Map layer').selectOption('demand')
  await clickMap(page, [478, 1000])
  await page.getByTestId('hk-demand-directions').waitFor()
  await page.getByRole('heading', { name: 'Main destinations · estimated' }).waitFor()
  for (const layer of ['population', 'employment', 'activity', 'od', 'coverage', 'flow', 'trains']) {
    await page.getByLabel('Map layer').selectOption(layer)
    assert.equal(await page.getByLabel('Map layer').inputValue(), layer)
  }
  await exact(page, '繁中').click()
  await page.waitForFunction(() => document.documentElement.lang === 'zh-HK')
  assert.equal(await stations(page).first().getAttribute('aria-label'), '中環')
  assert.equal(await stations(page).nth(1).getAttribute('aria-label'), '尖沙咀')
  await exact(page, '營運分析').click()
  await page.getByRole('heading', { name: '營運總覽' }).waitFor()
  await screenshot(page, 'hong-kong-operations-zh')
  await exact(page, 'English').click()
  await save(page)
  await page.reload()
  await page.getByRole('button', { name: /Continue/ }).click()
  assert.equal(await stations(page).count(), 5)
  assert.equal(await page.getByTestId('committed-track').count(), 2)

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-HK' })
  await open(mobile)
  await mobile.getByRole('heading', { name: '香港', exact: true }).waitFor()
  await ready(mobile)
  assert.equal(await mobile.locator('html').getAttribute('lang'), 'zh-HK')
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await mobile.getByRole('button', { name: /經營模式/ }).click()
  await exact(mobile, '繪製路線').click()
  await dock(mobile).waitFor({ state: 'visible' })
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))

  const repair = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  repair.setDefaultTimeout(9000)
  const seed = newGame('sandbox', 'hong-kong')
  const alignment = (end) => ({ stops: [], name: 'Harbour survey', color: '#2864d4', circular: false,
    alignmentEnds: { head: [westShore, harbourBend, end].map(([x, y]) => ({ x, y })) } })
  const oldHarbourSave = applyAction(seed, { type: 'saveLine', design: alignment(kowloonShore) }).game
  assert.ok(oldHarbourSave)
  oldHarbourSave.version = 4
  oldHarbourSave.lines[0].openEnds.head = quoteLine(seed, alignment(offshoreEnd)).rows[0].section
  await repair.addInitScript((slot) => localStorage.setItem('metrolab.save', JSON.stringify(slot)),
    { savedAt: new Date().toISOString(), game: oldHarbourSave })
  await open(repair)
  await repair.getByRole('button', { name: /Continue game/ }).click()
  await ready(repair)
  await repair.getByTestId('water-alignment-end').waitFor()
  await clickMap(repair, offshoreEnd)
  await repair.getByText(harbourWarning, { exact: false }).waitFor()
  await exact(repair, 'Edit line').click()
  await clickMap(repair, offshoreEnd)
  await clickMap(repair, kowloonShore)
  await build(repair)
  await repair.getByTestId('water-alignment-end').waitFor({ state: 'hidden' })
  assert.equal(await repair.getByTestId('committed-track').count(), 1)
  assert.equal(await stations(repair).count(), 0)

  await exact(repair, 'Draw line').click()
  await trackControls(repair).click()
  await clickMap(repair, [346, 865])
  await clickMap(repair, [365, 865])
  await build(repair)
  await exact(repair, 'Build station').click()
  await moveMap(repair, [350, 852])
  await repair.locator('.map-build-tip.invalid').getByText('Stations must be built on land.').waitFor()
  await clickMap(repair, [350, 852])
  await repair.getByRole('status').filter({ hasText: 'Stations must be built on land.' }).waitFor()
  assert.equal(await stations(repair).count(), 0)
  await clickMap(repair, [355, 865])
  await repair.getByRole('heading', { name: 'Insert station', exact: true }).waitFor()
  await exact(repair, 'Insert station').click()
  assert.equal(await stations(repair).count(), 1)

  const sharing = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  sharing.setDefaultTimeout(9000)
  const centralMtr = [642.7, 913.5], admiraltyMtr = [705.5, 942.3], wanChaiMtr = [785.4, 958.6]
  const relocatedCentral = [622, 926], branchControl = [746, 955]
  await open(sharing)
  await sharing.getByRole('button', { name: /Sandbox mode/ }).click()
  await ready(sharing)
  await exact(sharing, 'Draw line').click()
  await clickMap(sharing, centralMtr, true)
  await clickMap(sharing, admiraltyMtr, true)
  await sharing.getByLabel('Line name', { exact: true }).fill('Island Spine')
  await build(sharing)
  await stations(sharing).filter({ hasText: 'Central' }).first().focus()
  const services = sharing.getByTestId('station-services')
  await services.getByText('中環', { exact: true }).waitFor()
  await services.getByText('Island Spine', { exact: true }).waitFor()

  await exact(sharing, 'Draw line').click()
  await clickMap(sharing, [640, 898], true)
  await sharing.getByRole('dialog').getByRole('heading', { name: 'Central already exists' }).waitFor()
  await exact(sharing, 'Use existing station').click()
  await clickMap(sharing, admiraltyMtr)
  await sharing.getByLabel('Line name', { exact: true }).fill('Harbour Connector')
  assert.equal(await sharing.getByTestId('track-reuse-select').count(), 1)
  await build(sharing)
  assert.equal(await sharing.getByTestId('shared-track').count(), 0)
  assert.equal(await sharing.locator('[data-testid="map-station"][data-interchange="true"]').count(), 2)
  const independent = await save(sharing)

  await exact(sharing, 'Edit line').click()
  const reuse = sharing.getByTestId('track-reuse-select')
  const reuseValue = await reuse.locator('option').nth(1).getAttribute('value')
  assert.ok(reuseValue)
  await reuse.selectOption(reuseValue)
  await sharing.getByTestId('construction-budget').getByText('Demolition cost').waitFor()
  await sharing.getByTestId('construction-budget').getByText('Reused track length').waitFor()
  await sharing.getByTestId('construction-budget').getByText('Added operating cost per hour (one train)').waitFor()
  await build(sharing)
  await sharing.getByTestId('shared-track').waitFor()
  assert.equal(await sharing.locator('[data-testid="map-station"][data-highlighted="true"]').count(), 2)
  assert.ok((await save(sharing)).funds < independent.funds)
  await clickMap(sharing, [675, 927])
  const sharedPanel = sharing.getByTestId('shared-track-panel')
  await sharedPanel.waitFor()
  await sharedPanel.getByText('Island Spine', { exact: true }).waitFor()
  await sharedPanel.getByRole('button', { name: /Harbour Connector/ }).click()

  await exact(sharing, 'Edit line').click()
  await clickMap(sharing, wanChaiMtr, true)
  await clickMap(sharing, branchControl)
  await build(sharing)
  const beforeEdit = await save(sharing)
  const centralId = beforeEdit.stations.find((station) => station.names.en === 'Central').id
  const centralMarker = sharing.locator(`[data-testid="map-station"][data-id="${centralId}"]`)
  const originalPosition = await centralMarker.getAttribute('transform')
  await exact(sharing, 'Edit line').click()
  await dragMap(sharing, centralMtr, relocatedCentral)
  const proposedPosition = await centralMarker.getAttribute('transform')
  assert.notEqual(proposedPosition, originalPosition)
  await exact(sharing, 'Undo').click()
  assert.equal(await centralMarker.getAttribute('transform'), originalPosition)
  await sharing.keyboard.press('Control+Shift+z')
  assert.equal(await centralMarker.getAttribute('transform'), proposedPosition)
  await exact(sharing, 'Undo').click()
  assert.ok(await exact(sharing, 'Redo').isEnabled())
  await sharing.getByLabel('Line name', { exact: true }).fill('Temporary Connector')
  assert.ok(await exact(sharing, 'Redo').isDisabled())
  await sharing.keyboard.press('Escape')
  assert.equal(await centralMarker.getAttribute('transform'), originalPosition)
  assert.deepEqual((await save(sharing)).lines, beforeEdit.lines)

  await exact(sharing, 'Draw line').click()
  await discard(sharing)
  await sharing.locator('.inspector').getByRole('button', { name: /Harbour Connector/ }).click()
  await exact(sharing, 'Edit line').click()
  await dragMap(sharing, centralMtr, relocatedCentral)
  await dragMap(sharing, branchControl, [747, 970])
  await exact(sharing, 'Rename Central').click()
  await sharing.getByLabel('English station name').fill('Central Commons')
  await sharing.getByLabel('Chinese station name').fill('中環匯')
  await sharing.locator('.inline-station-rename').getByRole('button', { name: 'Apply station name' }).click()
  await build(sharing)
  const edited = await save(sharing)
  const renamed = edited.stations.find((station) => station.id === centralId)
  assert.deepEqual(renamed.names, { en: 'Central Commons', zh: '中環匯' })
  assert.notDeepEqual(renamed.position, beforeEdit.stations.find((station) => station.id === centralId).position)
  assert.notDeepEqual(edited.lines[1].track[1].controls, beforeEdit.lines[1].track[1].controls)
  assert.equal(await sharing.getByTestId('shared-track').count(), 1)
  await exact(sharing, 'Undo').click()
  const undone = await save(sharing)
  assert.deepEqual(undone, { ...beforeEdit, nextId: Math.max(beforeEdit.nextId, edited.nextId) })
  await exact(sharing, 'Redo').click()
  assert.deepEqual(await save(sharing), edited)
  await exact(sharing, '繁中').click()
  await map(sharing).getByRole('button', { name: '中環匯', exact: true }).focus()
  await services.getByText('中環匯', { exact: true }).waitFor()
  await sharing.getByRole('button', { name: '重做', exact: true }).waitFor()
  await screenshot(sharing, 'hong-kong-shared-track-zh')

  const curves = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  curves.setDefaultTimeout(9000)
  let curveSave = newGame('sandbox', 'hong-kong')
  for (const [index, [x, y]] of [centralMtr, admiraltyMtr].entries()) {
    const built = applyAction(curveSave, { type: 'buildStation', point: { x, y } }).game
    assert.ok(built, `End ${index + 1} must be on playable land`)
    curveSave = built
  }
  for (const metres of [399, 400, 460]) {
    const built = applyAction(curveSave, { type: 'saveLine', design: { name: `Radius ${metres}`, color: '#287ab8', circular: false,
      stops: curveSave.stations.map((station) => station.id) } }).game
    assert.ok(built)
    curveSave = built
    const section = built.lines.at(-1).track[0]
    const rail = built.infrastructure[section.rails[0].id]
    const from = rail.pieces[0].from, to = rail.pieces.at(-1).to
    const radius = metres / 10, dx = to.x - from.x, dy = to.y - from.y
    const chord = Math.hypot(dx, dy), height = Math.sqrt(radius ** 2 - (chord / 2) ** 2)
    const center = { x: (from.x + to.x) / 2 - dy * height / chord, y: (from.y + to.y) / 2 + dx * height / chord }
    rail.pieces = section.pieces = [{ kind: 'arc', from, to, center, radius, sweep: 2 * Math.asin(chord / 2 / radius), method: 'underground' }]
  }
  await curves.addInitScript((slot) => localStorage.setItem('metrolab.save', JSON.stringify(slot)),
    { savedAt: new Date().toISOString(), game: curveSave })
  await open(curves)
  await curves.getByRole('button', { name: /Continue game/ }).click()
  for (const metres of [399, 400, 460]) {
    await curves.getByRole('button', { name: new RegExp(`Radius ${metres}`) }).click()
    await exact(curves, 'Edit line').click()
    const label = curves.getByTestId('curve-radius')
    await label.waitFor()
    assert.equal(Number(await label.getAttribute('data-radius')), metres)
    assert.equal(await label.getAttribute('data-restricted'), String(metres === 399))
    assert.ok(await (await review(curves)).isEnabled())
    assert.equal(await curves.getByTestId('curve-restrictions').count(), metres === 399 ? 1 : 0)
    await exact(curves, 'Zoom in').click()
    assert.equal(Number(await label.getAttribute('data-radius')), metres)
    await exact(curves, 'Reset map view').click()
    await discard(curves)
  }

  const legacy = await browser.newPage({ viewport: { width: 1400, height: 860 }, locale: 'en-US' })
  const legacyGame = { ...exampleGame(), version: 3 }
  await legacy.addInitScript((slot) => localStorage.setItem('metrolab.save', JSON.stringify(slot)), { savedAt: new Date().toISOString(), game: legacyGame })
  await open(legacy)
  await legacy.getByRole('button', { name: /Continue/ }).click()
  assert.equal(await stations(legacy).count(), legacyGame.stations.length)
  assert.equal(await legacy.getByTestId('committed-track').count(), legacyGame.lines.length)
  await legacy.getByTestId('raised-cityscape').waitFor()
  assert.equal(await legacy.locator('.base-map text').count(), 0)

  await verifyStationNetwork()
  await verifyStationCulling()
  console.log('Plain-click station drawing in both languages, track-only construction and station insertion passed. Station entities, interchange snapping, culling, map modes, shared services, curve thresholds, edit history, operations, mobile layout and saves passed.')
}

try {
  if (!process.argv.includes('--topology')) await verifyExistingGame()
  await verifyTopology()
  assert.deepEqual(errors, [])
} catch (error) {
  const failedPage = browser.contexts().at(-1)?.pages().at(0)
  if (failedPage && screenshots) await screenshot(failedPage, 'smoke-failure').catch(() => {})
  throw error
} finally {
  await browser.close()
}
