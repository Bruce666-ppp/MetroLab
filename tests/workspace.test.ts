import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import type { Action } from '../src/engine/actions.ts'
import { sectionKey } from '../src/engine/alignment.ts'
import { addCalendarMonths, calendarDate, calendarDayType, dateKey, gameMinutesForElapsed, HONG_KONG_OPENING, LEGACY_EPOCH } from '../src/engine/calendar.ts'
import { runCalendarAdvance } from '../src/engine/calendarAdvance.ts'
import { demandSurface } from '../src/engine/hongKongDemand.ts'
import { historicalProfile } from '../src/engine/hkHistory.ts'
import { pairKey } from '../src/engine/network.ts'
import { quoteConnection, quoteThrough } from '../src/engine/networkEditing.ts'
import { railReuseOptions } from '../src/engine/rails.ts'
import { makeRoutingNetwork, routesFrom } from '../src/engine/routing.ts'
import { loadGame, saveGame } from '../src/engine/save.ts'
import { advanceGame, newGame } from '../src/engine/simulation.ts'
import { pointOnTrack, trackLength } from '../src/engine/track.ts'
import type { GameState, LineDesign, Point } from '../src/engine/types.ts'
import { serviceOpen } from '../src/engine/works.ts'
import { activeGaps, appendHongKongStop, editDraftSection, finishDraftSection, makeDraft, moveDraftStation, quoteDraft, restoreDraft,
  setDraftSectionControls } from '../src/ui/interaction.ts'

const blank = () => newGame('sandbox', 'hong-kong')
const corridor = [350, 400, 450, 500, 550, 600].map((x) => ({ x, y: 905 }))

function design(points: Point[], values: Partial<LineDesign> = {}): LineDesign {
  const stops = points.map((_, index) => 'draft-' + index)
  return { color: '#2864d4', name: 'Island main', stops, circular: false,
    proposed: Object.fromEntries(stops.map((id, index) => [id, points[index]])), ...values }
}

function run(game: GameState, action: Action) {
  const result = applyAction(game, action)
  assert.ok(result.game, action.type + ': ' + result.error)
  return result.game
}

function storage() {
  const entries = new Map<string, string>()
  return { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key) }
}

test('an 18-stop draft retains every stop while two local gaps are removed, reloaded and repaired', () => {
  const game = blank()
  const points = [{ x: 380, y: 905 }, { x: 381.5, y: 905 },
    ...Array.from({ length: 16 }, (_, index) => ({ x: 394 + index * 12, y: 905 }))]
  let draft = makeDraft(game)
  points.forEach((point, index) => { draft = appendHongKongStop(game, draft, 'draft-' + index, point) })
  draft = { ...draft, phase: 'review' }
  const before = quoteDraft(game, draft)
  assert.equal(draft.stops.length, 18)
  assert.equal(before.error, 'tooClose')
  assert.ok(before.issues.some((issue) => issue.station === draft.stops[1] && issue.distance === 1.5))
  const first = sectionKey(draft.stops[0], draft.stops[1])
  const middle = sectionKey(draft.stops[8], draft.stops[9])
  draft.gaps = [pairKey(draft.stops[0], draft.stops[1]), pairKey(draft.stops[8], draft.stops[9])]
  const slot = storage()
  saveGame(slot, game, new Date(0), { active: draft })
  const saved = loadGame(slot)!
  draft = restoreDraft(saved.game, (saved.planning as { active: unknown }).active)!
  assert.equal(draft.stops.length, 18)
  assert.equal(activeGaps(game, draft).length, 2)
  assert.equal(quoteDraft(game, draft).rows.length, 15)
  draft = moveDraftStation(draft, draft.stops[0], { x: 375, y: 905 })
  draft = finishDraftSection(editDraftSection(game, draft, first, true))
  assert.equal(activeGaps(game, draft).length, 1)
  const local = editDraftSection(game, draft, middle, true)
  draft = finishDraftSection(setDraftSectionControls(local, [{ x: 472, y: 905.7 }]))
  assert.equal(activeGaps(game, draft).length, 0)
  const repaired = quoteDraft(game, draft)
  assert.equal(repaired.error, undefined)
  assert.deepEqual(repaired.rows.filter(({ section }) => ![first, middle].includes(sectionKey(section.from, section.to))).map(({ section }) => section.pieces),
    before.rows.filter(({ section }) => ![first, middle].includes(sectionKey(section.from, section.to))).map(({ section }) => section.pieces))
  assert.equal(saved.game.funds, game.funds)
  assert.equal(run(game, { type: 'saveLine', design: draft }).stations.length, 18)
})

test('middle demolition splits the service at the original track, keeps its history and can be rejoined only after physical construction', () => {
  let game = run(blank(), { type: 'saveLine', design: design(corridor, { initialOperations: 'manual' }) })
  const source = game.lines[0]
  game = run(game, { type: 'buyTrain', id: source.id })
  game = run(game, { type: 'buyTrain', id: source.id })
  game.trains[1].at = 5
  game.hongKong!.lineActivity[source.id] = { boarded: 20, peak: 8, load: .2, departures: 2, fares: 10, expenses: 5 }
  const cut = run(game, { type: 'removeSection', id: source.id, index: 2 })
  const [left, right] = cut.lines
  assert.equal(left.id, source.id)
  assert.equal(right.splitFrom?.name, source.name)
  assert.equal(right.color, source.color)
  assert.equal(cut.hongKong!.lineActivity[left.id].boarded, 20)
  assert.equal(cut.hongKong!.lineActivity[right.id], undefined)
  assert.deepEqual(cut.trains.map((train) => train.lineId), [left.id, right.id])
  assert.deepEqual(cut.stations, game.stations)
  assert.deepEqual(left.track.map((section) => section.rails), source.track.slice(0, 2).map((section) => section.rails))
  assert.deepEqual(right.track.map((section) => section.rails), source.track.slice(3).map((section) => section.rails))
  assert.equal(cut.infrastructure![source.track[2].rails![0].id], undefined)
  assert.ok(cut.funds < game.funds)
  const selection = { first: left.id, second: right.id, from: left.stops.at(-1)!, to: right.stops[0] }
  assert.equal(quoteThrough(cut, selection, right.id).error, 'missingConnection')
  assert.equal(quoteConnection(cut, { ...selection, from: left.stops[0] }).error, 'throughGeometry')
  const linked = run(cut, { type: 'buildConnection', selection })
  assert.deepEqual(linked.lines, cut.lines)
  const slot = storage()
  saveGame(slot, linked)
  const recovered = loadGame(slot)!.game
  assert.deepEqual(recovered.connections, linked.connections)
  const merged = run(recovered, { type: 'throughLine', selection, keep: right.id })
  assert.equal(merged.lines.length, 1)
  assert.equal(merged.lines[0].id, right.id)
  assert.deepEqual(merged.lines[0].stops, source.stops)
  assert.equal(merged.archivedLines?.[0].line.id, left.id)
  assert.equal(merged.hongKong!.lineActivity[left.id].boarded, 20)
  assert.ok(Object.keys(linked.connections!).every((id) => merged.infrastructure?.[id]))
  assert.deepEqual(Object.keys(merged.connections!), [])
  saveGame(slot, merged)
  assert.deepEqual(loadGame(slot)?.game, JSON.parse(JSON.stringify(merged)))
  assert.equal(cut.lines.length, 2)
  assert.equal(game.lines.length, 1)
  const shortened = run(game, { type: 'removeSection', id: source.id, index: 0 })
  assert.equal(shortened.lines.length, 1)
  assert.equal(shortened.lines[0].id, source.id)
  assert.deepEqual(shortened.lines[0].stops, source.stops.slice(1))
})

test('skip-stop, station removal and a shared-rail cut protect facilities still used by other services', () => {
  let game = run(blank(), { type: 'saveLine', design: design(corridor) })
  const trunk = game.lines[0]
  const [a, b, c] = trunk.stops
  const shared = railReuseOptions(game, a, b)[0].path
  game = run(game, { type: 'saveLine', design: { ...design([]), name: 'Local', stops: [a, b], reuse: { [sectionKey(a, b)]: shared } } })
  const local = game.lines[1]
  const express = run(game, { type: 'skipStop', id: b, lineId: trunk.id })
  assert.deepEqual(express.lines[0].track[0].rails, [...shared, ...trunk.track[1].rails!])
  assert.equal(express.lines[0].track[0].to, c)
  assert.deepEqual(express.lines[1], local)
  assert.ok(express.stations.some((station) => station.id === b))
  const cut = run(game, { type: 'removeSection', id: trunk.id, index: 0 })
  assert.ok(cut.infrastructure?.[shared[0].id])
  assert.deepEqual(cut.lines.find((line) => line.id === local.id)?.stops, [a, b])
  const gone = run(game, { type: 'removeStationTracks', id: c })
  assert.ok(!gone.stations.some((station) => station.id === c))
  assert.ok(gone.infrastructure?.[shared[0].id])
  const facility = run(game, { type: 'removeStation', id: b })
  assert.ok(facility.infrastructure?.[shared[0].id])
  assert.ok(!facility.stations.some((station) => station.id === b))
})

test('cutting a branching trunk keeps the detached branch route and ring tracks can reopen or through-run as one loop', () => {
  let game = run(blank(), { type: 'saveLine', design: design([{ x: 642.7, y: 913.5 }, { x: 785.4, y: 958.6 }, { x: 981.8, y: 906.7 }]) })
  const trunk = game.lines[0]
  const section = trunk.track[1]
  game = run(game, { type: 'saveBranch', id: trunk.id, design: design([{ x: 905, y: 909 }]),
    location: { from: section.from, to: section.to, offset: trackLength(section.pieces) * .45 } })
  const branch = game.lines[0].branches![0]
  const turnoutSection = game.lines[0].track[1]
  const control = pointOnTrack(turnoutSection.pieces, trackLength(turnoutSection.pieces) * .73)!
  const modified = run(game, { type: 'saveLine', id: trunk.id, design: { ...game.lines[0], controls: {
    [sectionKey(turnoutSection.from, turnoutSection.to)]: [{ x: control.x, y: control.y + 1 }],
  } } })
  assert.equal(modified.lines[0].branches![0].junction, branch.junction)
  assert.deepEqual(modified.lines[0].branches![0].track, branch.track)
  assert.deepEqual(modified.lines[0].track[0], game.lines[0].track[0])
  assert.notDeepEqual(modified.lines[0].track[1].pieces, turnoutSection.pieces)
  const detached = run(game, { type: 'removeSection', id: trunk.id, index: 1 })
  assert.ok(detached.lines.some((line) => line.stops.includes(branch.stops[0]) && line.openEnds?.head))
  const trimmed = run(game, { type: 'removeBranch', id: trunk.id, branchId: branch.id })
  assert.deepEqual(trimmed.lines[0].track, game.lines[0].track)
  const ring = run(blank(), { type: 'saveLine', design: design([{ x: 570, y: 890 }, { x: 790, y: 891 },
    { x: 905, y: 960 }, { x: 719, y: 993 }], { circular: true }) })
  const openRing = run(ring, { type: 'removeSection', id: ring.lines[0].id, index: 1 })
  assert.equal(openRing.lines[0].circular, false)
  assert.equal(openRing.lines[0].stops.length, 4)
  assert.equal(openRing.lines[0].id, ring.lines[0].id)
  assert.equal(quoteThrough(ring, { first: ring.lines[0].id, second: ring.lines[0].id, from: '', to: '' }, ring.lines[0].id).error, 'throughTopology')
  let splitRing = run(openRing, { type: 'removeSection', id: openRing.lines[0].id, index: 1 })
  const [first, second] = splitRing.lines
  const join = { first: first.id, second: second.id, from: first.stops.at(-1)!, to: second.stops[0] }
  const close = { first: second.id, second: first.id, from: second.stops.at(-1)!, to: first.stops[0] }
  splitRing = run(splitRing, { type: 'buildConnection', selection: join })
  splitRing = run(splitRing, { type: 'buildConnection', selection: close })
  const merged = run(splitRing, { type: 'throughLine', selection: join, keep: first.id })
  assert.equal(merged.lines[0].circular, true)
  assert.equal(merged.lines[0].track.length, merged.lines[0].stops.length)
  assert.deepEqual(new Set(merged.lines[0].stops), new Set(ring.lines[0].stops))
})

test('through running at a tangent-compatible intermediate node creates an assigned branch', () => {
  let game = run(blank(), { type: 'saveLine', design: design(corridor, { initialOperations: 'manual' }) })
  game = run(game, { type: 'saveLine',
    design: design([{ x: 550, y: 920 }, { x: 610, y: 920 }], { name: 'Feeder', initialOperations: 'manual' }) })
  const [first, second] = game.lines
  game = run(game, { type: 'buyTrain', id: second.id })
  const selection = { first: first.id, second: second.id, from: first.stops[2], to: second.stops[0] }
  game = run(game, { type: 'buildConnection', selection })
  game = run(game, { type: 'throughLine', selection, keep: second.id })
  assert.equal(game.lines[0].id, second.id)
  assert.deepEqual(game.lines[0].stops, first.stops)
  assert.deepEqual(game.lines[0].branches?.[0].stops, second.stops)
  assert.equal(game.trains[0].routeId, game.lines[0].branches?.[0].id)
})

test('calendar uses the legacy minute rate, dates the city and migrates old progress', () => {
  assert.equal(gameMinutesForElapsed(1000, 1), 8)
  assert.equal(gameMinutesForElapsed(1000, 24), 192)
  const game = blank()
  assert.equal(dateKey(calendarDate(game)), HONG_KONG_OPENING)
  assert.equal(calendarDayType(game, true), 'weekday')
  const clock = { calendarStart: '2000-01-31', minute: 420 }
  assert.equal(dateKey(calendarDate({ ...clock, minute: addCalendarMonths(clock, 1) })), '2000-02-29')
  const today = { calendarStart: '2021-01-04', minute: 420 }
  assert.ok(historicalProfile(game).population > 0)
  assert.equal(historicalProfile(game).gateway[4].residents, 0)
  assert.ok(historicalProfile(today).gateway[4].residents > 0)
  assert.ok(historicalProfile(today).airportWest && !historicalProfile(game).airportWest)
  assert.notDeepEqual(demandSurface(game), demandSurface(today))
  const slot = storage()
  saveGame(slot, { ...game, minute: 12984, version: 6, calendarStart: undefined })
  assert.equal(loadGame(slot)?.game.minute, 12984)
  assert.equal(loadGame(slot)?.game.calendarStart, LEGACY_EPOCH)
})

test('calendar advance updates trips, costs, reports and scheduled openings without changing its input', async () => {
  let game = run(blank(), { type: 'saveLine', design: design([{ x: 303.5, y: 907.4 }, { x: 642.7, y: 913.5 }]) })
  game = run(game, { type: 'buyTrain', id: game.lines[0].id })
  const [from, to] = game.lines[0].stops
  assert.ok(routesFrom(makeRoutingNetwork(game), [{ stationId: from, minutes: 3 }])([{ stationId: to, minutes: 3 }]))
  game = run(game, { type: 'saveLine', design: design([{ x: 961.4, y: 376.5 }, { x: 1003.9, y: 247.8 }], { scheduled: true }) })
  const construction = game.lines[1]
  assert.equal(serviceOpen(construction, game.minute), false)
  const initial = JSON.stringify(game)
  assert.equal(await runCalendarAdvance(game, 1, { cancelled: () => true }), undefined)
  let progress = 0
  const result = await runCalendarAdvance(game, 1, { progress: ({ fraction }) => { progress = fraction } })
  assert.ok(result)
  assert.equal(progress, 1)
  assert.equal(result.game.minute, addCalendarMonths(game, 1))
  assert.equal(result.report.totals.fares, result.game.lifetime.fares - game.lifetime.fares)
  assert.equal(result.report.totals.expenses, result.game.lifetime.expenses - game.lifetime.expenses)
  assert.equal(result.game.funds, game.funds + result.report.totals.fares - result.report.totals.expenses)
  assert.ok(result.report.totals.arrived > 0 && result.report.alternatives.bus > 0)
  assert.equal(JSON.stringify(game), initial)
  const opened = advanceGame({ ...game, minute: construction.works!.end - 5 }, 5)
  assert.equal(serviceOpen(opened.lines[1], opened.minute), true)
})
