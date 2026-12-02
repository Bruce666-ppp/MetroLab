import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { borderTotals } from '../src/engine/borderAccounts.ts'
import { addCalendarMonths } from '../src/engine/calendar.ts'
import { defaultFarePolicy } from '../src/engine/fares.ts'
import { newGame } from '../src/engine/simulation.ts'

const executablePath = [process.env.METROLAB_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path))
assert.ok(executablePath, 'Set METROLAB_CHROME to a Chromium executable.')
const browser = await chromium.launch({ executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
const map = page.getByTestId('city-map')
page.setDefaultTimeout(14000)
const exact = (scope, name) => scope.getByRole('button', { name, exact: true })
const errors = []
page.on('pageerror', (error) => { errors.push(error.message); console.error(error) })
const screenshot = async (name) => {
  if (!process.env.METROLAB_SCREENSHOTS) return
  mkdirSync(process.env.METROLAB_SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: join(process.env.METROLAB_SCREENSHOTS, name + '.png'), animations: 'disabled' })
}
const savedGame = async () => {
  await exact(page, 'Settings').click()
  await page.getByRole('dialog').getByRole('button', { name: /Save game/ }).click()
  return page.evaluate(() => JSON.parse(localStorage.getItem('metrolab.save')).game)
}
const position = (point) => map.evaluate((svg, location) => {
  const screen = new DOMPoint(...location).matrixTransform(svg.getScreenCTM())
  return { x: screen.x, y: screen.y }
}, point)
const clickMap = async (point) => {
  const screen = await position(point)
  await page.mouse.click(screen.x, screen.y)
}

const start = { ...newGame('sandbox', 'hong-kong'), calendarStart: '2019-07-02' }
const policy = defaultFarePolicy(start)
policy.mode = 'distance'
start.fareBook.changes[0].policy = policy
try {
  await page.addInitScript((game) => {
    if (!localStorage.getItem('metrolab.save')) localStorage.setItem('metrolab.save', JSON.stringify({ game, savedAt: new Date().toISOString() }))
  }, start)
  assert.equal((await page.goto(process.env.METROLAB_URL ?? 'http://localhost:4173/MetroLab/'))?.status(), 200)
  await page.getByRole('button', { name: /Continue game/ }).click()
  await page.locator('[data-testid="hk-map-canvas"][data-assets="ready"]').waitFor({ timeout: 25000 })
  await page.getByTestId('map-gateway').filter({ hasText: 'Lo Wu direction' }).click()
  const gate = page.getByTestId('gateway-panel')
  await gate.getByRole('heading', { name: 'Lo Wu direction' }).waitFor()
  assert.match(await gate.innerText(), /Expected arrivals today\s+[1-9]/)
  await exact(gate, 'Locate local feeder').click()
  await page.getByLabel('Map layer').selectOption('borderGateways')
  await screenshot('hong-kong-border-gateway')

  await exact(page, 'Reset map view').click()
  await exact(page, 'Draw line').click()
  for (const point of [[858.4, 344.7], [798.4, 722.9], [642.7, 913.5]]) await clickMap(point)
  assert.equal(await page.getByTestId('proposed-station').count(), 3)
  await page.getByTestId('finish-drawing').click()
  await exact(page, 'Construction forecast').click()
  let dialog = page.getByRole('dialog', { name: 'Construction forecast' })
  await dialog.getByText('Net operations over 31 days', { exact: true }).waitFor({ timeout: 90000 })
  assert.match(await dialog.innerText(), /Total investment\s+HKD/)
  assert.match(await dialog.innerText(), /Initial operating plan/)
  assert.match(await dialog.innerText(), /Daily cross-border rail journeys\s+[1-9]/)
  await dialog.getByText('Engineering cost breakdown', { exact: true }).click()
  assert.match(await dialog.innerText(), /Subsea tunnel premium\s+HKD\s+[1-9]/)
  await screenshot('hong-kong-construction-forecast')
  await exact(dialog, 'Confirm construction').click()
  await page.getByTestId('line-detail').waitFor()
  const built = await savedGame()
  const project = built.projects[0]
  assert.ok(built.trains.some((train) => train.vehicle && train.active))
  assert.ok(project.forecast.report.lines[project.lineId].crossBorderTrips > 0)
  assert.equal(built.funds, start.funds - project.capital.total)

  await exact(page, '8× speed').click()
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="metric-ridership"]')?.textContent?.replace(/\D/g, '')) >= 40,
    undefined, { timeout: 40000 })
  await exact(page, 'Pause').click()
  let beforeFare = await savedGame()
  assert.ok(beforeFare.today.arrived > 0)
  await exact(page, 'Analytics').click()
  await page.locator('summary').filter({ hasText: 'Fare management' }).click()
  await page.getByLabel('Fare mode', { exact: true }).selectOption('flat')
  await page.getByLabel('Single fare · HKD').fill('3')
  await exact(page, 'Preview fare impact').click()
  dialog = page.getByRole('dialog', { name: 'Fare impact forecast' })
  await page.getByTestId('fare-forecast').waitFor({ timeout: 90000 })
  assert.match(await dialog.innerText(), /Distance fare/)
  assert.match(await dialog.innerText(), /Flat fare/)
  assert.match(await dialog.innerText(), /Daily cross-border rail journeys/)
  assert.match(await dialog.innerText(), /Passenger satisfaction/)
  await screenshot('hong-kong-fare-forecast')
  await exact(dialog, 'Close').click()
  assert.equal((await savedGame()).fareBook.changes.length, beforeFare.fareBook.changes.length)
  await exact(page, 'Preview fare impact').click()
  await exact(dialog, 'Confirm fare policy').waitFor({ timeout: 90000 })
  await exact(dialog, 'Confirm fare policy').click()
  beforeFare = await savedGame()
  assert.equal(beforeFare.fareBook.changes.at(-1).policy.flat.cents, 300)
  assert.equal(beforeFare.fareBook.changes.at(-1).policy.mode, 'flat')
  await page.getByTestId('calendar-advance').selectOption('1')
  const monthly = page.getByRole('dialog', { name: 'Operations report' })
  await monthly.getByTestId('operating-report').waitFor({ timeout: 240000 })
  assert.match(await monthly.innerText(), /Cross-border metro journeys\s+[1-9]/)
  await exact(monthly, 'Close').click()
  const after = await savedGame()
  assert.equal(after.minute, addCalendarMonths(beforeFare, 1))
  const border = borderTotals(after.operatingBook.lastAdvance.border)
  const pattern = after.projects[0]
  assert.deepEqual(pattern.forecast, project.forecast)
  assert.ok(border.rail > 100 && border.fares > 0)
  assert.ok(pattern.actual.trips > 0 && pattern.actual.expenses > 0)
  assert.equal(pattern.actual.through, pattern.ends)
  assert.ok(Math.abs(after.lifetime.fares - beforeFare.lifetime.fares - after.operatingBook.lastAdvance.totals.fares) < .01)

  await exact(page, 'Network').click()
  await page.locator('.inspector .entity-row').filter({ hasText: 'M1' }).first().click()
  await page.locator('.project-history .entity-row').first().click()
  await page.getByTestId('project-actual').waitFor()
  await screenshot('hong-kong-project-actual')
  await exact(page.getByRole('dialog'), 'Close').click()
  await page.getByLabel('Map layer').selectOption('borderOD')
  await page.getByLabel('Cross-border flow period').selectOption('weekday')
  await page.getByTestId('gateway-flow').first().waitFor()
  await screenshot('hong-kong-border-flows')
  const formerCamera = await map.getAttribute('viewBox')
  const first = await position([815, 720])
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  await page.mouse.move(first.x + 100, first.y + 40, { steps: 16 })
  await page.mouse.up()
  await page.waitForFunction((before) => document.querySelector('[data-testid="city-map"]').getAttribute('viewBox') !== before, formerCamera)
  await exact(page, 'Zoom in').click()
  await exact(page, 'Zoom out').click()
  await page.getByRole('button', { name: /Show (?:plan view|2\.5D city)/ }).click()
  await page.reload()
  await page.getByRole('button', { name: /Continue game/ }).click()
  await exact(page, 'Analytics').click()
  await page.locator('summary').filter({ hasText: 'Cross-border traffic' }).click()
  await page.getByTestId('border-analytics').getByText('Cross-border metro journeys', { exact: true }).waitFor()
  const loaded = await savedGame()
  assert.deepEqual(loaded.projects, after.projects)
  assert.deepEqual(loaded.operatingBook.lastAdvance.border, after.operatingBook.lastAdvance.border)
  assert.equal(loaded.funds, after.funds)
  await exact(page, '繁中').click()
  await page.getByTestId('border-analytics').getByText('跨境地鐵旅程', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ openingFleet: built.trains.length, investment: project.capital.total, firstMonth: pattern.actual,
    advancedCrossBorderRail: border.rail, advancedCrossBorderFareRevenue: border.fares, sampledDays: after.operatingBook.lastAdvance.estimatedDays }))
} catch (error) {
  console.error({ date: await page.getByTestId('game-date').allTextContents(), dialogs: await page.getByRole('dialog').allTextContents(),
    notices: await page.getByRole('status').allTextContents() })
  await screenshot('hong-kong-border-failure').catch(() => {})
  throw error
} finally {
  await browser.close()
}
