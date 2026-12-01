import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import type { Action } from '../src/engine/actions.ts'
import { DAY } from '../src/engine/calendar.ts'
import { compatibleOrders } from '../src/engine/fleetPlanning.ts'
import { quoteLine } from '../src/engine/planning.ts'
import { stockAvailable, vehiclePrice } from '../src/engine/rollingStock.ts'
import { loadGame, saveGame, SAVE_KEY } from '../src/engine/save.ts'
import { advanceGame, newGame, SAVE_VERSION } from '../src/engine/simulation.ts'
import { applyClockSnapshot, clockSnapshot } from '../src/engine/simulationMessages.ts'
import type { GameState, LineDesign } from '../src/engine/types.ts'

const lineDesign: LineDesign = { stops: ['a', 'b'], name: '', color: '#287ab8', circular: false,
  proposed: { a: { x: 303.5, y: 907.4 }, b: { x: 635.2, y: 911.6 } } }
const build = { type: 'saveLine', design: lineDesign } as const
const opening = () => newGame('sandbox', 'hong-kong')
function act(game: GameState, action: Action) {
  const result = applyAction(game, action)
  assert.ok(result.game, action.type + ': ' + result.error)
  return result.game
}
function storage() {
  const entries = new Map<string, string>()
  return { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key) }
}

test('the opening fleet is funded from directional demand and a full round trip with reserves', () => {
  const start = opening()
  const result = applyAction(start, build)
  assert.ok(result.game)
  const state = result.game, line = state.lines[0]
  const plan = line.operations!.plan!
  assert.equal(line.operations?.mode, 'auto')
  assert.equal(plan.model, 'm')
  assert.ok(state.trains.some((train) => train.active))
  assert.ok(state.trains.some((train) => train.reserve))
  assert.equal(plan.fleet, state.trains.length)
  assert.ok(plan.duties[0].cycle > plan.duties[0].bands.morning.interval!)
  assert.ok(plan.duties[0].bands.morning.interval! < plan.duties[0].bands.midday.interval!)
  const purchases = state.trains.reduce((sum, train) => sum + train.vehicle!.price, 0)
  assert.equal(result.procurement, purchases)
  assert.equal(state.lifetime.fleetCapital, purchases)
  assert.equal(start.funds - state.funds, result.cost + purchases)
  assert.equal(start.trains.length, 0)
})

test('a career construction can fund one train or expose an unfunded timetable without creating vehicles', () => {
  const game = newGame('career', 'hong-kong')
  const price = quoteLine(game, lineDesign).cost
  const trainPrice = vehiclePrice(game, { model: 'm', cars: 4 })
  const constrained = act({ ...game, funds: price + trainPrice }, build)
  assert.equal(constrained.trains.length, 1)
  assert.equal(constrained.lifetime.fleetCapital, trainPrice)
  assert.ok(constrained.lines[0].operations?.plan?.constrained)
  const uncommissioned = act({ ...game, funds: price }, build)
  assert.equal(uncommissioned.trains.length, 0)
  assert.equal(uncommissioned.lifetime.fleetCapital, 0)
  assert.equal(uncommissioned.lines[0].operations?.plan?.fleet, 0)
})

test('historical train availability and shortest platform constrain manual orders', () => {
  const at = (calendarStart: string) => ({ calendarStart, minute: 420 })
  assert.equal(stockAvailable(at('1979-10-01'), 'a'), false)
  assert.equal(stockAvailable(at('1998-06-22'), 'a'), true)
  assert.equal(stockAvailable(at('2002-08-18'), 'c'), false)
  assert.equal(stockAvailable(at('2011-12-01'), 'c'), true)
  assert.equal(stockAvailable(at('2022-11-26'), 'q'), false)
  assert.equal(stockAvailable(at('2022-11-27'), 'q'), true)
  const game = act({ ...opening(), calendarStart: '2023-04-03' }, build)
  assert.ok(compatibleOrders(game, game.lines[0]).some((choice) => choice.model === 'q'))
  game.stations[0].method = 'atGrade'
  assert.ok(!compatibleOrders(game, game.lines[0]).some((choice) => choice.model === 'q'))
})

test('manual plans and fares survive review and can return to automatic operation', () => {
  let game = act(opening(), build)
  const id = game.lines[0].id
  game = act(game, { type: 'configureOperations', id, mode: 'manual', fare: 5,
    settings: { model: 'm', cars: 6, fleet: 3, reserve: 1, first: 360, last: 1380, headways: { morning: 8, midday: 12 } } })
  const plan = game.lines[0].operations
  assert.equal(plan?.mode, 'manual')
  assert.equal(plan?.plan?.cars, 6)
  assert.equal(plan?.plan?.fleet, 3)
  assert.equal(plan?.plan?.reserves, 1)
  const after = advanceGame({ ...game, minute: 32 * DAY - .25 }, .25)
  assert.deepEqual(after.lines[0].operations, plan)
  assert.equal(after.lines[0].fare, 5)
  const next = act(after, { type: 'configureOperations', id, mode: 'auto', settings: {} })
  assert.equal(next.lines[0].operations?.mode, 'auto')
})

test('migrating a pre-fleet save funds a fleet once and preserves player-owned vehicles', () => {
  const legacy = act(opening(), { ...build, design: { ...lineDesign, initialOperations: 'manual' } })
  legacy.version = 7
  delete legacy.lines[0].operations
  const saved = storage()
  saved.setItem(SAVE_KEY, JSON.stringify({ savedAt: '2026-12-01T00:00:00Z', game: legacy }))
  const restored = loadGame(saved)!.game
  assert.equal(restored.version, SAVE_VERSION)
  assert.ok(restored.trains.length > 0)
  assert.equal(legacy.funds - restored.funds, restored.lifetime.fleetCapital)
  saveGame(saved, restored)
  const reloaded = loadGame(saved)!.game
  assert.equal(reloaded.funds, restored.funds)
  assert.deepEqual(reloaded.trains, restored.trains)
  const owned = act(legacy, { type: 'buyTrain', id: legacy.lines[0].id })
  saveGame(saved, owned)
  const preserved = loadGame(saved)!.game
  assert.deepEqual(preserved.trains, owned.trains)
  assert.equal(preserved.funds, owned.funds)
  assert.equal(preserved.lines[0].operations?.mode, 'manual')
})

test('scheduled opening buys trains and sends the fleet and plan through the clock snapshot', () => {
  const game = act(opening(), { ...build, design: { ...lineDesign, scheduled: true } })
  assert.equal(game.trains.length, 0)
  const justBefore = { ...game, minute: game.lines[0].works!.end - .25 }
  const opened = advanceGame(justBefore, .25)
  assert.ok(opened.trains.length)
  assert.ok(opened.lifetime.fleetCapital)
  const applied = applyClockSnapshot(justBefore, structuredClone(clockSnapshot(opened, justBefore)))
  assert.equal(applied.nextId, opened.nextId)
  assert.deepEqual(applied.lines[0].operations, opened.lines[0].operations)
  assert.equal(applied.lines[0].track, justBefore.lines[0].track)
})
