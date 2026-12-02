import { calendarDate, DAY, dateKey } from './calendar.ts'
import { addBorderReport } from './borderAccounts.ts'
import { finishBorderChallenges } from './borderChallenges.ts'
import { blankTotals } from './economy.ts'
import { observeProjects } from './projects.ts'
import { satisfactionBook } from './satisfaction.ts'
import { alternateModes } from './types.ts'
import type { AlternativeMode, GameState, LineReport, OperatingReport, ReportPeriod, SegmentActivity, Totals } from './types.ts'

export const reportPeriods = ['day', 'month', 'quarter', 'year'] as const
export const emptyModes = () => Object.fromEntries(alternateModes.map((mode) => [mode, 0])) as Record<AlternativeMode, number>

export function totalsBetween(before: Totals, after: Totals) {
  return Object.fromEntries((Object.keys(blankTotals()) as (keyof Totals)[]).map((key) =>
    [key, (after[key] ?? 0) - (before[key] ?? 0)])) as unknown as Totals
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

export const expenseCategories = ['energy', 'crew', 'vehicleMaintenance', 'railMaintenance', 'stationCosts'] as const
export const lineReportValues = ['boarded', 'fares', 'expenses', 'departures', 'arrivals', 'peak', 'localArrivals',
  'crossBorderArrivals', ...expenseCategories] as const
function lineAccounts(first: OperatingReport['lines'], second: OperatingReport['lines'], sign: 1 | -1) {
  const result = { ...first }
  for (const [id, row] of Object.entries(second ?? {})) {
    const prior = result[id]
    const amounts = Object.fromEntries(lineReportValues.map((key) => [key, (prior?.[key] ?? 0) + sign * (row[key] ?? 0)]))
    result[id] = { ...amounts, load: sign === 1 ? Math.max(prior?.load ?? 0, row.load ?? 0) : prior?.load ?? 0 } as LineReport
  }
  return result
}

function stationAccounts(first: OperatingReport['stationTotals'], second: OperatingReport['stationTotals'], sign: 1 | -1) {
  return { entries: (first?.entries ?? 0) + sign * (second?.entries ?? 0), exits: (first?.exits ?? 0) + sign * (second?.exits ?? 0),
    denials: (first?.denials ?? 0) + sign * (second?.denials ?? 0) }
}

export function dayReport(game: GameState, end = game.minute): OperatingReport {
  const operations = game.hongKong
  const lineRows: [string, LineReport][] = Object.entries(operations?.lineActivity ?? {}).map(([id, row]) =>
    [id, { ...Object.fromEntries(lineReportValues.map((key) => [key, row[key] ?? 0])), load: row.load } as LineReport])
  const stationTotals = Object.values(game.stationActivity).reduce((total, station) => ({
    entries: total.entries + (station.entered ?? 0), exits: total.exits + (station.exited ?? 0),
    denials: total.denials + (station.boardingDenied ?? 0),
  }), { entries: 0, exits: 0, denials: 0 })
  return { ...emptyReport(Math.floor(game.minute / DAY) * DAY, end), totals: { ...game.today },
    lineBoardings: Object.fromEntries(Object.entries(operations?.lineActivity ?? {}).filter(([, activity]) => activity.boarded > 0)
      .map(([id, activity]) => [id, activity.boarded])),
    stationBoardings: Object.fromEntries(Object.entries(game.stationActivity).filter(([, activity]) => activity.boarded > 0)
      .map(([id, activity]) => [id, activity.boarded])),
    segments: Object.fromEntries(Object.entries(operations?.segments ?? {}).map(([id, activity]) => [id, { ...activity }])),
    alternatives: { ...emptyModes(), ...operations?.alternatives }, waitMinutes: operations?.waitMinutes ?? 0,
    boardings: operations?.boardings ?? 0,
    lines: Object.fromEntries(lineRows), stationTotals,
    ...(operations?.satisfaction ? { satisfaction: operations.satisfaction } : {}),
    ...(operations?.border ? { border: operations.border } : {}),
    ...(operations?.extent ? { extent: { ...operations.extent } } : {}),
    poorlyServed: Object.values(operations?.poorlyServed ?? {}).reduce((sum, value) => sum + value, 0) }
}

export function combineReports(first: OperatingReport, second: OperatingReport): OperatingReport {
  const satisfaction = satisfactionBook(first.satisfaction, second.satisfaction)
  const border = addBorderReport(first.border, second.border)
  return { from: first.from, to: second.to,
    totals: Object.fromEntries((Object.keys(blankTotals()) as (keyof Totals)[])
      .map((key) => [key, (first.totals[key] ?? 0) + (second.totals[key] ?? 0)])) as unknown as Totals,
    lineBoardings: counts(first.lineBoardings, second.lineBoardings, 1),
    stationBoardings: counts(first.stationBoardings, second.stationBoardings, 1),
    segments: segments(first.segments, second.segments, 1),
    alternatives: { ...emptyModes(), ...counts(first.alternatives, second.alternatives, 1) },
    lines: lineAccounts(first.lines, second.lines, 1), stationTotals: stationAccounts(first.stationTotals, second.stationTotals, 1),
    ...(satisfaction ? { satisfaction } : {}),
    ...(border ? { border } : {}),
    ...(first.extent || second.extent ? { extent: {
      population: second.extent?.population ?? first.extent!.population,
      coveredPopulation: Math.max(first.extent?.coveredPopulation ?? 0, second.extent?.coveredPopulation ?? 0),
      coveredJobs: Math.max(first.extent?.coveredJobs ?? 0, second.extent?.coveredJobs ?? 0),
      fleet: Math.max(first.extent?.fleet ?? 0, second.extent?.fleet ?? 0),
    } } : {}),
    waitMinutes: first.waitMinutes + second.waitMinutes, boardings: first.boardings + second.boardings,
    poorlyServed: first.poorlyServed + second.poorlyServed, estimatedDays: first.estimatedDays + second.estimatedDays }
}

export function reportDifference(before: OperatingReport, after: OperatingReport): OperatingReport {
  const satisfaction = after.satisfaction && satisfactionBook(after.satisfaction, before.satisfaction, -1)
  const border = after.border && addBorderReport(after.border, before.border, -1)
  return { from: before.to, to: after.to, totals: totalsBetween(before.totals, after.totals),
    lineBoardings: counts(after.lineBoardings, before.lineBoardings, -1),
    stationBoardings: counts(after.stationBoardings, before.stationBoardings, -1),
    segments: segments(after.segments, before.segments, -1),
    alternatives: { ...emptyModes(), ...counts(after.alternatives, before.alternatives, -1) },
    lines: lineAccounts(after.lines, before.lines, -1), stationTotals: stationAccounts(after.stationTotals, before.stationTotals, -1),
    ...(satisfaction ? { satisfaction } : {}),
    ...(border ? { border } : {}),
    ...(after.extent ? { extent: after.extent } : {}),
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
  observeProjects(game, record)
  const periods = { ...game.operatingBook?.periods }
  const previous = { ...game.operatingBook?.previous }
  for (const period of reportPeriods) {
    const earlier = periods[period]
    if (earlier && periodKey(game, earlier.from, period) === periodKey(game, record.from, period)) {
      periods[period] = combineReports(earlier, record)
    } else {
      if (earlier) previous[period] = earlier
      periods[period] = record
    }
  }
  const rated = record.satisfaction?.network
  const satisfactionDays = rated ? [...(game.operatingBook?.satisfactionDays ?? []).slice(-29),
    { minute: record.from, count: rated.count, score: rated.score }] : game.operatingBook?.satisfactionDays
  game.operatingBook = { ...game.operatingBook, periods, previous, ...(satisfactionDays ? { satisfactionDays } : {}) }
  finishBorderChallenges(game, periods.month ?? record)
}

export function operatingReport(game: GameState, period: ReportPeriod) {
  const today = dayReport(game)
  const known = game.operatingBook?.periods[period]
  return known && periodKey(game, known.from, period) === periodKey(game, game.minute, period) ?
    combineReports(known, today) : today
}

export function previousOperatingReport(game: GameState, period: ReportPeriod) {
  const latest = game.operatingBook?.periods[period]
  return latest && periodKey(game, latest.from, period) !== periodKey(game, game.minute, period) ? latest : game.operatingBook?.previous?.[period]
}
