import { borderMinute, borderProfile } from './borderHistory.ts'
import type { PortId } from './borderHistory.ts'
import type { GameState, PassengerGroup } from './types.ts'

export const borderDirections = ['inbound', 'outbound'] as const
export type BorderDirection = typeof borderDirections[number]
export const borderPurposes = ['tourism', 'commute', 'study', 'shopping', 'business', 'family', 'hongKong', 'airport', 'other'] as const
export type BorderPurpose = typeof borderPurposes[number]
export type BorderRegion = 'luohu' | 'futian' | 'other'
export type BorderMode = 'rail' | 'bus' | 'minibus' | 'regionalRail' | 'taxi' | 'walk'
export interface BorderJourney {
  port: PortId
  direction: BorderDirection
  purpose: BorderPurpose
  region: BorderRegion
  zone: string
  alternate: Exclude<BorderMode, 'rail'>
}
export interface BorderBatch extends BorderJourney {
  count: number
  requestedAt: number
  readyAt: number
  mode?: BorderMode
}
export interface BorderNetwork { waiting: BorderBatch[] }
export interface BorderWindow {
  requested: number
  crossed: number
  rail: number
  lost: number
  waitMinutes: number
  maxQueue: number
  fares: number
  boardingWait: number
  boardings: number
  diverted: number
  peakLoad: number
  zones: Record<string, number>
  purposes: Partial<Record<BorderPurpose, number>>
  od: Record<string, number>
  lines: Record<string, number>
  modes: Partial<Record<BorderMode, number>>
  railPurposes?: Partial<Record<BorderPurpose, number>>
}
export type BorderReport = Partial<Record<PortId, Partial<Record<BorderDirection, Record<string, BorderWindow>>>>>
type Values = Omit<BorderWindow, 'zones' | 'purposes' | 'lines' | 'modes' | 'od' | 'railPurposes'>
const fields = ['requested', 'crossed', 'rail', 'lost', 'waitMinutes', 'fares', 'boardingWait', 'boardings', 'diverted'] as const
const blankWindow = (): BorderWindow => ({ requested: 0, crossed: 0, rail: 0, lost: 0, waitMinutes: 0, maxQueue: 0,
  fares: 0, boardingWait: 0, boardings: 0, diverted: 0, peakLoad: 0, zones: {}, purposes: {}, od: {}, lines: {}, modes: {} })
export const borderFilters = ['all', 'weekday', 'weekend', 'morning', 'evening'] as const
export type BorderFilter = typeof borderFilters[number]
export const borderLayers = ['borderGateways', 'borderDemand', 'borderOD', 'borderCoverage', 'borderCongestion'] as const
export type BorderLayer = typeof borderLayers[number]
export const isBorderLayer = (layer: string): layer is BorderLayer => borderLayers.some((entry) => entry === layer)

function sections(game: GameState, trip: Pick<BorderJourney, 'port' | 'direction'>) {
  if (!game.hongKong) return []
  const book = game.hongKong.border ??= {}
  const port = book[trip.port] ??= {}
  const buckets = port[trip.direction] ??= {}
  const day = borderProfile(game).dayType === 'weekday' ? 'weekday' : 'weekend'
  const minute = borderMinute(game)
  const peak = minute >= 420 && minute < 600 ? 'morning' : minute >= 1020 && minute < 1200 ? 'evening' : undefined
  const groups = [buckets.all ??= blankWindow(), buckets[day] ??= blankWindow()]
  if (peak) groups.push(buckets[peak] ??= blankWindow())
  return groups
}

export function recordBorder(game: GameState, trip: Pick<BorderJourney, 'port' | 'direction'>, changes: Partial<Values>) {
  for (const row of sections(game, trip)) {
    for (const key of fields) row[key] += changes[key] ?? 0
    row.maxQueue = Math.max(row.maxQueue, changes.maxQueue ?? 0)
    row.peakLoad = Math.max(row.peakLoad, changes.peakLoad ?? 0)
  }
}

export function recordBorderRequest(game: GameState, trip: BorderJourney, count: number) {
  for (const row of sections(game, trip)) {
    row.requested += count
    row.zones[trip.zone] = (row.zones[trip.zone] ?? 0) + count
    row.purposes[trip.purpose] = (row.purposes[trip.purpose] ?? 0) + count
    const key = [trip.region, trip.zone, trip.purpose].join('|')
    row.od[key] = (row.od[key] ?? 0) + count
  }
}

export function recordBorderMode(game: GameState, trip: BorderJourney, mode: BorderMode, count: number, lines: string[] = []) {
  for (const row of sections(game, trip)) {
    row.modes[mode] = (row.modes[mode] ?? 0) + count
    if (mode === 'rail') {
      const purposes = row.railPurposes ??= {}
      purposes[trip.purpose] = (purposes[trip.purpose] ?? 0) + count
      for (const id of lines) row.lines[id] = (row.lines[id] ?? 0) + count
    }
  }
}

export function recordBorderBoarding(game: GameState, group: PassengerGroup, count: number, peakLoad: number) {
  if (group.borderJourney) recordBorder(game, group.borderJourney, {
    boardings: count, boardingWait: Math.max(0, game.minute - group.readyAt) * count, peakLoad,
  })
}

function sumRecord<K extends string>(first: Partial<Record<K, number>>, second: Partial<Record<K, number>>, sign: 1 | -1) {
  const amounts = { ...first }
  for (const id of Object.keys(second) as K[]) {
    const value = (amounts[id] ?? 0) + sign * (second[id] ?? 0)
    if (value) amounts[id] = value
    else delete amounts[id]
  }
  return amounts
}

export function sumBorderWindows(first: BorderWindow, second: BorderWindow, sign: 1 | -1 = 1): BorderWindow {
  const counts = Object.fromEntries(fields.map((key) => [key, first[key] + sign * second[key]]))
  return { ...counts, maxQueue: sign === 1 ? Math.max(first.maxQueue, second.maxQueue) : first.maxQueue,
    peakLoad: sign === 1 ? Math.max(first.peakLoad, second.peakLoad) : first.peakLoad,
    zones: sumRecord(first.zones, second.zones, sign), purposes: sumRecord(first.purposes, second.purposes, sign),
    od: sumRecord(first.od, second.od, sign), lines: sumRecord(first.lines, second.lines, sign),
    modes: sumRecord(first.modes, second.modes, sign), ...(first.railPurposes || second.railPurposes ?
      { railPurposes: sumRecord(first.railPurposes ?? {}, second.railPurposes ?? {}, sign) } : {}) } as BorderWindow
}

export function addBorderReport(first?: BorderReport, second?: BorderReport, sign: 1 | -1 = 1) {
  if (!first || !second) return first ?? (sign === 1 ? second : undefined)
  const result: BorderReport = { ...first }
  for (const port of Object.keys(second) as PortId[]) {
    const byDirection = result[port] = { ...result[port] }
    for (const direction of borderDirections) {
      const old = byDirection[direction]
      const next = second[port]?.[direction]
      if (!next) continue
      const windows = { ...old }
      for (const [filter, row] of Object.entries(next)) windows[filter] = sumBorderWindows(windows[filter] ?? blankWindow(), row, sign)
      byDirection[direction] = windows
    }
  }
  return result
}

export function borderTotals(report?: BorderReport, filter: BorderFilter = 'all', port?: PortId, direction?: BorderDirection) {
  let totals = blankWindow()
  for (const [id, rows] of Object.entries(report ?? {})) {
    if (port && port !== id) continue
    for (const way of direction ? [direction] : borderDirections) {
      const row = rows?.[way]?.[filter]
      if (row) totals = sumBorderWindows(totals, row)
    }
  }
  return totals
}
