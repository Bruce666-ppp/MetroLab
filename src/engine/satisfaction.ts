import { calendarYear, DAY } from './calendar.ts'
import { clamp } from './geometry.ts'
import { priceScale } from './hkHistory.ts'
import type { FareRider } from './fares.ts'
import type { TripPurpose } from './hongKongDemand.ts'
import type { GameState, PassengerGroup } from './types.ts'

type Clock = Pick<GameState, 'minute' | 'calendarStart'>
const income = [[1976, 1425], [1981, 2955], [2011, 20500], [2016, 25000], [2021, 27650]] as const
const sensitivities: Record<FareRider, number> = {
  resident: 1, worker: .91, lowIncome: 1.65, highIncome: .48, student: 1.6, senior: 1.35, child: 1.2,
  commuter: 1.14, visitor: .67,
}
const purchasingPower = new Map<number, number>()

export function householdIncome(clock: Clock) {
  const year = calendarYear(clock)
  const end = income.findIndex(([at]) => year <= at)
  if (end === 0) return income[0][1]
  if (end < 0) return 27650 * priceScale(clock) / priceScale({ minute: 0, calendarStart: '2021-01-01' })
  const [a, first] = income[end - 1], [b, last] = income[end]
  if (year === b) return last
  return first * (last / first) ** ((year - a) / (b - a))
}

export function fareValue(clock: Clock, rider: FareRider) {
  const year = calendarYear(clock)
  let factor = purchasingPower.get(year)
  if (factor === undefined) {
    factor = .52 / (.55 * priceScale(clock) + .45 * householdIncome(clock) / 27650)
    purchasingPower.set(year, factor)
  }
  return factor * sensitivities[rider]
}

type Mix = readonly (readonly [FareRider, number])[]
const work: Mix = [['worker', .67], ['lowIncome', .23], ['highIncome', .1]]
const household: Mix = [['resident', .61], ['lowIncome', .22], ['senior', .13], ['highIncome', .04]]
const mixes: Record<TripPurpose, Mix> = {
  work, school: [['student', .73], ['child', .27]], business: [['worker', .6], ['highIncome', .4]],
  health: [['senior', .5], ['resident', .25], ['lowIncome', .25]],
  shopping: household, leisure: household, visiting: household, crossDistrict: household,
  tourism: [['visitor', 1]], crossBorder: [['commuter', .55], ['visitor', .45]],
}
export const riderMix = (purpose: TripPurpose) => mixes[purpose]
export const railProbability = (railMinutes: number, fare: number, value: number, alternative: number, ceiling = .91) =>
  ceiling / (1 + Math.exp((railMinutes + fare * value - alternative) / 5.5))

export const satisfactionFactors = ['fare', 'affordability', 'wait', 'ride', 'crowding', 'transfer', 'access',
  'frequency', 'reliability', 'span', 'advantage'] as const
const weights = [.08, .1, .14, .06, .10, .07, .08, .07, .12, .05, .13] as const
export interface TripExperience {
  planned: number
  alternative: number
  walk: number
  wait: number
  ride: number
  crowded: number
  headway: number
  span: number
  boardings: number
}
export const startExperience = (planned: number, alternative: number, walk: number): TripExperience =>
  ({ planned, alternative, walk, wait: 0, ride: 0, crowded: 0, headway: 0, span: 0, boardings: 0 })

export interface SatisfactionSlice {
  count: number
  score: number
  factors: number[]
  minutesSaved: number
}
export interface SatisfactionBook {
  network: SatisfactionSlice
  lines: Record<string, SatisfactionSlice>
  districts: Record<string, SatisfactionSlice>
  riders: Partial<Record<FareRider, SatisfactionSlice>>
  border?: SatisfactionSlice
}
const blankSlice = (): SatisfactionSlice => ({ count: 0, score: 0, factors: satisfactionFactors.map(() => 0), minutesSaved: 0 })
const blankBook = (): SatisfactionBook => ({ network: blankSlice(), lines: {}, districts: {}, riders: {} })
export const satisfactionScore = (slice?: SatisfactionSlice) => slice && slice.count >= 20 ? slice.score / slice.count : undefined
export const serviceSpan = (first: number, last: number) => ((last - first + DAY) % DAY || DAY) / 60

export function recordSatisfaction(game: GameState, group: PassengerGroup, fare: number, count: number, completed: boolean) {
  const trip = group.experience
  const operations = game.hongKong
  if (!operations || !trip || !count) return
  const rider = group.rider ?? 'resident'
  const elapsed = game.minute - group.started
  const wait = trip.wait + (completed ? 0 : Math.max(0, game.minute - group.readyAt))
  const lost = (elapsed - trip.planned) / Math.max(5, trip.planned)
  const timeSaved = trip.alternative - elapsed
  const boardings = Math.max(1, trip.boardings)
  const values = [
    110 - fare / priceScale(game) * 3.5,
    116 - fare * fareValue(game, rider) * 7,
    110 - wait * 3,
    108 - trip.ride / Math.max(8, trip.alternative) * 32,
    100 - trip.crowded / Math.max(1, trip.ride) * 100,
    100 - Math.max(0, trip.boardings - 1) * 19,
    108 - trip.walk * 2.5,
    115 - trip.headway / boardings * 3,
    completed ? 100 - Math.max(0, lost) * 100 : 0,
    trip.boardings ? trip.span / boardings * 4.8 : 45,
    completed ? 60 + timeSaved * 3.4 : 0,
  ].map((value) => clamp(value, 0, 100))
  if (!completed) { values[2] = Math.min(20, values[2]); values[7] = Math.min(30, values[7]) }
  const score = values.reduce((sum, value, i) => sum + value * weights[i], 0)
  const book = operations.satisfaction ??= blankBook()
  const slices = [book.network, book.riders[rider] ??= blankSlice()]
  if (group.borderJourney) slices.push(book.border ??= blankSlice())
  if (group.origin) slices.push(book.districts[group.origin] ??= blankSlice())
  for (const line of group.riddenLines ?? group.legs.slice(0, 1).map((leg) => leg.lineId)) {
    slices.push(book.lines[line] ??= blankSlice())
  }
  for (const slice of slices) {
    slice.count += count
    slice.score += score * count
    if (completed) slice.minutesSaved += timeSaved * count
    values.forEach((value, i) => { slice.factors[i] += value * count })
  }
  return score
}

export function satisfactionBook(first?: SatisfactionBook, second?: SatisfactionBook, sign: 1 | -1 = 1) {
  if (!second && sign === 1) return first
  if (!first && sign === 1) return second
  const sum = (a?: SatisfactionSlice, b?: SatisfactionSlice): SatisfactionSlice => ({
    count: (a?.count ?? 0) + sign * (b?.count ?? 0), score: (a?.score ?? 0) + sign * (b?.score ?? 0),
    factors: satisfactionFactors.map((_, i) => (a?.factors[i] ?? 0) + sign * (b?.factors[i] ?? 0)),
    minutesSaved: (a?.minutesSaved ?? 0) + sign * (b?.minutesSaved ?? 0),
  })
  const merge = <K extends string>(a?: Partial<Record<K, SatisfactionSlice>>, b?: Partial<Record<K, SatisfactionSlice>>) => {
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<K>
    const result: Partial<Record<K, SatisfactionSlice>> = {}
    for (const key of keys) {
      const slice = sum(a?.[key], b?.[key])
      if (slice.count > 0) result[key] = slice
    }
    return result
  }
  return { network: sum(first?.network, second?.network), lines: merge(first?.lines, second?.lines),
    districts: merge(first?.districts, second?.districts), riders: merge(first?.riders, second?.riders),
    ...(first?.border || second?.border ? { border: sum(first?.border, second?.border) } : {}) } as SatisfactionBook
}
