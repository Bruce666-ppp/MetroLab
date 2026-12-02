import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import { networkReach, gameMetrics } from '../src/engine/analytics.ts'
import { borderTotals } from '../src/engine/borderAccounts.ts'
import { borderChallenges, finishBorderChallenges } from '../src/engine/borderChallenges.ts'
import { borderConnections, borderEstimate } from '../src/engine/borderDemand.ts'
import { borderGateways } from '../src/engine/borderHistory.ts'
import { activeFare, defaultFarePolicy } from '../src/engine/fares.ts'
import { loadGame, saveGame } from '../src/engine/save.ts'
import { dayReport } from '../src/engine/reports.ts'
import { advanceGame, newGame } from '../src/engine/simulation.ts'
import type { GameState, Point } from '../src/engine/types.ts'

const start = (calendarStart = '2019-07-02') => {
  const game = { ...newGame('sandbox', 'hong-kong'), calendarStart }
  game.fareBook!.changes[0].policy = defaultFarePolicy(game)
  return game
}
const feeder = borderGateways[0].feeder
const tsimShaTsui = { x: 798.4, y: 722.9 }
const central = { x: 642.7, y: 913.5 }
function addLine(game: GameState, stops: string[], proposed: Record<string, Point>) {
  const result = applyAction(game, { type: 'saveLine', design: { name: '', color: '#3377dd', stops, circular: false, proposed } })
  assert.ok(result.game, result.error)
  return result.game
}

test('the off-map gateway has both flows, finite capacity and alternate connections without a rail network', () => {
  const game = start()
  const before = gameMetrics(game, networkReach(game)).population
  assert.ok(borderEstimate(game, 'loWu').inbound > 10000)
  const crossed = advanceGame(game, 600)
  const { border } = crossed.hongKong!
  const inbound = borderTotals(border, 'all', 'loWuRail', 'inbound')
  const outbound = borderTotals(border, 'all', 'loWuRail', 'outbound')
  assert.ok(inbound.requested > 0 && outbound.requested > 0)
  assert.ok(inbound.crossed > 0 && outbound.crossed > 0)
  assert.ok(inbound.modes.bus! + (inbound.modes.regionalRail ?? 0) > 0)
  assert.ok(inbound.waitMinutes > 0)
  assert.ok(inbound.crossed < inbound.requested + borderTotals(border).diverted)
  assert.equal(borderTotals(border).rail, 0)
  assert.equal(gameMetrics(crossed, networkReach(crossed)).population, before)
  assert.equal(borderTotals(advanceGame(start('2020-08-01'), 600).hongKong?.border).requested, 0)
})

test('an actual feeder transfers cross-boundary riders, charges one network fare and responds to pricing', () => {
  let game = addLine(start(), ['feeder', 'tst'], { feeder, tst: tsimShaTsui })
  const hub = game.lines[0].stops[1]
  game = addLine(game, [hub, 'central'], { central })
  const reach = networkReach(game)
  assert.equal(borderConnections(game.stations, reach.active).get('loWu')?.[0].stationId, game.lines[0].stops[0])
  assert.ok(game.projects?.[0].capital.covers.border)
  const regular = activeFare(game)!
  const cheaper = applyAction(game, { type: 'setFarePolicy', policy: { ...regular, flat: { cents: 300 } } }).game!
  const costly = applyAction(game, { type: 'setFarePolicy', policy: { ...regular, flat: { cents: 3600 } } }).game!
  const after = advanceGame(cheaper, 600)
  const border = borderTotals(after.hongKong?.border)
  assert.ok(border.rail > 20)
  assert.equal(border.fares, border.rail * 3)
  assert.ok((border.lines[game.lines[0].id] ?? 0) > 0)
  assert.ok((border.lines[game.lines[1].id] ?? 0) > 0)
  assert.ok(after.hongKong!.satisfaction!.border!.count > 0)
  assert.ok(after.today.transfers > 0)
  assert.ok(border.rail > borderTotals(advanceGame(costly, 600).hongKong?.border).rail)
  const onboard = after.trains.flatMap((train) => train.loads)
  const pending = [onboard, after.egress, ...Object.values(after.queues)].flat().reduce((sum, item) => sum + item.count, 0)
  assert.equal(after.lifetime.demand, after.lifetime.unmet + after.lifetime.arrived + pending)
  const memory = new Map<string, string>()
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, data: string) => memory.set(key, data),
    removeItem: (key: string) => memory.delete(key) }
  saveGame(storage, after)
  assert.deepEqual(loadGame(storage)?.game.borderNetwork, after.borderNetwork)
  assert.deepEqual(loadGame(storage)?.game.hongKong?.border, after.hongKong?.border)
})

test('optional challenges follow the date and saved railway activity', () => {
  const game = start('2023-02-06')
  assert.equal(game.borderChallenges, undefined)
  const available = borderChallenges(game, dayReport(game))
  assert.ok(available.some((challenge) => challenge.id === 'recovery'))
  assert.ok(available.some((challenge) => challenge.id === 'connection'))
  const tracked = applyAction(game, { type: 'trackBorderChallenge', id: 'connection', tracking: true }).game!
  assert.equal(tracked.borderChallenges?.connection?.enrolledAt, tracked.minute)
  const report = dayReport(tracked, tracked.minute + 1440)
  const values = borderTotals(undefined)
  report.border = { loWuRail: { inbound: { all: { ...values, crossed: 100, rail: 70 } } } }
  finishBorderChallenges(tracked, report)
  assert.equal(tracked.borderChallenges?.connection?.completedAt, report.to)
  assert.equal(borderChallenges(start('2021-02-06'), dayReport(start('2021-02-06'))).length, 0)
})
