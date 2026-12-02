import assert from 'node:assert/strict'
import test from 'node:test'
import { borderDates, borderProfile, portOpen } from '../src/engine/borderHistory.ts'
import { historicEvents } from '../src/engine/hkHistory.ts'

const at = (calendarStart: string, minute = 8 * 60) => ({ calendarStart, minute })
const ports = (date: string) => borderProfile(at(date)).ports

test('cargo, road passenger and spur openings are independent', () => {
  assert.equal(ports(borderDates.roadCargo)[1].passengers, 0)
  assert.equal(ports('1991-08-07')[1].status, 'unopened')
  assert.equal(ports(borderDates.roadPassengers)[1].status, 'open')
  assert.equal(ports('2007-08-14')[2].status, 'unopened')
  const spur = ports(borderDates.spur)[2]
  assert.equal(portOpen(spur, 959), false)
  assert.equal(portOpen(spur, 960), true)
  assert.equal(ports('1979-10-01')[0].status, 'open')
})

test('historical controls affect throughput, visitor mix and phased reopening', () => {
  assert.ok(ports('1990-10-01')[0].passengers > ports('1979-10-01')[0].passengers)
  assert.ok(ports('2005-10-01')[0].passengers > ports('1990-10-01')[0].passengers)
  assert.ok(borderProfile(at('2003-08-20')).tourism > borderProfile(at('2003-08-19')).tourism)
  assert.ok(borderProfile(at('2024-10-01')).residentCount > borderProfile(at('2005-10-01')).residentCount)
  assert.ok(ports('2020-02-04').every((port) => port.hourlyCapacity === 0 && port.passengers === 0))
  assert.deepEqual(ports('2023-01-08').map(({ status }) => status), ['suspended', 'suspended', 'restricted'])
  assert.ok(ports('2023-02-06').every((port) => port.status === 'open' && port.hourlyCapacity > 0))
  assert.ok(ports('2026-10-13')[1].passengers > ports('2026-10-09')[1].passengers)
  assert.ok(historicEvents(at('2026-10-13')).some((event) => event.id === 'borderHuanggang'))
})
