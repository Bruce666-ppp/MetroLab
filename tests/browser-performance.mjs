import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { applyAction } from '../src/engine/actions.ts'
import { getCity } from '../src/engine/city.ts'
import { stationSiteError } from '../src/engine/network.ts'
import { newGame } from '../src/engine/simulation.ts'
import { trackLength } from '../src/engine/track.ts'

const executablePath = [process.env.METROLAB_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path))
assert.ok(executablePath, 'Set METROLAB_CHROME to a Chromium executable.')
const url = process.env.METROLAB_URL ?? 'http://127.0.0.1:4173/MetroLab/'
const runFor = Number(process.env.METROLAB_PERF_RUN_SECONDS ?? 70) * 1000
const speed = Number(process.env.METROLAB_PERF_SPEED ?? 1)
const requestedCounts = (process.env.METROLAB_PERF_COUNTS ?? '100,300,500').split(',').map(Number)
const buildTopology = process.env.METROLAB_PERF_TOPOLOGY === '1'
const viewport = { width: 1440, height: 900 }
const map = (page) => page.getByTestId('city-map')
const exact = (page, name) => page.getByRole('button', { name, exact: true })
const island = [[642.7, 913.5], [705.5, 942.3], [785.4, 958.6], [893.6, 931.6], [981.8, 906.7]]
const point = ([x, y]) => ({ x, y })

function fixture(count) {
  let game = newGame('sandbox', 'hong-kong')
  const make = (action) => {
    const result = applyAction(game, action)
    assert.ok(result.game, action.type + ': ' + result.error)
    game = result.game
  }
  const tst = [798.4, 722.9], kowloon = [961.4, 376.5], wong = [1003.9, 247.8], exhibition = [814.6, 914]
  const routes = [
    ['Island service', island, '#2864d4'],
    ['Harbour service', [island[0], tst, kowloon, wong], '#07865e'],
    ['Western service', [[303.5, 907.4], [400.5, 887.8], island[0]], '#ce4450'],
    ['Exhibition service', [island[2], exhibition, tst], '#00879d'],
    ['Kowloon service', [tst, wong], '#a552b7'],
    ['Eastern service', [island[1], island[3], island[4]], '#a16e14'],
  ]
  for (const [name, path, color] of routes) {
    const proposed = {}
    const stops = path.map((coords, index) => {
      const position = point(coords)
      const built = game.stations.find((station) => station.position.x === position.x && station.position.y === position.y)
      if (built) return built.id
      const id = 'draft-' + index
      proposed[id] = position
      return id
    })
    make({ type: 'saveLine', design: { name, color, stops, circular: false, proposed,
      ...(process.env.METROLAB_PERF_AUTO === '1' ? {} : { initialOperations: 'manual' }) } })
    if (process.env.METROLAB_PERF_AUTO !== '1') {
      const id = game.lines.at(-1).id
      for (let train = 0; train < 2; train++) make({ type: 'buyTrain', id })
    }
  }
  if (buildTopology) {
    const main = game.lines[0], section = main.track[2]
    make({ type: 'saveBranch', id: main.id, location: { from: section.from, to: section.to, offset: trackLength(section.pieces) * .45 },
      design: { name: main.name, color: main.color, stops: ['branch-stop'], proposed: { 'branch-stop': { x: 905, y: 909 } }, circular: false } })
    if (process.env.METROLAB_PERF_AUTO !== '1') make({ type: 'buyTrain', id: main.id })
    make({ type: 'saveLine', design: { name: 'City loop', color: '#4053a6', stops: ['a', 'b', 'c', 'd'], circular: true,
      ...(process.env.METROLAB_PERF_AUTO === '1' ? {} : { initialOperations: 'manual' }),
      proposed: { a: { x: 570, y: 890 }, b: { x: 790, y: 891 }, c: { x: 905, y: 960 }, d: { x: 719, y: 993 } } } })
    const ring = game.lines.at(-1)
    if (process.env.METROLAB_PERF_AUTO !== '1') {
      make({ type: 'buyTrain', id: ring.id })
      make({ type: 'buyTrain', id: ring.id })
    }
  }
  const city = getCity(game.cityId)
  const served = game.stations.length
  let seed = 135_791
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32)
  for (let tries = 0; game.stations.length < count && tries < 20000; tries++) {
    const position = { x: Math.round(275 + random() * 1220), y: Math.round(230 + random() * 1020) }
    if (stationSiteError(city, position) || game.stations.some((station) =>
      Math.hypot(station.position.x - position.x, station.position.y - position.y) < 3)) continue
    const number = game.nextId++
    game.stations.push({ ...game.stations[0], id: 'station-' + number, number, position, interchange: false,
      names: { en: 'Test stop ' + number, zh: '測試站 ' + number }, district: '', builtCost: 0 })
  }
  assert.equal(game.stations.length, count)
  game.minute = 1139.75
  if (process.env.METROLAB_PERF_LEGACY === '1') {
    game.version = 6
    delete game.calendarStart
  }
  return { game, served }
}

function percentile(values, ratio) {
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0
}

const round = (value) => Math.round(value * 100) / 100
function timing(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
  return { meanMs: round(mean), p95Ms: round(percentile(values, .95)), maxMs: round(Math.max(0, ...values)) }
}

function collect() {
  let frame, last, deltas, cameraUpdates, canvasUpdates, changes, canvas, worker = []
  const raw = Worker.prototype.postMessage
  const pending = new WeakMap()
  Worker.prototype.postMessage = function(message, ...rest) {
    if (typeof message?.minutes !== 'number') return raw.call(this, message, ...rest)
    if (!pending.has(this)) {
      this.addEventListener('message', (event) => {
        const data = event.data
        if (data?.minute === undefined && data?.kind !== 'advanced') return
        const sent = pending.get(this)
        if (sent) {
          const duration = data.simulationMs
          worker.push({ roundTrip: performance.now() - sent.at, send: sent.send,
            fullGame: sent.fullGame, simulation: typeof duration === 'number' ? duration : undefined })
        }
      })
    }
    const at = performance.now()
    const result = raw.call(this, message, ...rest)
    pending.set(this, { at, send: performance.now() - at, fullGame: Boolean(message.game) })
    return result
  }
  window.mapBenchmark = {
    resetWorker: () => { worker = [] },
    worker: () => worker,
    start: () => {
      deltas = []
      cameraUpdates = 0
      canvasUpdates = 0
      last = undefined
      changes = new MutationObserver((records) => { cameraUpdates += records.length })
      changes.observe(document.querySelector('[data-testid="city-map"]'), { attributes: true, attributeFilter: ['viewBox'] })
      canvas = new MutationObserver(() => { canvasUpdates++ })
      canvas.observe(document.querySelector('[data-testid="hk-map-canvas"]'), { attributes: true, attributeFilter: ['width', 'height'] })
      const tick = (now) => {
        if (last !== undefined) deltas.push(now - last)
        last = now
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    },
    stop: () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      canvas.disconnect()
      return { deltas, cameraUpdates, canvasUpdates, visibleStations: document.querySelectorAll('[data-testid="map-station"]').length }
    },
  }
}

async function windowSample(page, client, label, action) {
  const names = ['TaskDuration', 'ScriptDuration', 'LayoutCount', 'RecalcStyleCount']
  const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const before = await metrics()
  await page.evaluate(() => window.mapBenchmark.start())
  const start = performance.now()
  await action()
  const elapsed = performance.now() - start
  const { deltas, cameraUpdates, canvasUpdates, visibleStations } = await page.evaluate(() => window.mapBenchmark.stop())
  const after = await metrics()
  const fps = deltas.length && 1000 * deltas.length / deltas.reduce((sum, value) => sum + value, 0)
  const range = timing(deltas)
  const worstAt = deltas.indexOf(Math.max(...deltas))
  const result = { scenario: label, seconds: round(elapsed / 1000), fps: round(fps), ...range, frames: deltas.length,
    worstFrameAtMs: round(deltas.slice(0, worstAt).reduce((sum, value) => sum + value, 0)),
    framesOver25Ms: deltas.filter((value) => value > 25).length, cameraUpdates, canvasUpdates, visibleStations,
    ...Object.fromEntries(names.map((name) => [name, round((after[name] - before[name]) * (name.endsWith('Duration') ? 1000 : 1))])) }
  console.log(JSON.stringify(result))
  return result
}

async function worldScreen(page, coords) {
  return map(page).evaluate((svg, point) => {
    const result = new DOMPoint(...point).matrixTransform(svg.getScreenCTM())
    return { x: result.x, y: result.y }
  }, coords)
}

async function motion(duration, interval, input) {
  const start = performance.now()
  let next = start
  while (performance.now() - start < duration) {
    await input((performance.now() - start) / duration)
    next = Math.max(next + interval, performance.now())
    await delay(Math.max(0, next - performance.now()))
  }
}

async function drag(page, place, duration, radiusX, radiusY) {
  await page.mouse.move(place.x, place.y)
  await page.mouse.down()
  try {
    await motion(duration, 1000 / 90, (t) =>
      page.mouse.move(place.x + radiusX * Math.sin(t * 6 * Math.PI), place.y + radiusY * Math.sin(t * 4 * Math.PI)))
    await page.mouse.move(place.x, place.y)
  } finally {
    await page.mouse.up()
  }
}

async function memory(client) {
  const heap = (await client.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value
  const { nodes } = await client.send('Memory.getDOMCounters')
  return { jsHeapMiB: round(heap / 2 ** 20), domNodes: nodes }
}

const browser = await chromium.launch({ executablePath })
const results = {
  commit: process.env.METROLAB_PERF_COMMIT ?? null, browser: browser.version(), os: os.release(),
  cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, ramGiB: round(os.totalmem() / 2 ** 30),
  viewport, deviceScaleFactor: 1, suites: [],
}
try {
  for (const count of requestedCounts) {
    const { game, served } = fixture(count)
    const page = await browser.newPage({ viewport, locale: 'en-US', deviceScaleFactor: 1 })
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const client = await page.context().newCDPSession(page)
    await client.send('Performance.enable')
    await page.addInitScript(collect)
    await page.addInitScript((slot) => localStorage.setItem('metrolab.save', JSON.stringify(slot)),
      { savedAt: '2026-11-30T00:00:00.000Z', game })
    assert.equal((await page.goto(url)).status(), 200)
    await page.getByRole('button', { name: /Continue game/ }).click()
    await page.locator('[data-testid="hk-map-canvas"][data-assets="ready"]').waitFor()
    for (let i = 0; i < 2; i++) await exact(page, 'Zoom in').click()
    await delay(750)
    const center = await worldScreen(page, [820, 930])
    const suite = { stops: count, serviceStops: served, lines: game.lines.length, trains: game.trains.length,
      ...(buildTopology ? { loops: game.lines.filter((line) => line.circular).length,
        branches: game.lines.reduce((sum, line) => sum + (line.branches?.length ?? 0), 0) } : {}), map: [] }
    results.suites.push(suite)
    console.log('Stations: ' + count)
    const profile = count === Number(process.env.METROLAB_PERF_PROFILE_STATIONS ?? 500) && process.env.METROLAB_PERF_CPU_PROFILE
    if (profile) {
      await client.send('Profiler.enable')
      await client.send('Profiler.start')
    }
    suite.map.push(await windowSample(page, client, 'drag', () => drag(page, center, 2600, 145, 77)))
    if (profile) {
      const data = (await client.send('Profiler.stop')).profile
      writeFileSync(profile, JSON.stringify(data))
    }
    await delay(400)
    suite.map.push(await windowSample(page, client, 'zoom', async () => {
      await page.mouse.move(center.x, center.y)
      let step = 0
      await motion(2600, 85, () => page.mouse.wheel(0, [85, -85, -85, 85][step++ % 4]))
    }))
    if (count === 500) {
      await exact(page, 'Reset map view').click()
      await delay(350)
      suite.map.push(await windowSample(page, client, 'plan/city switches', async () => {
        for (let index = 0; index < 6; index++) {
          await page.locator('.view-switch').click()
          await delay(250)
        }
      }))
      await exact(page, 'Reset map view').click()
      await exact(page, 'Network').click()
      await page.locator('.network-panel').getByRole('button', { name: /Island service/ }).click()
      await exact(page, 'Edit line').click()
      const edit = await worldScreen(page, island[1])
      await delay(500)
      suite.map.push(await windowSample(page, client, 'station edit', () => drag(page, edit, 2600, 12, 7)))
      await page.keyboard.press('Escape')
      if (runFor > 0) {
        await client.send('HeapProfiler.collectGarbage')
        const start = await memory(client)
        const checks = []
        await page.evaluate(() => window.mapBenchmark.resetWorker())
        suite.running = await windowSample(page, client, 'running from daylight to night', async () => {
          await exact(page, speed + '× speed').click()
          await page.getByTestId('station-layer').and(page.locator('[data-night="true"]')).waitFor()
          const until = performance.now() + runFor
          while (performance.now() < until) {
            await delay(Math.min(15000, Math.max(0, until - performance.now())))
            checks.push(await memory(client))
          }
          await exact(page, 'Pause').click()
        })
        const work = await page.evaluate(() => window.mapBenchmark.worker())
        await client.send('HeapProfiler.collectGarbage')
        const end = await memory(client)
        const simulations = work.flatMap((tick) => tick.simulation === undefined ? [] : [tick.simulation])
        suite.simulation = { ticks: work.length, fullStateSends: work.filter((tick) => tick.fullGame).length,
          roundTrip: timing(work.map((tick) => tick.roundTrip)), send: timing(work.map((tick) => tick.send)),
          ...(simulations.length ? { computation: timing(simulations) } : {}) }
        suite.memory = { start, samples: checks, end }
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
    if (process.env.METROLAB_PERF_OUTPUT) writeFileSync(process.env.METROLAB_PERF_OUTPUT, JSON.stringify(results, null, 2) + '\n')
  }
} finally {
  await browser.close()
}
