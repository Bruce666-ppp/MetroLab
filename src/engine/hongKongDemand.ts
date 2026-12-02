import { calendarDayType, LEGACY_EPOCH } from './calendar.ts'
import { borderRouteMarket, generateBorderDemand } from './borderDemand.ts'
import type { DayType } from './calendar.ts'
import { minuteOfDay } from './city.ts'
import { post } from './economy.ts'
import { activeFare, fareCents, fareRiders, newFareMeter } from './fares.ts'
import type { FareRider } from './fares.ts'
import { distance } from './geometry.ts'
import { ferryAccess, hongKong } from './hongKong.ts'
import { gateways, historicalProfile } from './hkHistory.ts'
import type { HistoricalProfile } from './hkHistory.ts'
import type { DistrictAccess } from './network.ts'
import { makeRoutingNetwork, routesFrom } from './routing.ts'
import type { Journey } from './routing.ts'
import { fareValue, railProbability, riderMix, startExperience } from './satisfaction.ts'
import { alternateModes } from './types.ts'
import type { AlternativeMode, GameState, PassengerGroup, Station } from './types.ts'

// TD TCS 2022, table 3.4. Trips with both endpoints in the scenario's two subregions.
export const TCS_WEEKDAY = [1_909_000, 2_393_000, 1_970_000] as const
const INTERVAL = 5
const MINUTES_PER_HOUR = 60
const choices = alternateModes
const zones = [...hongKong.zones.map((zone) => ({ ...zone, gateway: undefined })),
  ...gateways.map((gateway) => ({ ...hongKong.zones.find((zone) => zone.id === gateway.proxy)!,
    id: '@' + gateway.id, gateway }))]
const count = zones.length
const localCount = hongKong.zones.length
type DemandClock = Pick<GameState, 'minute' | 'calendarStart'>
const asClock = (clock: number | DemandClock): DemandClock => typeof clock === 'number' ? { minute: clock, calendarStart: LEGACY_EPOCH } : clock

const hourly = (base: number, peaks: Record<number, number>) => {
  const weights = Array.from({ length: 24 }, (_, h) => (h < 5 || h > 22 ? base * .14 : base) + (peaks[h] ?? 0))
  const total = weights.reduce((sum, rate) => sum + rate, 0)
  return weights.map((rate) => rate / total)
}

const templates = [
  { share: .50, weekend: .31, field: 'jobs', profile: 1,
    out: hourly(.30, { 6: 2.2, 7: 8.2, 8: 13.0, 9: 4.8, 10: 1.0, 12: .9 }),
    back: hourly(.28, { 15: 1.1, 16: 1.9, 17: 6.8, 18: 13.3, 19: 5.9, 20: 2.8, 21: 1 }) },
  { share: .12, weekend: .06, field: 'students', profile: 2,
    out: hourly(.06, { 6: .8, 7: 8.5, 8: 14, 9: 1.4, 12: .5 }),
    back: hourly(.06, { 12: .6, 13: 1, 14: 1.7, 15: 7.5, 16: 8, 17: 4.5, 18: 2.7 }) },
  { share: .23, weekend: 1.24, field: 'shops', profile: 3,
    out: hourly(.25, { 9: .7, 10: 2, 11: 2.8, 12: 3.2, 13: 3, 14: 3, 15: 3.3, 16: 3.6, 17: 4.2, 18: 4.2, 19: 2.5, 20: 1 }),
    back: hourly(.18, { 11: .7, 12: 1.5, 13: 2.4, 14: 2.8, 15: 2.9, 16: 3.2, 17: 3.7, 18: 4.5, 19: 4.0, 20: 3.8, 21: 3, 22: 1.3 }) },
  { share: .04, weekend: .66, field: 'health', profile: 4,
    out: hourly(.25, { 7: 1, 8: 2, 9: 3, 10: 4.6, 11: 3.6, 13: 3, 14: 3, 15: 3, 16: 2 }),
    back: hourly(.25, { 9: 1.8, 10: 2.5, 11: 3.6, 12: 4, 13: 1.6, 14: 2, 15: 3, 16: 3, 17: 2.5, 18: 1.2 }) },
  { share: .11, weekend: 1.38, field: 'leisure', profile: 5,
    out: hourly(.22, { 9: .9, 10: 2, 11: 2.1, 12: 2, 13: 2.1, 14: 3, 15: 3, 16: 3.2, 17: 3.6, 18: 4.4, 19: 3.1, 20: 1.7 }),
    back: hourly(.22, { 11: 1.1, 12: 1.6, 13: 2.1, 14: 2, 15: 2.4, 16: 2.8, 17: 3.4, 18: 4.1, 19: 4.3, 20: 4.3, 21: 4.2, 22: 2 }) },
] as const
const purposes = [
  { ...templates[0], share: .39, id: 'work' },
  { ...templates[1], share: .12, id: 'school' },
  { ...templates[2], share: .19, id: 'shopping' },
  { ...templates[3], share: .04, id: 'health' },
  { ...templates[4], share: .09, id: 'leisure' },
  { ...templates[4], share: .06, id: 'visiting', field: 'residents', profile: 0 },
  { ...templates[4], share: .025, id: 'tourism', field: 'visitors', weekend: 1.5 },
  { ...templates[0], share: .045, id: 'business', weekend: .21,
    out: hourly(.22, { 9: 1, 10: 2, 11: 3, 12: 1, 14: 3, 15: 2, 16: 2 }),
    back: hourly(.22, { 11: 1, 12: 2, 13: 1, 15: 2, 16: 3, 17: 2, 18: 1 }) },
  { ...templates[2], share: .04, id: 'crossDistrict', weekend: 1.08 },
  { ...templates[4], share: 0, id: 'crossBorder', field: 'visitors', weekend: 1.15 },
] as const
export type TripPurpose = typeof purposes[number]['id']
export const tripPurposes = purposes.map(({ id }) => id)
const weekendOut = hourly(.23, { 8: .5, 9: 1.8, 10: 2.8, 11: 3.7, 12: 4.4, 13: 3.9, 14: 4, 15: 4, 16: 3.4, 17: 3.1, 18: 2.9, 19: 2 })
const weekendBack = hourly(.23, { 11: .6, 12: 1.2, 13: 2.2, 14: 3.2, 15: 3.6, 16: 4.2, 17: 5, 18: 5.6, 19: 5, 20: 4.3, 21: 3.5, 22: 1.8 })

interface TripPair {
  key: string; bank: number; km: number; baseline: number; ferryWalk: number; indexed: number
  harbour: boolean; feeders: number; tram: boolean; regional: boolean; corridor: 'east' | 'central' | 'west'
}

const banks = zones.map((zone) => zone.id.startsWith('1'))
const piers = zones.map((zone) => ferryAccess(zone.center))
const pairs: TripPair[] = zones.flatMap((origin, i) => zones.map((target, j) => {
  const km = i === j ? Math.max(.55, Math.min(2.6, Math.sqrt(origin.areaKm2) * .43)) : Math.max(.42, distance(origin.center, target.center) / 100)
  const harbour = banks[i] !== banks[j]
  const feeders = (origin.gateway?.extraMinutes ?? 0) + (target.gateway?.extraMinutes ?? 0)
  const boundary = origin.gateway?.id === 'boundary' || target.gateway?.id === 'boundary'
  const bank = origin.gateway && target.gateway ? 5 : boundary ? 6 : feeders ? harbour ? 4 : 3 : harbour ? 2 : banks[i] ? 0 : 1
  const across = (origin.center.x + target.center.x) / 2
  return { key: origin.id + '>' + target.id, bank, km, harbour, feeders, baseline: 7 + km * 3.25 + (harbour ? 13 : 0) + feeders,
    ferryWalk: (piers[i] + piers[j]) / 8, indexed: i * count + j, corridor: across < 760 ? 'west' : across > 1060 ? 'east' : 'central',
    tram: !feeders && banks[i] && banks[j] && [origin, target].every((zone) => zone.center.y < 1080 && zone.center.x > 300),
    regional: Boolean(origin.gateway || target.gateway) && [origin, target].every((zone) =>
      zone.gateway || zone.center.x > 720 && zone.center.x < 1120 && zone.center.y < 740) }
}))

const controls = [...TCS_WEEKDAY, 1_350_000, 480_000, 0, 13_000]
let referenceSums: number[][] | undefined
function weightsFor(profile: HistoricalProfile) {
  const activity = profile.zones.concat(profile.gateway)
  return purposes.map((purpose) => {
    const values = new Float64Array(pairs.length)
    const bankSum = new Array<number>(controls.length).fill(0)
    for (const pair of pairs) {
      const i = Math.floor(pair.indexed / count), j = pair.indexed % count
      if (!controls[pair.bank] || (purpose.id === 'crossBorder') !== (pair.bank === 6) || purpose.id === 'crossDistrict' && i === j) continue
      const visitors = zones[i].gateway?.id === 'airport' || zones[i].gateway?.id === 'boundary' ?
        activity[i].visitors * .34 : 0
      const weight = (activity[i].residents + visitors) * activity[j][purpose.field] /
        (1 + (pair.baseline / (purpose.field === 'jobs' ? 28 : 16)) ** 2.1)
      values[pair.indexed] = weight
      bankSum[pair.bank] += weight
    }
    return { values, bankSum }
  })
}

const gravityCache = new Map<string, Float64Array[]>()
function gravityFor(profile: HistoricalProfile) {
  const cached = gravityCache.get(profile.key)
  if (cached) return cached
  if (!referenceSums) {
    const open = weightsFor(historicalProfile({ minute: 0, calendarStart: '2024-01-01' }))
    referenceSums = weightsFor(historicalProfile({ minute: 0, calendarStart: '2021-07-01' })).map(({ bankSum }, index) =>
      bankSum.map((sum, bank) => bank === 6 ? open[index].bankSum[bank] : sum))
  }
  const gravity = weightsFor(profile).map(({ values, bankSum }, index) => {
    const purpose = purposes[index]
    const cohort = purpose.id === 'school' ? .7 + .3 * profile.age.child / .109 :
      purpose.id === 'health' ? .8 + .2 * profile.age.senior / .1958 :
      purpose.id === 'work' ? profile.age.workingAge / .6952 : purpose.id === 'business' ? profile.labour : 1
    const factors = bankSum.map((sum, bank) => {
      if (!sum) return 0
      const ratio = sum / (referenceSums![index][bank] || sum)
      const era = profile.year >= 2021 ? 1 : Math.min(1, .64 + (profile.year - 1979) * .009)
      const share = bank === 6 ? 1 : purpose.share
      return .5 * controls[bank] * share * era * (bank === 6 ? ratio : Math.sqrt(ratio)) * cohort * profile.activeTravel / sum
    })
    for (const pair of pairs) values[pair.indexed] *= factors[pair.bank]
    return values
  })
  if (gravityCache.size >= 4) gravityCache.delete(gravityCache.keys().next().value!)
  gravityCache.set(profile.key, gravity)
  return gravity
}

const weekdayPeaks = [8, 18].map((h) => purposes.reduce((sum, purpose) => sum + purpose.share * (purpose.out[h] + purpose.back[h]) / 2, 0))
const weekdayControl = (hour: number) => hour === 8 ? .13 / weekdayPeaks[0] : hour === 18 ? .14 / weekdayPeaks[1] :
  .73 / (1 - weekdayPeaks[0] - weekdayPeaks[1])

function hourWeights(hour: number, dayType: DayType) {
  const weekend = dayType !== 'weekday'
  const factor = weekend ? 1 : weekdayControl(hour)
  return purposes.map((purpose) => {
    const rate = INTERVAL / MINUTES_PER_HOUR * (weekend ? purpose.weekend : 1) *
      (dayType === 'holiday' ? purpose.id === 'work' || purpose.id === 'school' ? .45 : 1.06 : 1)
    return [factor * rate * (weekend ? weekendOut : purpose.out)[hour], factor * rate * (weekend ? weekendBack : purpose.back)[hour]]
  })
}
const timeWeights = (clock: DemandClock) => hourWeights(Math.floor(minuteOfDay(clock.minute) / 60), calendarDayType(clock, true))

function expectedPair(i: number, j: number, rates: number[][], gravity: Float64Array[], purposeIndex = -1) {
  const outgoing = i * count + j
  const incoming = j * count + i
  const trips = (purpose: number) => gravity[purpose][outgoing] * rates[purpose][0] + gravity[purpose][incoming] * rates[purpose][1]
  return purposeIndex < 0 ? purposes.reduce((sum, _, purpose) => sum + trips(purpose), 0) : trips(purposeIndex)
}

export function demandDirections(id: string, time: number | DemandClock, purpose?: TripPurpose) {
  const origin = zones.findIndex((zone) => zone.id === id)
  if (origin < 0) return { total: 0, destinations: [] as { id: string; trips: number; point: { x: number; y: number }; mode?: AlternativeMode; cost?: number }[] }
  const clock = asClock(time), profile = historicalProfile(clock), gravity = gravityFor(profile), rates = timeWeights(clock)
  const other = alternativesFor(clock, profile, isPeak(clock))
  const purposeIndex = purposes.findIndex((entry) => entry.id === purpose)
  const links = zones.slice(0, typeof time === 'number' ? localCount : count).map((zone, j) => {
    const { mode, cost } = other(origin * count + j)
    return { id: zone.id, trips: expectedPair(origin, j, rates, gravity, purposeIndex), point: zone.center, mode, cost }
  })
  return { total: Math.round(links.reduce((sum, link) => sum + link.trips, 0)),
    destinations: links.filter((link) => link.id !== id && link.trips >= 1).sort((a, b) => b.trips - a.trips).slice(0, 5) }
}

const flowCache = new Map<string, Float64Array>()
function demandFor(clock: DemandClock, profile: HistoricalProfile, rates: number[][], gravity: Float64Array[]) {
  const key = profile.key + ':' + calendarDayType(clock, true) + ':' + Math.floor(minuteOfDay(clock.minute) / 60)
  const cached = flowCache.get(key)
  if (cached) return cached
  const flow = Float64Array.from(pairs, (pair) => expectedPair(Math.floor(pair.indexed / count), pair.indexed % count, rates, gravity))
  if (flowCache.size >= 72) flowCache.delete(flowCache.keys().next().value!)
  flowCache.set(key, flow)
  return flow
}

export function demandSurface(time: number | DemandClock) {
  const clock = asClock(time), profile = historicalProfile(clock)
  const flow = demandFor(clock, profile, timeWeights(clock), gravityFor(profile))
  const last = typeof time === 'number' ? localCount : count
  return hongKong.zones.map((_, i) => flow.subarray(i * count, i * count + last).reduce((sum, value) => sum + value, 0))
}

export function activityPopulation(id: string, day: number | DemandClock, hour: number) {
  const index = zones.findIndex((zone) => zone.id === id)
  if (index < 0) return 0
  const clock = asClock(day), profile = historicalProfile(clock), gravity = gravityFor(profile)
  const weekend = calendarDayType(clock, true) !== 'weekday'
  return Math.max(0, Math.round(purposes.reduce((present, purpose, p) => {
    const out = weekend ? weekendOut : purpose.out
    const back = weekend ? weekendBack : purpose.back
    let absent = 0
    let net = 0
    for (let h = 0; h < hour; h++) absent += out[h] - back[h]
    for (let j = 0; j < count; j++) net += gravity[p][j * count + index] - gravity[p][index * count + j]
    return present + net * absent * (weekend ? purpose.weekend : 1)
  }, profile.zones[index]?.residents ?? profile.gateway[index - localCount]?.residents ?? 0)))
}

function accessibleStops(access: Record<string, DistrictAccess>, profile: HistoricalProfile) {
  return zones.map((zone) => {
    if (!zone.gateway) return access[zone.id]?.choices ?? []
    const proxy = access[zone.gateway.proxy]?.choices ?? []
    const feeder = zone.gateway.extraMinutes * (profile.electrified && zone.gateway.group === 'east' ? .8 : 1)
    return proxy.map((choice) => ({ ...choice, minutes: choice.minutes.map((time) => time + feeder),
      shares: choice.shares.map((share) => share * .42) }))
  })
}

export const demandWindows = ['morning', 'midday', 'evening', 'night', 'weekend'] as const
export type DemandWindow = typeof demandWindows[number]
export interface RouteDemand {
  forward: number
  reverse: number
  trips: number
  revenue: number
}

// Estimate the busiest segment in each direction in one representative hour.
// This forecast can be computed before any vehicles or actual station queues exist.
export function forecastRouteDemand(clock: DemandClock, access: Record<string, DistrictAccess>, stops: readonly string[],
  elapsed: readonly number[], fare: number | ((from: number, to: number, wraps: boolean, rider: FareRider) => number),
  headway: number, loopMinutes = 0, stations?: Station[]): Record<DemandWindow, RouteDemand> {
  const hours = [8, 13, 18, 22, 14]
  const profile = historicalProfile(clock), gravity = gravityFor(profile)
  const stopIndex = new Map(stops.map((id, index) => [id, index]))
  const markets = accessibleStops(access, profile).flatMap((choices, zone) => {
    const stations = choices.flatMap((choice) => {
      const index = stopIndex.get(choice.stationId)
      return index === undefined ? [] : [{ ...choice, index }]
    })
    return stations.length ? [{ zone, stations }] : []
  })
  const values = Object.fromEntries(fareRiders.map((rider) => [rider, fareValue(clock, rider)])) as Record<FareRider, number>
  const tariffs = new Map<string, number>()
  const priceOf = (a: number, b: number, wraps: boolean, rider: FareRider) => {
    const key = a + ':' + b + ':' + rider
    let price = tariffs.get(key)
    if (price === undefined) {
      price = typeof fare === 'number' ? fare : fare(a, b, wraps, rider)
      tariffs.set(key, price)
    }
    return price
  }
  return Object.fromEntries(demandWindows.map((period, band) => {
    const rates = hourWeights(hours[band], period === 'weekend' ? 'weekend' : 'weekday')
    const alternatives = alternativesFor(clock, profile, period === 'morning' || period === 'evening')
    const forward = new Float64Array(stops.length + 1), reverse = new Float64Array(stops.length + 1)
    let trips = 0, revenue = 0
    const addTrips = (from: number, to: number, wraps: boolean, hourly: number) => {
      trips += hourly
      const low = Math.min(from, to), high = Math.max(from, to)
      const segment = (from < to) !== wraps ? forward : reverse
      if (wraps) {
        segment[0] += hourly
        segment[low] -= hourly
        segment[high] += hourly
        segment[stops.length] -= hourly
      } else {
        segment[low] += hourly
        segment[high] -= hourly
      }
    }
    for (const origin of markets) for (const target of markets) {
      const pair = origin.zone * count + target.zone, incoming = target.zone * count + origin.zone
      for (const from of origin.stations) for (const to of target.stations) {
        if (from.index === to.index) continue
        const length = Math.abs(elapsed[from.index] - elapsed[to.index])
        const wraps = loopMinutes > 0 && loopMinutes - length < length
        const journey = (wraps ? loopMinutes - length : length) + headway / 2
        let passengers = 0
        for (const [i, { profile: field, id }] of purposes.entries()) {
          const out = gravity[i][pair] * rates[i][0] * from.shares[0] * to.shares[field]
          const back = gravity[i][incoming] * rates[i][1] * from.shares[field] * to.shares[0]
          if (!out && !back) continue
          for (const [rider, share] of riderMix(id)) {
            const price = priceOf(from.index, to.index, wraps, rider)
            const competitor = alternatives(pair, rider).cost
            const riders = share * (out * railProbability(journey + from.minutes[0] + to.minutes[field], price, values[rider], competitor) +
              back * railProbability(journey + from.minutes[field] + to.minutes[0], price, values[rider], competitor))
            passengers += riders
            revenue += riders * price * (MINUTES_PER_HOUR / INTERVAL)
          }
        }
        addTrips(from.index, to.index, wraps, passengers * (MINUTES_PER_HOUR / INTERVAL))
      }
    }
    if (stations) for (const flow of borderRouteMarket(clock, hours[band], stops, elapsed, headway, loopMinutes, priceOf, stations, access)) {
      addTrips(flow.from, flow.to, flow.wraps, flow.trips)
      revenue += flow.fares
    }
    const busiest = (segments: Float64Array) => {
      let peak = 0, running = 0
      for (const delta of segments) { running += delta; peak = Math.max(peak, running) }
      return Math.round(peak)
    }
    return [period, { forward: busiest(forward), reverse: busiest(reverse), trips: Math.round(trips), revenue }]
  })) as Record<DemandWindow, RouteDemand>
}

function alternative(pair: TripPair, peak: boolean, profile: HistoricalProfile, value: number) {
  const directTunnel = pair.corridor === 'east' && profile.eastRoad || pair.corridor === 'west' && profile.westRoad
  const roadRelief = pair.harbour ? directTunnel ? 5 : profile.eastRoad ? 1 : 0 : 0
  const walk = pair.harbour || pair.feeders || pair.km > 3.8 ? Infinity : 3 + pair.km * 15.2
  const bus = pair.baseline + (peak ? 5 : 1) - roadRelief
  const minibus = pair.harbour || pair.feeders > 25 ? Infinity : 9 + pair.km * 2.8 + pair.feeders + (peak ? 6 : 2)
  const tram = pair.tram ? 9 + pair.km * 5.1 : Infinity
  const ferry = !pair.harbour ? Infinity : 19 + 1.8 * pair.km + pair.ferryWalk + pair.feeders
  const car = 12 + pair.km * 1.85 + pair.feeders * .72 + (peak ? 9 : 2) + (pair.harbour ? 12 : 0) +
    (profile.year < 1990 ? 15 : 9) - roadRelief
  const regionalRail = pair.bank === 6 && profile.expressBoundary ? 20 + pair.km * 1.5 :
    pair.regional ? 19 + pair.km * 1.6 + pair.feeders * (profile.electrified ? .68 : .9) +
    (profile.electrified ? 1 : 8) : Infinity
  const times = [walk, bus, minibus, tram, ferry, car, regionalRail]
  const fares = [0, pair.harbour ? 15 : 7, 10, 3, 7, 18, 9]
  const costs = times.map((minutes, index) => minutes + value * fares[index] * profile.prices)
  const best = Math.min(...costs)
  const weights = costs.map((cost) => Math.exp((best - cost) / 6.8))
  const total = weights.reduce((sum, value) => sum + value, 0)
  let cumulative = 0
  const preferred = costs.indexOf(best)
  return { mode: choices[preferred], minutes: times[preferred], cost: best - Math.log(total) * 2.3,
    cumulative: weights.map((value) => cumulative += value / total) }
}

export function demandPeriod(time: number | DemandClock) {
  const clock = asClock(time), minute = clock.minute
  const hour = minuteOfDay(minute) / 60
  if (hour < 5 || hour >= 23) return 'night'
  if (calendarDayType(clock, true) === 'weekday') {
    if (hour >= 7 && hour < 10) return 'morning'
    if (hour >= 17 && hour < 20) return 'evening'
  }
  return 'offPeak'
}

export function isPeak(time: number | DemandClock) {
  const period = demandPeriod(time)
  return period === 'morning' || period === 'evening'
}

export function retainAlternative(game: GameState, count: number, mode: AlternativeMode = 'bus', failedOrigin?: string) {
  if (game.hongKong) {
    game.hongKong.alternatives[mode] = (game.hongKong.alternatives[mode] ?? 0) + count
    if (failedOrigin) {
      const pressure = game.hongKong.poorlyServed ??= {}
      pressure[failedOrigin] = (pressure[failedOrigin] ?? 0) + count
    }
  }
  post(game, 'unmet', count)
}

function rounded(game: GameState, key: string, value: number, maximum = Infinity) {
  const expected = value + (game.carry[key] ?? 0)
  const realized = Math.min(maximum, Math.floor(expected))
  game.carry[key] = Math.min(1, Math.max(0, expected - realized))
  return realized
}

export function generateHongKongDemand(game: GameState, access: Record<string, DistrictAccess>, admit: (game: GameState, id: string, group: PassengerGroup) => number) {
  const profile = historicalProfile(game), rates = timeWeights(game), gravity = gravityFor(profile)
  const flow = demandFor(game, profile, rates, gravity)
  const stops = accessibleStops(access, profile)
  const network = stops.some((stop) => stop.length) ? makeRoutingNetwork(game) : undefined
  const plans = new Map<string, ReturnType<typeof routesFrom>>()
  const paths = new Map<string, Journey | undefined>()
  const getPath = (from: string, to: string) => {
    const key = from + '>' + to
    if (paths.has(key)) return paths.get(key)
    if (!network) return
    const plan = plans.get(from) ?? routesFrom(network, [{ stationId: from, minutes: 0 }])
    plans.set(from, plan)
    const path = plan([{ stationId: to, minutes: 0 }])
    paths.set(key, path)
    return path
  }
  if (network) for (const [station, queue] of Object.entries(game.queues)) {
    for (const group of queue) {
      if (!group.boardingDenied || group.readyAt > game.minute || (group.reconsiderAfter ?? Infinity) > game.minute) continue
      group.reconsiderAfter = game.minute + 10
      const target = group.legs.at(-1)?.alight
      const journey = target && getPath(station, target)
      if (!journey) continue
      const prior = group.legs[0], replacement = journey.legs[0]
      if (prior.lineId === replacement.lineId && prior.routeId === replacement.routeId && prior.direction === replacement.direction) continue
      const tickets = new Map((group.tickets ?? []).filter((ticket) => group.riddenLines?.includes(ticket.lineId))
        .map((ticket) => [ticket.lineId, ticket]))
      for (const ticket of journey.tickets) if (!tickets.has(ticket.lineId)) tickets.set(ticket.lineId, ticket)
      if (!game.fareBook || group.fareMeter) group.tickets = [...tickets.values()]
      group.legs = journey.legs
    }
  }
  const newQueue = new Map<string, PassengerGroup>()
  const peak = isPeak(game)
  const alternatives = alternativesFor(game, profile, peak)
  const policy = activeFare(game)
  const valueOfMoney = Object.fromEntries(fareRiders.map((rider) => [rider, fareValue(game, rider)])) as Record<FareRider, number>
  const operations = game.hongKong!
  const pressure = operations.poorlyServed ??= {}
  const roundAlternatives = (amount: number, other: ReturnType<typeof alternative>, phase: number) => {
    let prior = 0
    for (const [index, mode] of choices.entries()) {
      const assigned = index === choices.length - 1 ? amount : Math.floor(amount * other.cumulative[index] + phase)
      operations.alternatives[mode] = (operations.alternatives[mode] ?? 0) + assigned - prior
      prior = assigned
    }
    post(game, 'unmet', amount)
  }
  for (let i = 0; i < count; i++) {
    const from = stops[i]
    let leaving = 0
    for (let j = 0; j < count; j++) {
      const pair = pairs[i * count + j]
      const expected = flow[pair.indexed]
      if (!expected) continue
      const trips = rounded(game, pair.key, expected)
      if (!trips) continue
      leaving += trips
      post(game, 'demand', trips)
      game.hongKong!.od[pair.key] = (game.hongKong!.od[pair.key] ?? 0) + trips
      const other = alternatives(pair.indexed)
      const to = stops[j]
      const phase = ((pair.indexed + game.minute / INTERVAL * 17) % 101) / 101
      if (!from.length || !to.length) {
        roundAlternatives(trips, other, phase)
        if (other.cost > 45) pressure[zones[i].id] = (pressure[zones[i].id] ?? 0) + trips
        continue
      }
      const candidates: { value: number; journey: Journey; access: number; egress: number; rider: FareRider }[] = []
      for (const board of from) for (const alight of to) {
        if (board.stationId === alight.stationId) continue
        const path = getPath(board.stationId, alight.stationId)
        if (!path) continue
        const fares = new Map<FareRider, number>()
        const legacyFare = path.tickets.reduce((sum, ticket) => sum + ticket.fare, 0)
        for (const [p, purpose] of purposes.entries()) {
          const field = purpose.profile
          const weights = [gravity[p][pair.indexed] * rates[p][0], gravity[p][j * count + i] * rates[p][1]]
          for (const [direction, share] of weights.entries()) {
            const origin = direction ? field : 0
            const target = direction ? 0 : field
            const access = board.minutes[origin], egress = alight.minutes[target]
            const served = board.shares[origin] * alight.shares[target]
            if (served <= 0 || share <= 0) continue
            for (const [rider, fraction] of riderMix(purpose.id)) {
              let fare = fares.get(rider)
              if (fare === undefined) {
                fare = policy && path.farePath ? fareCents(policy, path.farePath, rider) / 100 : legacyFare
                fares.set(rider, fare)
              }
              const competitor = alternatives(pair.indexed, rider)
              const probability = railProbability(path.minutes + access + egress, fare, valueOfMoney[rider], competitor.cost)
              const value = share / expected * served * fraction * probability
              if (value > 0.000002) candidates.push({ value, journey: path, access, egress, rider })
            }
          }
        }
      }
      const eligible = candidates.reduce((sum, option) => sum + option.value, 0)
      const rail = eligible ? rounded(game, 'rail:' + pair.key, trips * eligible, trips) : 0
      // Allocate the integer batch once, even when several stations cover the same district.
      const allocations = rail ? candidates.map((option, k) =>
        ({ k, passengers: Math.floor(rail * option.value / eligible), remainder: (rail * option.value / eligible) % 1 })) : []
      const short = rail - allocations.reduce((sum, option) => sum + option.passengers, 0)
      allocations.sort((a, b) => b.remainder - a.remainder).slice(0, short).forEach((option) => option.passengers++)
      for (const { k, passengers } of allocations) {
        if (!passengers) continue
        const option = candidates[k]
        const walk = Math.round(option.access * 2) / 2, egress = Math.round(option.egress * 2) / 2
        const { rider, journey } = option
        const competitor = alternatives(pair.indexed, rider)
        const alternativeMinutes = competitor.minutes
        const key = JSON.stringify([journey.legs, walk, egress, competitor.mode, Math.round(alternativeMinutes / 3), zones[i].id, rider])
        const existing = newQueue.get(key)
        if (existing) existing.count += passengers
        else {
          const fareMeter = newFareMeter(game)
          newQueue.set(key, { count: passengers, started: game.minute, readyAt: game.minute + walk, egress,
            legs: journey.legs, tickets: journey.tickets, alternative: competitor.mode, origin: zones[i].id, rider,
            experience: startExperience(journey.minutes + walk + egress, alternativeMinutes, walk + egress),
            ...(fareMeter ? { fareMeter } : {}) })
        }
      }
      const notRail = trips - rail
      if (notRail) {
        roundAlternatives(notRail, other, phase)
        if (other.cost > 45) pressure[zones[i].id] = (pressure[zones[i].id] ?? 0) + notRail
      }
    }
    game.districtDemand[zones[i].id] = leaving
  }
  for (const group of newQueue.values()) admit(game, group.legs[0].board, group)
  generateBorderDemand(game, access, getPath, admit)
}

type Alternative = ReturnType<typeof alternative>
type AlternativeLookup = (index: number, rider?: FareRider) => Alternative
const alternateCache = new Map<string, AlternativeLookup>()
function alternativesFor(clock: DemandClock, profile: HistoricalProfile, peak: boolean) {
  const key = profile.key + ':' + peak
  const cached = alternateCache.get(key)
  if (cached) return cached
  const values = Object.fromEntries(fareRiders.map((rider) => [rider, fareValue(clock, rider)])) as Record<FareRider, number>
  const modes: Partial<Record<FareRider, (Alternative | undefined)[]>> = {}
  const result: AlternativeLookup = (index, rider = 'resident') => {
    const byPair = modes[rider] ??= new Array(pairs.length)
    return byPair[index] ??= alternative(pairs[index], peak, profile, values[rider])
  }
  if (alternateCache.size >= 4) alternateCache.delete(alternateCache.keys().next().value!)
  alternateCache.set(key, result)
  return result
}
