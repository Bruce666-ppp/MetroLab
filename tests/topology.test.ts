import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import type { Action } from '../src/engine/actions.ts'
import { simpleLoop } from '../src/engine/loops.ts'
import { servedStationIds } from '../src/engine/network.ts'
import { branchLocation, quoteBranch, quoteLine } from '../src/engine/planning.ts'
import { railReuseOptions } from '../src/engine/rails.ts'
import { makeRoutingNetwork, routesFrom } from '../src/engine/routing.ts'
import { loadGame, saveGame } from '../src/engine/save.ts'
import { routeFor } from '../src/engine/services.ts'
import { advanceGame, newGame } from '../src/engine/simulation.ts'
import { applyClockSnapshot, clockSnapshot } from '../src/engine/simulationMessages.ts'
import { buildStationNetwork } from '../src/engine/stations.ts'
import { minimumRadius, pieceTangent, pointOnTrack, tangentsAgree, trackLength } from '../src/engine/track.ts'
import { operateTrains, trainPosition } from '../src/engine/trains.ts'
import type { GameState, LineDesign, Point } from '../src/engine/types.ts'

const fresh = () => newGame('sandbox', 'hong-kong')
const point = ([x, y]: number[]): Point => ({ x, y })
const loop = [[570, 890], [790, 891], [905, 960], [719, 993]]
const trunk = [[642.7, 913.5], [785.4, 958.6], [981.8, 906.7]]
const branchEnd = [905, 909]
const oppositeEnd = [830, 937]

function plan(points: number[][], circular = false): LineDesign {
  const stops = points.map((_, index) => 'draft-' + index)
  return { name: 'Network test', color: '#2864d4', stops, circular, initialOperations: 'manual',
    proposed: Object.fromEntries(stops.map((id, index) => [id, point(points[index])])) }
}

function act(game: GameState, action: Action) {
  const result = applyAction(game, action)
  assert.ok(result.game, `${action.type}: ${result.error}`)
  return result.game
}

function main() {
  const game = act(fresh(), { type: 'saveLine', design: plan(trunk) })
  const line = game.lines[0]
  const { from, to, pieces } = line.track[1]
  return { game, line, location: { from, to, offset: trackLength(pieces) * .45 } }
}

const journey = (game: GameState, from: string, to: string) =>
  routesFrom(makeRoutingNetwork(game), [{ stationId: from, minutes: 0 }])([{ stationId: to, minutes: 0 }])

function storage() {
  const entries = new Map<string, string>()
  return { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key) }
}

test('closing a built line makes a single station-ID loop, with two operational directions and independent shared track', () => {
  let game = act(fresh(), { type: 'saveLine', design: plan(loop) })
  const old = game.lines[0]
  const [, b] = old.stops
  const closure = { ...old, circular: true }
  const quote = quoteLine(game, closure, old)
  assert.equal(quote.error, undefined)
  assert.ok(quote.cost > 0)
  game = act(game, { type: 'saveLine', id: old.id, design: closure })
  const line = game.lines[0]
  assert.equal(game.stations.length, 4)
  assert.deepEqual(line.stops, old.stops)
  assert.ok(simpleLoop(line.track))
  assert.equal(line.track.at(-1)!.to, line.stops[0])
  assert.ok([...buildStationNetwork(game.stations, [line]).values()].every((station) => station.kind === 'ordinary'))
  const [a, , , d] = line.stops
  assert.equal(applyAction(game, { type: 'saveBranch', id: line.id, location: { from: a, to: b, offset: 30 },
    design: plan([branchEnd]) }).error, 'loopNoBranch')
  assert.equal(applyAction(game, { type: 'saveLine', id: line.id, design: { ...line, circular: false } }).error, 'loopExtension')

  game = act(game, { type: 'buyTrain', id: line.id })
  game = act(game, { type: 'buyTrain', id: line.id })
  assert.deepEqual(game.trains.map((train) => train.direction), [1, -1])
  assert.deepEqual(journey(game, a, d)?.legs, [{ board: a, alight: d, direction: -1, lineId: line.id }])
  assert.deepEqual(journey(game, d, a)?.legs, [{ board: d, alight: a, direction: 1, lineId: line.id }])
  const reused = railReuseOptions(game, a, b)[0].path
  game = act(game, { type: 'saveLine', design: { ...plan([]), stops: [a, b], reuse: { [a + '|' + b]: reused } } })
  const connector = game.lines[1]
  game = act(game, { type: 'buyTrain', id: connector.id })
  assert.equal(buildStationNetwork(game.stations, game.lines).get(a)!.kind, 'interchange')
  assert.equal(buildStationNetwork(game.stations, game.lines).get(a)!.services.length, 2)
  assert.deepEqual(game.lines[1].track[0].rails, reused)
  game = act(game, { type: 'saveLine', design: { ...plan([]), stops: [line.stops[2], 'east'],
    proposed: { east: point([981.8, 906.7]) } } })
  const link = game.lines[2]
  game = act(game, { type: 'buyTrain', id: link.id })
  assert.deepEqual(journey(game, d, link.stops[1])?.legs.map((leg) => leg.lineId), [line.id, link.id])
  const saved = storage()
  saveGame(saved, game)
  assert.deepEqual(loadGame(saved)?.game, game)
  const stop = game.stations.find((station) => station.id === d)!
  const moved = act(game, { type: 'moveStation', id: d, point: { x: stop.position.x + 1, y: stop.position.y } })
  assert.ok(simpleLoop(moved.lines[0].track))
  assert.deepEqual(moved.stations.find((station) => station.id === d)!.names, stop.names)
  const cut = act(game, { type: 'removeSection', id: line.id, index: line.track.length - 1 })
  assert.equal(cut.lines[0].circular, false)
  assert.equal(cut.lines[0].track.length, 3)
  assert.ok(cut.trains.every((train) => train.loopDirection === undefined))
  assert.deepEqual(cut.lines[1].track[0].rails, reused)
})

test('a ring rejects repeated stops, intersecting geometry, and a trunk with an existing branch', () => {
  const game = fresh()
  assert.equal(quoteLine(game, plan([loop[0], loop[2], loop[1], loop[3]], true)).error, 'loopShape')
  const duplicate = plan(loop, true)
  duplicate.stops.push(duplicate.stops[0])
  assert.equal(quoteLine(game, duplicate).error, 'invalidStops')
  const { game: start, line, location } = main()
  const branched = act(start, { type: 'saveBranch', id: line.id, location, design: plan([branchEnd]) })
  assert.equal(quoteLine(branched, { ...line, circular: true }, branched.lines[0]).error, 'branchedNoLoop')
})

test('turnouts choose the approach from the cursor, measure all arcs, and keep junction nodes distinct from stations', () => {
  const { game, line, location } = main()
  const forward = quoteBranch(game, line, plan([branchEnd]), location)
  const backward = quoteBranch(game, line, plan([oppositeEnd]), location)
  assert.equal(forward.error, undefined)
  assert.equal(backward.error, undefined)
  assert.equal(forward.turnout?.direction, 1)
  assert.equal(backward.turnout?.direction, -1)
  assert.equal(forward.radius, minimumRadius(forward.rows[0].section.pieces))
  assert.ok(forward.radius! >= 250 && forward.radius! < 400)
  assert.equal(forward.restrictions.length > 0, true)
  const perpendicular = quoteBranch(game, line, plan([[888, 976]]), location)
  assert.equal(perpendicular.error, 'turnoutGeometry')
  assert.equal(game.lines[0].branches, undefined)
  const result = applyAction(game, { type: 'saveBranch', id: line.id, location, design: plan([branchEnd]) })
  assert.equal(result.cost, forward.cost)
  assert.ok(forward.operatingHourly > 0)
  const built = result.game!
  const branch = built.lines[0].branches![0]
  const turnoutRail = branch.approach!.pieces.at(-1)!
  assert.ok(tangentsAgree(pieceTangent(turnoutRail, true), pieceTangent(branch.track[0].pieces[0])))
  assert.ok(branch.junction.startsWith('junction-'))
  assert.equal(built.stations.length, game.stations.length + 1)
  assert.equal(built.lines.length, 1)
  assert.equal(built.lines[0].number, line.number)
  assert.equal(built.lines[0].color, line.color)
  assert.equal(built.lifetime.construction - game.lifetime.construction, forward.cost)
  assert.equal(quoteBranch(built, built.lines[0], { ...plan([]), stops: [line.stops[0]] }, location).error, 'branchCycle')
  const other = act(built, { type: 'saveBranch', id: line.id, location, design: plan([oppositeEnd]) })
  assert.equal(other.lines[0].branches!.length, 2)
  assert.equal(other.lines[0].branches![1].junction, branch.junction)
})

test('branch trains board only their own journeys, and edits, rail reuse, and save round trips preserve the topology', () => {
  const { game, line, location } = main()
  const [origin, common, trunkEnd] = line.stops
  let state = act(game, { type: 'buyTrain', id: line.id })
  state = act(state, { type: 'saveBranch', id: line.id, location, design: plan([branchEnd]) })
  const branch = state.lines[0].branches![0]
  const [destination] = branch.stops
  assert.equal(servedStationIds(state).has(destination), false)
  assert.equal(journey(state, origin, destination), undefined)
  state = act(state, { type: 'buyTrain', id: line.id })
  assert.equal(state.trains[1].routeId, branch.id)
  assert.equal(servedStationIds(state).has(destination), true)
  const transfer = journey(state, trunkEnd, destination)!
  assert.deepEqual(transfer.legs.map((leg) => [leg.board, leg.alight, leg.routeId]),
    [[trunkEnd, common, undefined], [common, destination, branch.id]])
  assert.deepEqual(Object.keys(transfer.farePath!.lines), [line.id])
  assert.equal(buildStationNetwork(state.stations, state.lines).get(common)?.interchange, false)
  const direct = journey(state, origin, destination)!
  state.queues[origin] = [{ ...direct, count: 10, started: state.minute, readyAt: state.minute }]
  state.minute += 1
  operateTrains(state, 1)
  assert.equal(state.trains[0].loads.length, 0)
  assert.equal(state.trains[1].phase, 'dwell')
  assert.equal(state.trains[1].loads.length, 0)
  state.minute = Math.max(...Object.values(state.blockReleases!))
  operateTrains(state, 1)
  assert.equal(state.trains[1].loads[0].count, 10)
  assert.deepEqual(applyClockSnapshot(state, structuredClone(clockSnapshot(advanceGame(state, 5)))), advanceGame(state, 5))

  const editLocation = { ...location, offset: location.offset - 9 }
  const edit = { ...plan([]), stops: [destination] }
  const edited = act(state, { type: 'saveBranch', id: line.id, branchId: branch.id, location: editLocation, design: edit })
  const changed = edited.lines[0].branches![0]
  assert.equal(changed.id, branch.id)
  assert.notEqual(changed.junction, branch.junction)
  assert.notDeepEqual(changed.track[0].pieces, branch.track[0].pieces)
  assert.ok(branchLocation(edited, edited.lines[0], changed.junction))
  const stop = edited.stations.find((entry) => entry.id === destination)!
  const moved = act(edited, { type: 'moveStation', id: destination, point: { x: stop.position.x + 1, y: stop.position.y } })
  assert.deepEqual(moved.stations.find((station) => station.id === stop.id)!.names, stop.names)
  assert.ok(trainPosition(moved.trains[1], moved.lines[0], new Map(moved.stations.map((station) => [station.id, station]))))
  const at = pointOnTrack(moved.lines[0].branches![0].track[0].pieces, 20)!
  const insertion = applyAction(moved, { type: 'insertStation', point: at, lineIds: [line.id] })
  assert.ok(insertion.game, insertion.error)
  assert.ok(insertion.game.lines[0].branches![0].stops.includes(insertion.id!))
  const stored = storage()
  saveGame(stored, moved)
  assert.deepEqual(loadGame(stored)?.game, moved)
  saveGame(stored, { ...game, version: 5 })
  assert.deepEqual(loadGame(stored)?.game, game)

  const path = railReuseOptions(moved, common, destination)[0].path
  const independent = act(moved, { type: 'saveLine', design: { ...plan([]), stops: [common, destination],
    reuse: { [common + '|' + destination]: path } } })
  const removed = act(independent, { type: 'removeBranch', id: line.id, branchId: branch.id })
  assert.equal(removed.lines[0].branches!.length, 0)
  assert.ok(removed.stations.some((station) => station.id === destination))
  assert.deepEqual(removed.lines[1].track[0].rails, path)
  assert.ok(path.every(({ id }) => removed.infrastructure?.[id]))
  assert.ok(removed.trains.every((train) => train.routeId === undefined))
  assert.ok(routeFor(removed.lines[0])!.stops.includes(trunkEnd))
})
