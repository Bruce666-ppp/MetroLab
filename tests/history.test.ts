import assert from 'node:assert/strict'
import test from 'node:test'
import { gateways, historicalProfile, historicalZone, historicEvents } from '../src/engine/hkHistory.ts'
import { hongKong } from '../src/engine/hongKong.ts'
import { newGame } from '../src/engine/simulation.ts'

const at = (calendarStart: string) => ({ calendarStart, minute: 420 })
const profile = (date: string) => historicalProfile(at(date))
const feeder = (date: string, id: typeof gateways[number]['id']) =>
  profile(date).gateway[gateways.findIndex((gateway) => gateway.id === id)]

test('population uses census districts and official territory and age controls independently', () => {
  const early = profile('1979-10-01'), recent = profile('2021-01-04')
  assert.equal(early.territory, 4_929_700)
  assert.equal(recent.territory, 7_413_100)
  assert.ok(early.population < early.territory)
  assert.ok(early.age.child > recent.age.child && early.age.senior < recent.age.senior)
  assert.ok(Math.abs(early.zones.reduce((total, zone) => total + zone.residents, 0) - early.population) < .00001)
  assert.ok(feeder('1990-07-01', 'shaTin').residents > feeder('1979-10-01', 'shaTin').residents)
  assert.ok(feeder('2005-07-01', 'tseungKwanO').residents > feeder('1988-07-01', 'tseungKwanO').residents)
  assert.ok(feeder('2005-07-01', 'tinShuiWai').residents > feeder('1992-07-01', 'tinShuiWai').residents)
})

test('dated events change regional activity without adding rail to the player network', () => {
  assert.ok(!profile('1983-07-14').electrified && profile('1983-07-15').electrified)
  assert.ok(feeder('1984-04-30', 'shaTin').health > feeder('1984-04-29', 'shaTin').health)
  assert.ok(feeder('1991-10-10', 'tseungKwanO').students > feeder('1991-10-09', 'tseungKwanO').students)
  assert.ok(!profile('1997-04-29').westRoad && profile('1997-04-30').westRoad)
  assert.equal(feeder('1998-07-05', 'airport').visitors, 0)
  assert.ok(feeder('1998-07-06', 'airport').visitors > 0)
  assert.ok(historicalZone(profile('1998-07-05'), '286')!.visitors > historicalZone(profile('1998-07-06'), '286')!.visitors)
  assert.ok(profile('2003-03-01').activeTravel < profile('2003-02-28').activeTravel)
  assert.ok(profile('2003-07-01').activeTravel > profile('2003-06-30').activeTravel)
  assert.ok(feeder('2005-09-12', 'disney').visitors > feeder('2005-09-11', 'disney').visitors)
  assert.ok(profile('2009-01-01').labour < profile('2010-01-01').labour)
  assert.ok(feeder('2018-09-23', 'boundary').visitors > feeder('2018-09-22', 'boundary').visitors)
  assert.ok(feeder('2020-02-04', 'boundary').visitors < feeder('2020-02-03', 'boundary').visitors)
  assert.ok(feeder('2023-02-06', 'boundary').visitors > feeder('2023-02-05', 'boundary').visitors)
  assert.deepEqual(newGame('sandbox', 'hong-kong').lines, [])
  const now = historicEvents(at('2005-09-12'))
  assert.ok(now.some((event) => event.id === 'disney' && event.source.startsWith('https://')))
  assert.ok(!now.some((event) => event.id === 'crossBorder'))
  assert.ok(historicEvents(at('2026-12-01')).every((event) => !event.zone || hongKong.zones.some((zone) => zone.id === event.zone)))
})
