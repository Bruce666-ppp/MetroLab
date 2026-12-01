import assert from 'node:assert/strict'
import test from 'node:test'
import { gateways, historicalProfile, historicalZone, historicEvents } from '../src/engine/hkHistory.ts'
import { hongKong } from '../src/engine/hongKong.ts'
import { getCity } from '../src/engine/city.ts'
import { demandDirections, forecastRouteDemand } from '../src/engine/hongKongDemand.ts'
import { getDistrictAccess } from '../src/engine/network.ts'
import { newGame } from '../src/engine/simulation.ts'
import type { Station } from '../src/engine/types.ts'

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

test('directional OD reflects work returns, airport relocation and border reopening', () => {
  const clock = (calendarStart: string, hour: number) => ({ calendarStart, minute: hour * 60 })
  const work = (district: string, hour: number) => demandDirections(district, clock('1979-10-02', hour), 'work').total
  assert.ok(work('111', 8) > 2 * work('111', 18))
  assert.ok(work('121S', 18) > 2 * work('121S', 8))
  const boundary = (date: string) => demandDirections('@boundary', clock(date, 18), 'crossBorder').total
  assert.ok(boundary('2023-02-06') > 10 * boundary('2023-02-03'))
  const tourism = (district: string, date: string) => demandDirections(district, clock(date, 18), 'tourism').total
  assert.ok(tourism('@airport', '1998-07-07') > tourism('@airport', '1998-07-03'))
  assert.ok(tourism('286', '1998-07-07') < tourism('286', '1998-07-03'))
})

test('pre-opening forecast distinguishes dense and sparse corridors before any train has run', () => {
  const forecast = (points: number[][]) => {
    const stations = points.map(([x, y], number): Station => ({ id: String(number), number, name: '',
      position: { x, y }, district: '', level: 1, interchange: false, builtCost: 0 }))
    const access = getDistrictAccess(getCity('hong-kong'), stations)
    return forecastRouteDemand(at('1979-10-01'), access, ['0', '1'], [0, 5], 2, 6)
  }
  const dense = forecast([[303.5, 907.4], [635.2, 911.6]])
  const sparse = forecast([[961.4, 376.5], [1003.9, 247.8]])
  assert.ok(dense.morning.forward > sparse.morning.forward * 5)
  assert.ok(dense.morning.forward > dense.morning.reverse)
  assert.ok(dense.evening.reverse > dense.evening.forward)
  assert.ok(dense.midday.trips < dense.morning.trips)
})
