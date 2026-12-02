import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAction } from '../src/engine/actions.ts'
import { addCalendarMonths, DAY, TICK } from '../src/engine/calendar.ts'
import { forecastConstruction } from '../src/engine/forecast.ts'
import type { ConstructionAction } from '../src/engine/forecast.ts'
import { newGame, advanceGame } from '../src/engine/simulation.ts'
import { dayReport } from '../src/engine/reports.ts'
import { loadGame, saveGame } from '../src/engine/save.ts'

const action: ConstructionAction = { type: 'saveLine', design: { name: 'Harbour service', color: '#3377dd',
  stops: ['central', 'tst'], circular: false, proposed: { central: { x: 642.7, y: 913.5 }, tst: { x: 798.4, y: 722.9 } } } }

test('the construction forecast uses charged marine engineering and opening vehicles without spending live funds', async () => {
  const game = newGame('sandbox', 'hong-kong')
  const forecast = await forecastConstruction(game, action, 1)
  assert.ok(forecast)
  const projected = forecast.project
  assert.ok(projected.capital.marineKm > 0 && projected.capital.covers.water > 0)
  assert.ok(projected.capital.fleet > 0 && projected.fleet!.fleet > 0)
  assert.equal(Object.values(projected.capital.covers).reduce((total, cost) => total + cost, 0), projected.capital.total)
  assert.equal(forecast.prediction.report.to, addCalendarMonths(game, 1))
  const line = forecast.prediction.report.lines[projected.lineId]
  assert.ok(line.fares > 0 && line.expenses > 0 && line.trips > 0)
  assert.ok(Math.abs(Object.values(line.breakdown).reduce((total, value) => total + value, 0) - line.expenses) < .01)
  assert.equal(game.projects, undefined)
  assert.equal(game.lifetime.construction, 0)
  const built = applyAction(game, action)
  assert.ok(built.game)
  assert.equal(built.game.funds, game.funds - projected.capital.total)
  assert.equal(built.game.projects?.[0].id, built.projectId)
  assert.deepEqual(built.game.projects?.[0].capital, projected.capital)
})

test('the first-month account captures the exact end minute and retains its original projection', () => {
  const result = applyAction(newGame('sandbox', 'hong-kong'), action)
  assert.ok(result.game)
  const game = result.game
  const project = game.projects![0]
  const until = project.ends
  const id = project.lineId
  const age = advanceGame({ ...game, minute: until - 35 }, 34.75)
  const before = dayReport(age).lines![id]
  const next = advanceGame(age, TICK)
  assert.equal(next.projects![0].actual?.through, until)
  assert.equal(next.projects![0].actual?.fares, before.fares)
  assert.equal(next.projects![0].actual?.expenses, before.expenses)
  const later = advanceGame(next, DAY)
  assert.deepEqual(later.projects![0].actual, next.projects![0].actual)
  const memory = new Map<string, string>()
  const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, data: string) => memory.set(key, data),
    removeItem: (key: string) => memory.delete(key) }
  saveGame(storage, later)
  assert.deepEqual(loadGame(storage)?.game.projects, later.projects)
})
