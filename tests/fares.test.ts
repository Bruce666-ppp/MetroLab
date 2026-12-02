import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import type { Action } from '../src/engine/actions.ts'
import { activeFare, addFareSection, defaultFarePolicy, emptyFarePath, fareCents, newFareMeter } from '../src/engine/fares.ts'
import { forecastFare } from '../src/engine/forecast.ts'
import { processPassengers } from '../src/engine/passengers.ts'
import { makeRoutingNetwork, routesFrom } from '../src/engine/routing.ts'
import { loadGame, saveGame } from '../src/engine/save.ts'
import { fareValue, householdIncome, railProbability, satisfactionScore } from '../src/engine/satisfaction.ts'
import { advanceGame, newGame } from '../src/engine/simulation.ts'
import type { GameState, Point } from '../src/engine/types.ts'

const start = () => newGame('sandbox', 'hong-kong')
const act = (game: GameState, action: Action) => {
  const result = applyAction(game, action)
  assert.ok(result.game, result.error)
  return result.game
}
const western = { x: 303.5, y: 907.4 }, central = { x: 642.7, y: 913.5 }, tst = { x: 798.4, y: 722.9 }
function line(game: GameState, stops: string[], proposed: Record<string, Point>) {
  return act(game, { type: 'saveLine', design: { stops, proposed, name: '', color: '#2864d4', circular: false } })
}

test('a flat fare ignores distance, harbour and line surcharges unless a concession is enabled', () => {
  const policy = defaultFarePolicy(start())
  policy.flat.cents = 500
  policy.tiered.harbour = 900
  policy.tiered.airport = 700
  policy.tiered.airportLines = ['line-1']
  policy.tiered.surcharges = { 'line-1': 300, 'line-2': 100 }
  const path = { km: 50, harbour: true, lines: { 'line-1': 36, 'line-2': 14 } }
  assert.equal(fareCents(policy, path, 'student'), 500)
  assert.equal(fareCents(policy, { ...path, km: .4 }), 500)
  policy.flat.discounts = { student: 25 }
  assert.equal(fareCents(policy, path, 'student'), 375)
  assert.equal(fareCents(policy, path, 'commuter'), 500)
})

test('distance and progressive bands use the travelled path, limits and rounding', () => {
  const policy = defaultFarePolicy(start())
  policy.distance = { base: 300, includedKm: 2, perKm: 50, min: 200, max: 2_000, round: 10 }
  const path = { km: 7.11, harbour: true, lines: { 'line-1': 7.11 } }
  policy.mode = 'distance'
  assert.equal(fareCents(policy, path), 560)
  assert.equal(fareCents(policy, { ...path, km: 50 }), 2_000)
  policy.mode = 'tiered'
  policy.tiered = { base: 100, bands: [{ throughKm: 2, perKm: 25 }, { throughKm: 5, perKm: 50 }, { throughKm: null, perKm: 20 }],
    min: 0, max: 2000, round: 1, harbour: 30, airport: 50, airportLines: ['line-1'],
    surcharges: { 'line-1': 40 }, discounts: { senior: 20 } }
  assert.equal(fareCents(policy, path), 462)
  assert.equal(fareCents(policy, path, 'senior'), 370)
  policy.mode = 'distance'
  assert.equal(fareCents(policy, path), 560)
})

test('two services through the harbour share one fare and a later entry gets the new fare', () => {
  const initial = start()
  const policy = activeFare(initial)!
  policy.flat.cents = 500
  let game = line(initial, ['west', 'centre'], { west: western, centre: central })
  const hub = game.lines[0].stops[1]
  game = line(game, [hub, 'east'], { east: tst })
  const [first, second] = game.lines
  const journey = routesFrom(makeRoutingNetwork(game), [{ stationId: first.stops[0], minutes: 0 }])(
    [{ stationId: second.stops[1], minutes: 0 }])!
  assert.equal(journey.legs.length, 2)
  assert.ok(journey.farePath?.harbour)
  const fareMeter = newFareMeter(game)!
  const group = { ...journey, count: 10, started: game.minute, readyAt: game.minute, egress: 0, fareMeter }
  game.queues[first.stops[0]] = [group]
  game = act(game, { type: 'setFarePolicy', policy: { ...policy, flat: { cents: 900 } } })
  const run = advanceGame(game, 60)
  assert.equal(run.lifetime.fares - 9 * (run.lifetime.arrived - 10), 50)
  assert.equal(run.queues[first.stops[0]].some((passenger) => passenger.fareMeter?.policy === 0), false)
  const entry = newFareMeter(run)!
  entry.path = addFareSection(emptyFarePath(), first.id, 1, false)
  run.egress = [{ ...group, legs: [], count: 1, fareMeter: entry, readyAt: run.minute }]
  const before = run.lifetime.fares
  processPassengers(run)
  assert.equal(run.lifetime.fares - before, 9)
})

test('fare changes affect actual demand and keep policy history in the save', () => {
  const game = line(start(), ['west', 'centre'], { west: western, centre: central })
  const policy = activeFare(game)!
  const cheap = act(game, { type: 'setFarePolicy', policy: { ...policy, flat: { cents: 100 } } })
  const costly = act(game, { type: 'setFarePolicy', policy: { ...policy, flat: { cents: 1200 } } })
  const a = advanceGame(cheap, 135), b = advanceGame(costly, 135)
  assert.ok(a.today.arrived > b.today.arrived)
  assert.equal(a.today.fares, a.today.arrived)
  assert.equal(b.today.fares, b.today.arrived * 12)
  assert.equal(satisfactionScore(b.hongKong?.satisfaction?.network), undefined)
  assert.ok(a.hongKong!.satisfaction!.lines[a.lines[0].id].count > 0)
  assert.ok(Object.keys(a.hongKong!.satisfaction!.districts).length > 1)
  const table = new Map<string, string>()
  const storage = { getItem: (key: string) => table.get(key) ?? null, setItem: (key: string, value: string) => table.set(key, value),
    removeItem: (key: string) => table.delete(key) }
  assert.ok(saveGame(storage, a))
  assert.deepEqual(loadGame(storage)?.game.fareBook, a.fareBook)
  assert.ok(defaultFarePolicy({ calendarStart: '2024-01-01', minute: 0 }).flat.cents > policy.flat.cents)
  const legacy = { ...a, version: 8 }
  delete legacy.fareBook
  saveGame(storage, legacy)
  assert.deepEqual(loadGame(storage)?.game.lines, legacy.lines)
  assert.equal(loadGame(storage)?.game.funds, legacy.funds)
})

test('fare response uses historical income and cohort sensitivity, and previews preserve the saved world', async () => {
  const base = line(start(), ['west', 'centre'], { west: western, centre: central })
  const opening = householdIncome(base)
  assert.ok(opening > 1425 && opening < 2955)
  assert.equal(householdIncome({ minute: 0, calendarStart: '2021-01-01' }), 27650)
  assert.ok(fareValue(base, 'resident') > fareValue({ minute: 0, calendarStart: '2021-01-01' }, 'resident'))
  const higher = fareValue(base, 'lowIncome'), lower = fareValue(base, 'highIncome')
  assert.ok(railProbability(15, 12, higher, 30) < railProbability(15, 12, lower, 30))
  assert.equal(satisfactionScore(base.hongKong?.satisfaction?.network), undefined)
  const policy = structuredClone(activeFare(base)!)
  policy.flat.cents = 400
  const before = structuredClone(base)
  const result = await forecastFare(base, policy)
  assert.ok(result)
  assert.ok(result.current.total.trips > result.proposed.total.trips)
  assert.ok(result.current.total.satisfaction! > result.proposed.total.satisfaction!)
  assert.notEqual(result.current.total.fares, result.proposed.total.fares)
  assert.deepEqual(base, before)
})
