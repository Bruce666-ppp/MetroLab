import type { GameState, Speed } from './types.ts'

export const DAY = 1440
export const HONG_KONG_OPENING = '1979-10-01'
export const LEGACY_EPOCH = '2021-01-04'
export const CLOCK_INTERVAL_MS = 125
export const TICK = .25
export const clockSpeeds = [1, 2, 4, 8, 12, 24] as const
// Before the display change, 4× advanced four quarter-minute ticks per 125 ms.
const legacySpeedPerDisplayedRate = 4
export const gameMinutesForElapsed = (milliseconds: number, speed: Speed) =>
  Math.floor(milliseconds * legacySpeedPerDisplayedRate * speed / CLOCK_INTERVAL_MS) * TICK

const dayMs = 86_400_000
type Clock = Pick<GameState, 'minute' | 'calendarStart'>
export type DayType = 'weekday' | 'weekend' | 'holiday'

export function calendarDate(clock: Clock) {
  return new Date(Date.parse(clock.calendarStart ?? LEGACY_EPOCH) + clock.minute * 60_000)
}

// UTC arithmetic preserves the calendar's civil fields across the host's time zone.
export const civilDateTime = (clock: Clock) => calendarDate(clock).toISOString().slice(0, 16)

export const dateKey = (date: Date) => date.toISOString().slice(0, 10)
export const calendarYear = (clock: Clock) => calendarDate(clock).getUTCFullYear()

export function addCalendarMonths(clock: Clock, months: number) {
  const start = calendarDate(clock)
  const end = new Date(start)
  end.setUTCDate(1)
  end.setUTCMonth(end.getUTCMonth() + months)
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
  end.setUTCDate(Math.min(start.getUTCDate(), last))
  return clock.minute + (end.getTime() - start.getTime()) / 60_000
}

const chineseCalendar = new Intl.DateTimeFormat('en-u-ca-chinese', { timeZone: 'UTC', month: 'numeric', day: 'numeric' })
const holidays = new Map<number, Set<string>>()
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day))
const shiftDays = (date: Date, days: number) => new Date(date.getTime() + days * dayMs)
// Government Information Services bulletin of 16 December 1977, gazetted dates.
const openingYearHolidays = ['01-01', '01-29', '01-30', '01-31', '04-05', '04-13', '04-14', '04-16',
  '04-21', '05-30', '07-02', '08-06', '08-27', '10-06', '10-29', '12-25', '12-26']

function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const p = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const q = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - p - c % 4) % 7
  const n = p + q - 7 * Math.floor((a + 11 * p + 22 * q) / 451) + 114
  return utc(year, Math.floor(n / 31), n % 31 + 1)
}

function holidaysOf(year: number) {
  const existing = holidays.get(year)
  if (existing) return existing
  const set = new Set<string>()
  if (year === 1979) {
    for (const day of openingYearHolidays) set.add('1979-' + day)
    holidays.set(year, set)
    return set
  }
  const dates = [utc(year, 1, 1), utc(year, 12, 25), utc(year, 12, 26)]
  const paschal = easter(year)
  dates.push(...[-2, -1, 1].map((offset) => shiftDays(paschal, offset)))
  if (year >= 1997) dates.push(utc(year, 7, 1), utc(year, 10, 1))
  if (year === 1997 || year === 1998) {
    const august = utc(year, 8, 1)
    dates.push(shiftDays(august, (8 - august.getUTCDay()) % 7 + 14), utc(year, 10, 2))
  }
  if (year >= 1999) dates.push(utc(year, 5, 1))
  // Recurring holiday model for demand. Special gazetted and alternate holidays vary by year.
  for (let date = utc(year, 1, 1); date.getUTCFullYear() === year; date = shiftDays(date, 1)) {
    const parts = chineseCalendar.formatToParts(date)
    const month = parts.find((part) => part.type === 'month')?.value
    const day = Number(parts.find((part) => part.type === 'day')?.value)
    if (month === '1' && day <= 3 || month === '5' && day === 5 || month === '8' && day === 16 ||
        month === '9' && day === 9 || year >= 1999 && month === '4' && day === 8) dates.push(date)
  }
  dates.sort((a, b) => a.getTime() - b.getTime())
  for (let date of dates) {
    while (date.getUTCDay() === 0 || set.has(dateKey(date))) date = shiftDays(date, 1)
    set.add(dateKey(date))
  }
  holidays.set(year, set)
  return set
}

const knownDayTypes = new Map<string, DayType>()
export function calendarDayType(clock: Clock, hongKong: boolean): DayType {
  const date = calendarDate(clock)
  const key = dateKey(date)
  const cacheKey = Number(hongKong) + key
  let type = knownDayTypes.get(cacheKey)
  if (!type) {
    const day = date.getUTCDay()
    type = hongKong && holidaysOf(date.getUTCFullYear()).has(key) ? 'holiday' : day === 0 || day === 6 ? 'weekend' : 'weekday'
    if (knownDayTypes.size > 800) knownDayTypes.clear()
    knownDayTypes.set(cacheKey, type)
  }
  return type
}
