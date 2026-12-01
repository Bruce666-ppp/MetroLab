import { calendarDate, DAY, dateKey } from './calendar.ts'
import { blankTotals } from './economy.ts'
import { alternateModes } from './types.ts'
import type { AlternativeMode, GameState, OperatingReport, ReportPeriod, SegmentActivity, Totals } from './types.ts'

export const reportPeriods = ['day', 'month', 'quarter', 'year'] as const
export const emptyModes = () => Object.fromEntries(alternateModes.map((mode) => [mode, 0])) as Record<AlternativeMode, number>

export function totalsBetween(before: Totals, after: Totals) {
  return Object.fromEntries((Object.keys(after) as (keyof Totals)[]).map((key) => [key, after[key] - before[key]])) as unknown as Totals
}

export function emptyReport(from: number, to = from): OperatingReport {
  return { from, to, totals: blankTotals(), lineBoardings: {}, stationBoardings: {}, segments: {},
    alternatives: emptyModes(), waitMinutes: 0, boardings: 0, poorlyServed: 0, estimatedDays: 0 }
}

function counts(before: Record<string, number>, after: Record<string, number>, sign: 1 | -1) {
  const values = { ...before }
  for (const [id, count] of Object.entries(after)) values[id] = (values[id] ?? 0) + sign * count
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value > 0))
}

function segments(before: Record<string, SegmentActivity>, after: Record<string, SegmentActivity>, sign: 1 | -1) {
  const values = { ...before }
  for (const [id, row] of Object.entries(after)) {
    const base = values[id]
    values[id] = { passengers: Math.max(0, (base?.passengers ?? 0) + sign * row.passengers),
      seats: Math.max(0, (base?.seats ?? 0) + sign * row.seats),
      peak: sign === 1 ? Math.max(base?.peak ?? 0, row.peak) : base?.peak ?? 0 }
  }
  return values
}

export function dayReport(game: GameState, end = game.minute): OperatingReport {
  const operations = game.hongKong
  return { ...emptyReport(Math.floor(game.minute / DAY) * DAY, end), totals: { ...game.today },
    lineBoardings: Object.fromEntries(Object.entries(operations?.lineActivity ?? {}).filter(([, activity]) => activity.boarded > 0)
      .map(([id, activity]) => [id, activity.boarded])),
    stationBoardings: Object.fromEntries(Object.entries(game.stationActivity).filter(([, activity]) => activity.boarded > 0)
      .map(([id, activity]) => [id, activity.boarded])),
    segments: Object.fromEntries(Object.entries(operations?.segments ?? {}).map(([id, activity]) => [id, { ...activity }])),
    alternatives: { ...emptyModes(), ...operations?.alternatives }, waitMinutes: operations?.waitMinutes ?? 0,
    boardings: operations?.boardings ?? 0,
    poorlyServed: Object.values(operations?.poorlyServed ?? {}).reduce((sum, value) => sum + value, 0) }
}

export function combineReports(first: OperatingReport, second: OperatingReport): OperatingReport {
  return { from: first.from, to: second.to,
    totals: Object.fromEntries((Object.keys(first.totals) as (keyof Totals)[])
      .map((key) => [key, first.totals[key] + second.totals[key]])) as unknown as Totals,
    lineBoardings: counts(first.lineBoardings, second.lineBoardings, 1),
    stationBoardings: counts(first.stationBoardings, second.stationBoardings, 1),
    segments: segments(first.segments, second.segments, 1),
    alternatives: { ...emptyModes(), ...counts(first.alternatives, second.alternatives, 1) },
    waitMinutes: first.waitMinutes + second.waitMinutes, boardings: first.boardings + second.boardings,
    poorlyServed: first.poorlyServed + second.poorlyServed, estimatedDays: first.estimatedDays + second.estimatedDays }
}

export function reportDifference(before: OperatingReport, after: OperatingReport): OperatingReport {
  return { from: before.to, to: after.to, totals: totalsBetween(before.totals, after.totals),
    lineBoardings: counts(after.lineBoardings, before.lineBoardings, -1),
    stationBoardings: counts(after.stationBoardings, before.stationBoardings, -1),
    segments: segments(after.segments, before.segments, -1),
    alternatives: { ...emptyModes(), ...counts(after.alternatives, before.alternatives, -1) },
    waitMinutes: after.waitMinutes - before.waitMinutes, boardings: after.boardings - before.boardings,
    poorlyServed: after.poorlyServed - before.poorlyServed, estimatedDays: after.estimatedDays - before.estimatedDays }
}

function periodKey(game: GameState, minute: number, period: ReportPeriod) {
  const date = calendarDate({ ...game, minute })
  const year = date.getUTCFullYear()
  if (period === 'year') return String(year)
  if (period === 'quarter') return year + 'Q' + Math.floor(date.getUTCMonth() / 3)
  return dateKey(date).slice(0, period === 'day' ? 10 : 7)
}

export function rememberDay(game: GameState, record: OperatingReport) {
  const periods = { ...game.operatingBook?.periods }
  for (const period of reportPeriods) {
    const earlier = periods[period]
    periods[period] = earlier && periodKey(game, earlier.from, period) === periodKey(game, record.from, period) ?
      combineReports(earlier, record) : record
  }
  game.operatingBook = { ...game.operatingBook, periods }
}

export function operatingReport(game: GameState, period: ReportPeriod) {
  const today = dayReport(game)
  const known = game.operatingBook?.periods[period]
  return known && periodKey(game, known.from, period) === periodKey(game, game.minute, period) ?
    combineReports(known, today) : today
}
