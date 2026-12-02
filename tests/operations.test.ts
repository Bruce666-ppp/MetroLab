import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import type { Action } from '../src/engine/actions.ts'
import { gameMetrics, lineDetails, networkReach } from '../src/engine/analytics.ts'
import { DAY } from '../src/engine/calendar.ts'
import { compatibleOrders, previewFleet } from '../src/engine/fleetPlanning.ts'
import { quoteLine } from '../src/engine/planning.ts'
import { operatingReport, previousOperatingReport } from '../src/engine/reports.ts'
import { makeRoutingNetwork, routesFrom } from '../src/engine/routing.ts'
import { stockAvailable, vehiclePrice } from '../src/engine/rollingStock.ts'
import { loadGame, saveGame, SAVE_KEY } from '../src/engine/save.ts'
import { advanceGame, newGame, SAVE_VERSION } from '../src/engine/simulation.ts'
import { applyClockSnapshot, clockSnapshot } from '../src/engine/simulationMessages.ts'
import { stationPassengerCounts } from '../src/engine/stations.ts'
import { nearestOnTrack } from '../src/engine/track.ts'
import { operateTrains, trainPosition } from '../src/engine/trains.ts'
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
  const imported = opening()
  delete imported.fareBook
  let game = act(imported, build)
  const id = game.lines[0].id
  game = act(game, { type: 'configureOperations', id, mode: 'manual', fare: 5,
    settings: { model: 'm', cars: 6, fleet: 3, reserve: 1, first: 360, last: 1380, headways: { morning: 8, midday: 12 } } })
  const plan = game.lines[0].operations
  assert.equal(plan?.mode, 'manual')
  assert.equal(plan?.plan?.cars, 6)
  assert.equal(plan?.plan?.fleet, 3)
  assert.equal(plan?.plan?.reserves, 1)
  assert.equal(plan?.settings.headways?.evening, plan?.plan?.duties[0].bands.evening.target)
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

test('the planned fleet starts at the terminal, runs on its real rail and carries paid journeys', () => {
  const game = act({ ...opening(), minute: 300 }, build)
  const closed = advanceGame(game, 44)
  assert.equal(lineDetails(closed, closed.lines[0]).active, 0)
  assert.equal(lineDetails(closed, closed.lines[0]).interval, undefined)
  const physical = gameMetrics(closed, networkReach(closed))
  assert.ok(physical.plannedCoverage > 0 && physical.plannedJobCoverage > 0)
  assert.equal(physical.coverage + physical.jobCoverage, 0)
  const moving = advanceGame(closed, 3)
  const train = moving.trains.find((entry) => entry.phase === 'travel')!
  assert.ok(train && !train.parked)
  const line = moving.lines[0], stations = new Map(moving.stations.map((station) => [station.id, station]))
  const point = trainPosition(train, line, stations)!
  assert.ok(point.velocity > 0 && nearestOnTrack(line.track[0].pieces, point)!.distance < .0001)
  assert.ok(lineDetails(moving, line).capacity! > 0)
  let reversed = moving
  for (let i = 0; i < 52 && reversed.trains.every((entry) => entry.direction !== -1); i++) reversed = advanceGame(reversed, .25)
  assert.ok(reversed.trains.some((entry) => entry.direction === -1 && entry.phase === 'travel'))
  const worked = advanceGame(moving, 180)
  assert.ok(worked.today.arrived > 0 && worked.today.fares > 0)
  assert.ok(worked.hongKong!.lineActivity[line.id].departures > 0)
  const rest = advanceGame({ ...game, minute: DAY + 35 }, 5)
  assert.equal(rest.trains.filter((entry) => !entry.parked).length, 0)
})

test('two directions on the same physical rails can operate, while following trains wait for the occupied block', () => {
  let game = act(opening(), build)
  const trunk = game.lines[0], [a, b] = trunk.stops
  const onward = trunk.track[0].rails!
  game = act(game, { type: 'saveLine', design: { ...lineDesign, stops: [a, b], proposed: {},
    reuse: { [a + '|' + b]: onward } } })
  game = act(game, { type: 'saveLine', design: { ...lineDesign, stops: [b, a], proposed: {},
    reuse: { [b + '|' + a]: onward.slice().reverse().map((ref) => ({ ...ref, direction: ref.direction === 1 ? -1 : 1 })) } } })
  game.minute++
  operateTrains(game, 1)
  const dispatch = game.lines.map((line) => game.trains.filter((train) => train.lineId === line.id && train.phase === 'travel').length)
  assert.deepEqual(dispatch, [1, 0, 1])
  assert.ok(Object.keys(game.blockReleases!).some((key) => key.endsWith(':1')))
  assert.ok(Object.keys(game.blockReleases!).some((key) => key.endsWith(':-1')))
})

test('actual station entries and exits remain distinct from boarding, transfer and denial counts', () => {
  let game = act(opening(), build)
  const [origin, hub] = game.lines[0].stops
  game = act(game, { type: 'saveLine', design: { ...lineDesign, stops: [hub, 'c'], proposed: { c: { x: 798.4, y: 722.9 } } } })
  const first = game.lines[0], second = game.lines[1], destination = second.stops[1]
  const route = routesFrom(makeRoutingNetwork(game), [{ stationId: origin, minutes: 0 }])([{ stationId: destination, minutes: 0 }])!
  assert.deepEqual(route.legs.map((leg) => leg.lineId), [first.id, second.id])
  const capacity = game.trains.find((train) => train.lineId === first.id && train.active)!.capacity
  game.queues[origin] = [{ ...route, count: capacity + 20, started: game.minute, readyAt: game.minute }]
  game.today.demand = game.lifetime.demand = capacity + 20
  const departure = advanceGame(game, 1)
  assert.equal(stationPassengerCounts(departure, origin).entered, capacity + 20)
  assert.equal(stationPassengerCounts(departure, origin).boarded, capacity)
  assert.equal(stationPassengerCounts(departure, origin).boardingDenied, 20)
  const arrived = advanceGame(departure, 55)
  assert.ok(stationPassengerCounts(arrived, hub).transferred >= capacity)
  assert.ok(stationPassengerCounts(arrived, destination).exited >= capacity)
  assert.ok(arrived.today.arrived >= capacity)
  const remaining = [...Object.values(arrived.queues).flat(), ...arrived.egress, ...arrived.trains.flatMap((train) => train.loads)]
  assert.equal(arrived.lifetime.demand, arrived.lifetime.arrived + arrived.lifetime.unmet + remaining.reduce((sum, group) => sum + group.count, 0))
})

test('capital and running expenses reconcile to cash and the line report', () => {
  const start = opening()
  const game = advanceGame(act(start, build), 100)
  const totals = game.lifetime, id = game.lines[0].id
  assert.ok(totals.energy > 0 && totals.crew > 0 && totals.vehicleMaintenance > 0)
  assert.ok(totals.trackCapital > 0 && totals.stationCapital > 0 && totals.fleetCapital > 0)
  assert.equal(totals.expenses, totals.energy + totals.crew + totals.vehicleMaintenance + totals.railMaintenance + totals.stationCosts)
  assert.equal(totals.construction, totals.trackCapital + totals.stationCapital + totals.fleetCapital + totals.demolitionCapital)
  assert.equal(game.funds, start.funds + totals.fares - totals.expenses - totals.construction + totals.salvage)
  const report = operatingReport(game, 'day')
  assert.equal(report.lines?.[id].fares, totals.fares)
  assert.equal(report.lines?.[id].expenses, totals.expenses)
  assert.ok(report.extent?.fleet && report.extent.coveredPopulation > 0 && report.extent.coveredJobs > 0)
  assert.ok(report.stationTotals?.entries)
})

test('report comparisons roll over calendar periods and persist both accounts', () => {
  const start = act({ ...opening(), calendarStart: '1979-12-31', minute: DAY - 30 }, build)
  const worked = advanceGame(start, 90)
  for (const period of ['day', 'month', 'quarter', 'year'] as const) {
    const earlier = previousOperatingReport(worked, period)
    const current = operatingReport(worked, period)
    assert.equal(earlier?.to, DAY)
    assert.equal(current.from, DAY)
    assert.ok(earlier.totals.fleetCapital > 0)
    assert.ok(earlier.totals.expenses && current.totals.expenses)
    assert.equal(earlier.totals.expenses + current.totals.expenses, worked.lifetime.expenses)
  }
  const slot = storage()
  saveGame(slot, worked)
  assert.deepEqual(loadGame(slot)?.game.operatingBook, worked.operatingBook)
})

test('planned service hours change the operating estimate and corrupt operations cannot load', () => {
  const game = act(opening(), build)
  const line = game.lines[0]
  const longDay = previewFleet(game, line, { first: 345, last: 30 })!
  const shortDay = previewFleet(game, line, { first: 420, last: 600 })!
  assert.ok(longDay.dailyOperating > shortDay.dailyOperating)
  assert.ok(longDay.dailyRevenue > shortDay.dailyRevenue)
  const invalid = structuredClone(game)
  invalid.lines[0].operations!.plan!.duties[0].bands.morning.trains = 90
  const slot = storage()
  saveGame(slot, invalid)
  assert.equal(loadGame(slot), undefined)
})

test('a harbour service attracts trips from alternate modes and a lower-cost parallel service changes the selected line', () => {
  const start = opening()
  delete start.fareBook
  const crossing: LineDesign = { ...lineDesign, proposed: { a: { x: 642.7, y: 913.5 }, b: { x: 798.4, y: 722.9 } } }
  let game = act(start, { type: 'saveLine', design: crossing })
  const first = game.lines[0], [from, to] = first.stops
  const elapsed = 175
  const empty = advanceGame(start, elapsed), single = advanceGame(game, elapsed)
  assert.ok(single.today.arrived > 0)
  assert.ok(single.hongKong!.alternatives.ferry < empty.hongKong!.alternatives.ferry)
  assert.ok(single.hongKong!.alternatives.bus < empty.hongKong!.alternatives.bus)
  game = act(game, { type: 'saveLine', design: { ...crossing, stops: first.stops, proposed: {} } })
  const second = game.lines[1]
  game = act(game, { type: 'fare', id: second.id, fare: 0 })
  const route = routesFrom(makeRoutingNetwork(game), [{ stationId: from, minutes: 0 }])([{ stationId: to, minutes: 0 }])!
  assert.equal(route.legs[0].lineId, second.id)
  const split = advanceGame(game, elapsed)
  assert.ok(split.hongKong!.lineActivity[second.id].boarded > 0)
  assert.ok(split.hongKong!.lineActivity[first.id].boarded < single.hongKong!.lineActivity[first.id].boarded)
  const removed = act(act(game, { type: 'removeLine', id: first.id }), { type: 'removeLine', id: second.id })
  const after = advanceGame(removed, elapsed)
  assert.equal(after.today.arrived, 0)
  assert.equal(after.hongKong!.alternatives.ferry, empty.hongKong!.alternatives.ferry)
})
