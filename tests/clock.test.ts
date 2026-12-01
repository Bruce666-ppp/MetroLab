import assert from 'node:assert/strict'
import test from 'node:test'
import { addCalendarMonths, calendarDayType, civilDateTime, clockSpeeds, gameMinutesForElapsed } from '../src/engine/calendar.ts'
import { advanceGame, newGame } from '../src/engine/simulation.ts'

test('displayed rates match the pre-upgrade 125 ms timer and .25-minute step', () => {
  const legacyRates = [4, 8, 16, 32, 48, 96]
  for (const [index, speed] of clockSpeeds.entries()) {
    for (const intervals of [1, 2, 17, 80, 480]) {
      assert.equal(gameMinutesForElapsed(intervals * 125, speed), intervals * legacyRates[index] * .25)
    }
  }
  assert.equal(gameMinutesForElapsed(8000, 0), 0)
  assert.equal(gameMinutesForElapsed(8000, 1), 64)
  assert.equal(gameMinutesForElapsed(8000, 24), 1536)
})

test('batched and incremental clock updates give the same result at the same civil time', () => {
  const start = newGame('sandbox', 'marlow')
  const elapsed = gameMinutesForElapsed(2000, 24)
  let incremental = start
  for (let minute = 0; minute < elapsed; minute += 8) incremental = advanceGame(incremental, 8)
  assert.deepEqual(incremental, advanceGame(start, elapsed))
})

test('Hong Kong civil dates use leap days, year boundaries and holiday regimes', () => {
  const start = newGame('career', 'hong-kong')
  assert.equal(civilDateTime(start), '1979-10-01T07:00')
  assert.equal(calendarDayType(start, true), 'weekday')
  assert.equal(calendarDayType({ calendarStart: '1979-10-06', minute: 0 }, true), 'holiday')
  assert.equal(calendarDayType({ calendarStart: '1979-10-08', minute: 0 }, true), 'weekday')
  assert.equal(calendarDayType({ calendarStart: '1998-08-17', minute: 0 }, true), 'holiday')
  assert.equal(calendarDayType({ calendarStart: '2025-07-01', minute: 0 }, true), 'holiday')
  const day = (calendarStart: string, count: number) => civilDateTime({
    calendarStart, minute: addCalendarMonths({ calendarStart, minute: 420 }, count),
  })
  assert.equal(day('1999-11-30', 3), '2000-02-29T07:00')
  assert.equal(day('2000-02-29', 12), '2001-02-28T07:00')
})
