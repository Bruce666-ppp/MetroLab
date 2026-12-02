import { clamp } from './geometry.ts'
import { HKD } from './hongKongConfig.ts'
import { priceScale } from './hkHistory.ts'
import { trackLength } from './track.ts'
import type { GameState, TrackSection } from './types.ts'

export const fareModes = ['flat', 'distance', 'tiered'] as const
export const fareRiders = ['resident', 'worker', 'lowIncome', 'highIncome', 'student', 'senior', 'child', 'commuter', 'visitor'] as const
export const discountRiders = ['student', 'senior', 'child'] as const
export type FareMode = typeof fareModes[number]
export type FareRider = typeof fareRiders[number]
export type Discounts = Partial<Record<typeof discountRiders[number], number>>
export type Rounding = 1 | 10 | 50 | 100

interface FareLimits { min: number; max: number; round: Rounding }
export interface FarePolicy {
  mode: FareMode
  flat: { cents: number; discounts?: Discounts }
  distance: FareLimits & { base: number; includedKm: number; perKm: number }
  tiered: FareLimits & {
    base: number
    bands: { throughKm: number | null; perKm: number }[]
    harbour: number
    airport: number
    airportLines: string[]
    surcharges: Record<string, number>
    discounts?: Discounts
  }
}

export interface FareBook { changes: { minute: number; policy: FarePolicy }[] }
export interface FarePath { km: number; harbour: boolean; lines: Record<string, number> }
export interface FareMeter { policy: number; path: FarePath }
type FareClock = Pick<GameState, 'minute' | 'calendarStart'>

export const emptyFarePath = (): FarePath => ({ km: 0, harbour: false, lines: {} })
export const activeFare = (game: Pick<GameState, 'fareBook'>) => game.fareBook?.changes.at(-1)?.policy
export const moneyRound = (hkd: number) => Math.round(hkd * 100) / 100

export function defaultFarePolicy(clock: FareClock): FarePolicy {
  const scale = priceScale(clock)
  const cents = 100 * Math.max(1, Math.round(HKD.fare * scale))
  const base = Math.round(cents * .65), rate = Math.round(70 * scale)
  const bounds = { min: 0, max: Math.max(cents, Math.round(4_800 * scale)), round: 10 as const }
  return {
    mode: 'flat',
    flat: { cents },
    distance: { base, includedKm: 2, perKm: rate, ...bounds },
    tiered: { base, bands: [{ throughKm: 3, perKm: 0 }, { throughKm: 12, perKm: rate },
      { throughKm: null, perKm: Math.round(rate * .7) }], ...bounds,
    harbour: 0, airport: 0, airportLines: [], surcharges: {} },
  }
}

export const newFareMeter = (game: Pick<GameState, 'fareBook'>): FareMeter | undefined => game.fareBook ?
  { policy: game.fareBook.changes.length - 1, path: emptyFarePath() } : undefined

export function addFareSection(path: FarePath, line: string, km: number, harbour: boolean): FarePath {
  return { km: path.km + km, harbour: path.harbour || harbour, lines: { ...path.lines, [line]: (path.lines[line] ?? 0) + km } }
}

const sectionFares = new WeakMap<TrackSection, { km: number; harbour: boolean }>()
export function fareSection(section: TrackSection) {
  const cached = sectionFares.get(section)
  if (cached) return cached
  const result = { km: trackLength(section.pieces) / 100, harbour: section.pieces.some((piece) => piece.structure === 'subsea') }
  sectionFares.set(section, result)
  return result
}

export function fareCents(policy: FarePolicy, path: FarePath, rider: FareRider = 'resident') {
  const discount = (rules?: Discounts) => rider === 'student' || rider === 'senior' || rider === 'child' ?
    1 - (rules?.[rider] ?? 0) / 100 : 1
  if (policy.mode === 'flat') return Math.round(policy.flat.cents * discount(policy.flat.discounts))
  const rule = policy[policy.mode]
  let amount = rule.base
  if (policy.mode === 'distance') {
    amount += Math.max(0, path.km - policy.distance.includedKm) * policy.distance.perKm
  } else {
    const tariff = policy.tiered
    let lower = 0
    for (const band of tariff.bands) {
      const upper = band.throughKm ?? Infinity
      amount += Math.max(0, Math.min(path.km, upper) - lower) * band.perKm
      lower = upper
    }
    if (path.harbour) amount += tariff.harbour
    if (tariff.airportLines.some((id) => Object.hasOwn(path.lines, id))) amount += tariff.airport
    for (const line of Object.keys(path.lines)) amount += tariff.surcharges[line] ?? 0
    amount *= discount(tariff.discounts)
  }
  return clamp(Math.round(amount / rule.round) * rule.round, rule.min, rule.max)
}

export function fareForMeter(game: Pick<GameState, 'fareBook'>, meter: FareMeter, rider?: FareRider) {
  const entry = game.fareBook?.changes[meter.policy]
  return entry ? fareCents(entry.policy, meter.path, rider) : undefined
}

export function representativeFare(game: GameState, fallback: number, path: FarePath = { km: 5, harbour: false, lines: {} }) {
  const policy = activeFare(game)
  return policy ? fareCents(policy, path) / 100 : fallback
}

const within = (number: number, limit: number) => Number.isFinite(number) && number >= 0 && number <= limit
const centAmount = (number: number) => Number.isInteger(number) && within(number, 100_000)
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const discountsValid = (value?: Discounts) => value === undefined || record(value) && Object.entries(value).every(([key, amount]) =>
  discountRiders.some((rider) => rider === key) && typeof amount === 'number' && within(amount, 100))
const lineId = (id: unknown) => typeof id === 'string' && /^line-\d+$/.test(id)

export function validFarePolicy(policy: FarePolicy) {
  if (!policy || !fareModes.includes(policy.mode) || !policy.flat || !policy.distance || !policy.tiered) return false
  const { flat, distance, tiered } = policy
  const limits = (value: FareLimits) => centAmount(value.min) && centAmount(value.max) && value.max >= value.min &&
    [1, 10, 50, 100].includes(value.round)
  return centAmount(flat.cents) && discountsValid(flat.discounts) && limits(distance) && limits(tiered) &&
    centAmount(distance.base) && within(distance.includedKm, 200) && centAmount(distance.perKm) &&
    centAmount(tiered.base) && centAmount(tiered.harbour) && centAmount(tiered.airport) &&
    Array.isArray(tiered.airportLines) && tiered.airportLines.every(lineId) &&
    record(tiered.surcharges) && Object.entries(tiered.surcharges).every(([id, value]) =>
      lineId(id) && typeof value === 'number' && centAmount(value)) &&
    discountsValid(tiered.discounts) && Array.isArray(tiered.bands) && tiered.bands.length > 0 && tiered.bands.length <= 8 &&
    tiered.bands.every((band, index) => band && centAmount(band.perKm) &&
      (index === tiered.bands.length - 1 ? band.throughKm === null :
        typeof band.throughKm === 'number' && within(band.throughKm, 200) && band.throughKm > (tiered.bands[index - 1]?.throughKm ?? 0)))
}

export function validFareBook(book: FareBook, now: number) {
  return !!book && Array.isArray(book.changes) && book.changes.length > 0 &&
    book.changes.every((change, index) => change && Number.isFinite(change.minute) && change.minute <= now &&
      change.minute >= (book.changes[index - 1]?.minute ?? 0) && validFarePolicy(change.policy))
}
