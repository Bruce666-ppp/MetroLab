import { borderDirections, borderPurposes, recordBorder, recordBorderMode, recordBorderRequest } from './borderAccounts.ts'
import type { BorderBatch, BorderDirection, BorderJourney, BorderMode, BorderPurpose } from './borderAccounts.ts'
import { borderGateways, borderMinute, borderProfile, portOpen } from './borderHistory.ts'
import type { BorderPort, GatewayId } from './borderHistory.ts'
import { DAY } from './calendar.ts'
import { post } from './economy.ts'
import { activeFare, fareCents, newFareMeter } from './fares.ts'
import type { FareRider } from './fares.ts'
import { distance } from './geometry.ts'
import { gateways, historicalProfile, priceScale } from './hkHistory.ts'
import { hongKong, walkCells, walkingMinutes } from './hongKong.ts'
import type { AccessLink, DistrictAccess } from './network.ts'
import type { Journey } from './routing.ts'
import { fareValue, railProbability, startExperience } from './satisfaction.ts'
import type { AlternativeMode, GameState, PassengerGroup, Station } from './types.ts'

type Clock = Pick<GameState, 'minute' | 'calendarStart'>
const interval = 5
const maxPortWait = 65
const maxWalk = 78
const centers = new Map(hongKong.zones.map((zone) => [zone.id, zone]))
const feeders = Object.fromEntries(borderGateways.map((gate) => [gate.id, walkCells(gate.feeder, 2)]))
const gatewayByPort = (port: BorderPort) => borderGateways.find((gate) => gate.id === port.gateway)!

export function borderWalk(station: Pick<Station, 'position' | 'level'>, id: GatewayId) {
  const gate = borderGateways.find((entry) => entry.id === id)!
  const direct = distance(station.position, gate.feeder)
  if (direct > maxWalk) return Infinity
  if (direct < 2) return direct
  const walk = walkCells(station.position, station.level)
  let length = Infinity
  for (const [cell, access] of feeders[id]) {
    if (access <= 26) length = Math.min(length, access + (walk.get(cell) ?? Infinity))
  }
  return length <= maxWalk ? length : Infinity
}

const connectorCache = new WeakMap<Record<string, DistrictAccess>, Map<GatewayId, AccessLink[]>>()
export function borderConnections(stations: Station[], access: Record<string, DistrictAccess>) {
  const known = connectorCache.get(access)
  if (known) return known
  const reachable = new Set(Object.values(access).flatMap((value) => value.links.map(({ stationId }) => stationId)))
  const links = new Map(borderGateways.map((gate) => [gate.id, stations.flatMap((station) => {
    if (!reachable.has(station.id)) return []
    const walk = borderWalk(station, gate.id)
    return Number.isFinite(walk) ? [{ stationId: station.id, minutes: walkingMinutes(walk) }] : []
  }).sort((a, b) => a.minutes - b.minutes).slice(0, 3)]))
  connectorCache.set(access, links)
  return links
}

interface Purpose {
  share: number
  weekday: number
  departure: readonly [number, number]
  stay: number
  activity: number
  rider: FareRider
}
const purposes: Record<BorderPurpose, Purpose> = {
  tourism: { share: .19, weekday: .82, departure: [10.5, 2.8], stay: 535, activity: 5, rider: 'visitor' },
  commute: { share: .19, weekday: 1.45, departure: [7.4, 1.3], stay: 612, activity: 1, rider: 'commuter' },
  study: { share: .055, weekday: 1.48, departure: [7.1, .75], stay: 550, activity: 2, rider: 'student' },
  shopping: { share: .155, weekday: .85, departure: [11.4, 2.4], stay: 320, activity: 3, rider: 'visitor' },
  business: { share: .09, weekday: 1.29, departure: [9.5, 2], stay: 490, activity: 1, rider: 'highIncome' },
  family: { share: .105, weekday: .85, departure: [11.7, 3.2], stay: 450, activity: 0, rider: 'resident' },
  hongKong: { share: .135, weekday: .92, departure: [10.3, 3.6], stay: 510, activity: 0, rider: 'resident' },
  airport: { share: .033, weekday: .98, departure: [10, 4.1], stay: 4230, activity: 1, rider: 'visitor' },
  other: { share: .047, weekday: 1, departure: [12, 4], stay: 390, activity: 0, rider: 'lowIncome' },
}
interface Target { id: string; proxy: string; point: { x: number; y: number }; extra: number; share: number }
interface Market { port: BorderPort; purpose: BorderPurpose; share: number; targets: Target[]; inbound: number[]; outbound: number[] }
const localActivity = ['residents', 'jobs', 'students', 'shops', 'health', 'visitors'] as const

function targetWeights(clock: Clock, port: BorderPort, purpose: BorderPurpose): Target[] {
  const history = historicalProfile(clock)
  const gate = gatewayByPort(port)
  const make = (id: string, proxy: string, extra: number, value: number) => {
    const point = centers.get(proxy)!.center
    const weight = Math.max(0, value) / (1 + (distance(gate.feeder, point) / 640 + extra / 22) ** 1.25)
    return { id, proxy, point, extra, share: weight }
  }
  if (purpose === 'airport') return [{ ...make(history.airportWest ? '@airport' : '286', history.airportWest ? '251S' : '286',
    history.airportWest ? 28 : 0, 1), share: 1 }]
  const field = localActivity[purposes[purpose].activity]
  const candidates = hongKong.zones.map((zone, index) => {
    const node = history.zones[index]
    let value = node[field]
    if (purpose === 'tourism') {
      if (['121S', '123', '134S', '146', '211', '212', '213S', '214', '222', '227'].includes(zone.id)) value *= 1.7
      if (zone.id === '286' && history.year >= 1998 && history.year < 2013) value *= .2
    }
    return make(zone.id, zone.id, 0, value)
  })
  for (const [i, feeder] of gateways.entries()) {
    if (!['shaTin', 'taiPo', 'disney'].includes(feeder.id) || feeder.id === 'disney' && purpose !== 'tourism') continue
    const activity = history.gateway[i]
    const value = activity[field] * (feeder.id === 'disney' ? 1.2 : .25)
    if (value) candidates.push(make('@' + feeder.id, feeder.proxy, feeder.extraMinutes, value))
  }
  const strongest = candidates.filter(({ share }) => share > 0).sort((a, b) => b.share - a.share).slice(0, 9)
  const total = strongest.reduce((sum, target) => sum + target.share, 0)
  return strongest.map((target) => ({ ...target, share: target.share / total }))
}

function hourCurve(port: BorderPort, purpose: Purpose, returning: boolean) {
  const [center, spread] = purpose.departure
  const mean = (center + (returning ? purpose.stay / 60 : 0)) % 24
  const shares = Array.from({ length: DAY / interval }, (_, i) => {
    const minute = i * interval
    if (!portOpen(port, minute)) return 0
    const difference = Math.abs(minute / 60 - mean)
    return Math.exp(-.5 * (Math.min(difference, 24 - difference) / spread) ** 2)
  })
  const sum = shares.reduce((a, b) => a + b, 0)
  return shares.map((value) => sum ? value / sum : 0)
}

const markets = new Map<string, Market[]>()
function borderMarkets(clock: Clock) {
  const profile = borderProfile(clock)
  const history = historicalProfile(clock)
  const key = [profile.key, history.key, profile.dayType].join('|')
  const cached = markets.get(key)
  if (cached) return cached
  const shares = borderPurposes.map((purpose) => {
    const entry = purposes[purpose]
    const weekday = profile.dayType === 'weekday' ? entry.weekday : 2 - entry.weekday
    const baseline = purpose === 'tourism' || purpose === 'shopping' ? profile.tourism :
      purpose === 'study' ? profile.year >= 2010 ? 1 : .36 : purpose === 'commute' || purpose === 'business' ?
        .52 + .48 * Math.min(1, profile.residentCount / 10_000_000) : 1
    return entry.share * weekday * baseline
  })
  const sum = shares.reduce((total, entry) => total + entry, 0)
  const result = profile.ports.filter((port) => port.passengers > 0).flatMap((port) =>
    borderPurposes.map((purpose, index) => ({
      port, purpose, share: port.passengers * shares[index] / sum / 2, targets: targetWeights(clock, port, purpose),
      inbound: hourCurve(port, purposes[purpose], purpose === 'hongKong'), outbound: hourCurve(port, purposes[purpose], purpose !== 'hongKong'),
    })))
  if (markets.size >= 24) markets.delete(markets.keys().next().value!)
  markets.set(key, result)
  return result
}

export function borderEstimate(clock: Clock, gateway: GatewayId) {
  const rows = borderMarkets(clock).filter((market) => market.port.gateway === gateway)
  const demand = rows.reduce((total, row) => total + row.share, 0)
  const hours = (direction: BorderDirection) => Array.from({ length: 24 }, (_, hour) =>
    rows.reduce((total, row) => total + row.share * row[direction].slice(hour * 12, hour * 12 + 12).reduce((sum, weight) => sum + weight, 0), 0))
  const inbound = hours('inbound'), outbound = hours('outbound')
  return { inbound: Math.round(demand), outbound: Math.round(demand),
    inboundPeak: inbound.indexOf(Math.max(...inbound)), outboundPeak: outbound.indexOf(Math.max(...outbound)) }
}

function competitors(clock: Clock, port: BorderPort, target: Target, purpose: BorderPurpose) {
  const gate = gatewayByPort(port), history = historicalProfile(clock)
  const km = distance(gate.feeder, target.point) / 100
  const harbour = target.proxy.startsWith('1')
  const base = gate.minutes + target.extra + (harbour ? 13 : 0)
  const value = fareValue(clock, purposes[purpose].rider) * priceScale(clock)
  const candidates = [
    { mode: 'bus' as const, time: base + 12 + km * 3.5, fare: harbour ? 17 : 10 },
    { mode: 'minibus' as const, time: harbour || port.id === 'loWuRail' ? Infinity : base + 9 + km * 3, fare: 14 },
    { mode: 'taxi' as const, time: base + 5 + km * 1.8, fare: 30 + km * 5 },
    { mode: 'regionalRail' as const, time: port.id === 'lokMaChauRoad' || harbour ? Infinity :
      base + 9 + km * (history.electrified ? 2 : 3.2), fare: 12 },
    { mode: 'walk' as const, time: km > 1.3 || harbour ? Infinity : base + km * 14, fare: 0 },
  ]
  return candidates.map((mode) => ({ ...mode, cost: mode.time + value * mode.fare })).sort((a, b) => a.cost - b.cost)[0]
}

function targetLinks(target: Target, access: Record<string, DistrictAccess>, purpose: BorderPurpose) {
  const area = access[target.proxy]
  const index = purposes[purpose].activity
  return (area?.choices ?? []).filter((spot) => spot.shares[index] > 0)
    .map((spot) => ({ stationId: spot.stationId, minutes: spot.minutes[index] + target.extra, share: spot.shares[index] }))
    .sort((a, b) => (a.minutes - 20 * a.share) - (b.minutes - 20 * b.share)).slice(0, 4)
}
const alternativeMode = (mode: BorderJourney['alternate']): AlternativeMode => mode === 'taxi' ? 'car' : mode
const batchKey = (row: BorderJourney) => [row.port, row.direction, row.region, row.zone, row.purpose].join('|')
function round(game: GameState, key: string, value: number, limit = Infinity) {
  const id = 'port:' + key
  const total = value + (game.carry[id] ?? 0)
  const count = Math.min(limit, Math.floor(total))
  game.carry[id] = Math.min(.999999, total - count)
  return count
}

function waiting(game: GameState) { return (game.borderNetwork ??= { waiting: [] }).waiting }

function scheduleOutbound(game: GameState, trip: BorderJourney, count: number, mode: BorderMode, delay: number) {
  if (!count) return
  waiting(game).push({ ...trip, count, mode, readyAt: game.minute + delay, requestedAt: game.minute + delay })
}

export function finishBorderJourney(game: GameState, group: PassengerGroup, count: number, fare?: number) {
  const trip = group.borderJourney
  if (!trip || !count) return
  if (fare !== undefined) {
    recordBorder(game, trip, { rail: count, fares: fare })
    recordBorderMode(game, trip, 'rail', count, group.riddenLines)
    if (trip.direction === 'outbound') scheduleOutbound(game, trip, count, 'rail', 5)
  } else {
    recordBorderMode(game, trip, trip.alternate, count)
    if (trip.direction === 'outbound') scheduleOutbound(game, trip, count, trip.alternate, 14)
  }
}

type GetPath = (from: string, to: string) => Journey | undefined
type Admit = (game: GameState, station: string, group: PassengerGroup) => number
function chooseRail(game: GameState, trip: BorderJourney, port: BorderPort, target: Target, count: number, fromMinute: number,
  links: Map<GatewayId, AccessLink[]>, access: Record<string, DistrictAccess>, getPath: GetPath, admit: Admit) {
  const other = competitors(game, port, target, trip.purpose)
  const definition = { ...trip, alternate: other.mode }
  const rider = purposes[trip.purpose].rider
  const feeder = gatewayByPort(port).minutes
  let option: { journey: Journey; access: number; egress: number; share: number } | undefined
  const policy = activeFare(game)
  const value = fareValue(game, rider)
  for (const gate of links.get(port.gateway) ?? []) for (const city of targetLinks(target, access, trip.purpose)) {
    const inbound = trip.direction === 'inbound'
    const journey = getPath(inbound ? gate.stationId : city.stationId, inbound ? city.stationId : gate.stationId)
    if (!journey) continue
    const access = inbound ? feeder + gate.minutes : city.minutes
    const egress = inbound ? city.minutes : feeder + gate.minutes
    if (!inbound && !portOpen(port, (borderMinute(game) + journey.minutes + access + egress) % DAY)) continue
    const fare = policy && journey.farePath ? fareCents(policy, journey.farePath, rider) / 100 :
      journey.tickets.reduce((sum, ticket) => sum + ticket.fare, 0)
    const share = railProbability(journey.minutes + access + egress, fare, value, other.cost, .84) * city.share
    if (!option || option.share < share) option = { journey, access, egress, share }
  }
  post(game, 'demand', count)
  const rail = option ? round(game, 'rail:' + batchKey(trip), option.share * count, count) : 0
  if (rail && option) {
    const { legs, tickets, minutes } = option.journey
    const gateWait = game.minute - fromMinute
    const fareMeter = newFareMeter(game)
    admit(game, legs[0].board, { count: rail, started: fromMinute, readyAt: game.minute + option.access,
      egress: option.egress, legs, tickets, rider, alternative: alternativeMode(other.mode),
      origin: trip.direction === 'inbound' ? '@' + port.gateway : trip.zone, borderJourney: definition,
      experience: startExperience(minutes + option.access + option.egress + port.inspection, other.time + gateWait,
        Math.max(0, option.access + option.egress - feeder)),
      ...(fareMeter ? { fareMeter } : {}) })
  }
  if (count > rail) {
    const amount = count - rail
    post(game, 'unmet', amount)
    const mode = alternativeMode(other.mode)
    const totals = game.hongKong!.alternatives
    totals[mode] += amount
    recordBorderMode(game, definition, other.mode, amount)
    if (definition.direction === 'outbound') scheduleOutbound(game, definition, amount, other.mode, other.time)
  }
}

type RouteFare = (from: number, to: number, wraps: boolean, rider: FareRider) => number
export function borderRouteMarket(clock: Clock, hour: number, stops: readonly string[], elapsed: readonly number[], headway: number,
  loopMinutes: number, price: RouteFare, stations: Station[], access: Record<string, DistrictAccess>) {
  const indices = new Map(stops.map((id, index) => [id, index]))
  const gateLinks = borderConnections(stations, access)
  const flows: { from: number; to: number; wraps: boolean; trips: number; fares: number }[] = []
  for (const market of borderMarkets(clock)) {
    const { port, purpose, share, targets } = market
    const connections = gateLinks.get(port.gateway)
    if (!connections?.length) continue
    const rider = purposes[purpose].rider
    const value = fareValue(clock, rider)
    const feeder = gatewayByPort(port).minutes
    for (const direction of borderDirections) {
      const volume = market[direction].slice(hour * 12, hour * 12 + 12).reduce((sum, weight) => sum + weight, 0) * share
      if (!volume) continue
      for (const target of targets) {
        const other = competitors(clock, port, target, purpose)
        let best: typeof flows[number] | undefined
        for (const gate of connections) for (const city of targetLinks(target, access, purpose)) {
          const a = indices.get(gate.stationId), b = indices.get(city.stationId)
          if (a === undefined || b === undefined || a === b) continue
          const inbound = direction === 'inbound'
          const from = inbound ? a : b, to = inbound ? b : a
          const travel = Math.abs(elapsed[from] - elapsed[to])
          const wraps = loopMinutes > 0 && loopMinutes - travel < travel
          const minutes = (wraps ? loopMinutes - travel : travel) + headway / 2 + city.minutes + gate.minutes + feeder
          const fare = price(from, to, wraps, rider)
          const trips = volume * target.share * city.share * railProbability(minutes, fare, value, other.cost, .84)
          if (!best || best.trips < trips) best = { from, to, wraps, trips, fares: trips * fare }
        }
        if (best?.trips) flows.push(best)
      }
    }
  }
  return flows
}

function targetOf(zone: string): Target {
  const region = zone.startsWith('@') ? gateways.find((gate) => '@' + gate.id === zone) : undefined
  const proxy = region?.proxy ?? zone
  return { id: zone, proxy, extra: region?.extraMinutes ?? 0, point: centers.get(proxy)!.center, share: 1 }
}

export function generateBorderDemand(game: GameState, access: Record<string, DistrictAccess>, getPath: GetPath, admit: Admit) {
  const { ports } = borderProfile(game), now = borderMinute(game)
  const links = borderConnections(game.stations, access)
  const active = new Map(ports.map((port) => [port.id, port]))
  const batches = waiting(game)
  for (const market of borderMarkets(game)) {
    const { port, purpose, share, targets } = market
    const index = Math.floor(now / interval)
    for (const direction of borderDirections) {
      const volume = share * market[direction][index]
      if (!volume) continue
      for (const target of targets) {
        const region = purpose === 'airport' || purpose === 'other' ? 'other' : port.gateway === 'loWu' ? 'luohu' : 'futian'
        const trip: BorderJourney = { port: port.id, direction, purpose, region, zone: target.id, alternate: 'bus' }
        const count = round(game, batchKey(trip), volume * target.share)
        if (!count) continue
        recordBorderRequest(game, trip, count)
        if (direction === 'inbound') batches.push({ ...trip, requestedAt: game.minute, readyAt: game.minute + port.inspection, count })
        else chooseRail(game, trip, port, target, count, game.minute, links, access, getPath, admit)
      }
    }
  }
  const supply = new Map(ports.flatMap((port) => borderDirections.map((direction) =>
    [port.id + direction, portOpen(port, now) ? Math.floor(port.hourlyCapacity / 12) : 0] as const)))
  const remaining: BorderBatch[] = []
  const queues = new Map<string, { port: BorderBatch['port']; direction: BorderDirection; count: number }>()
  for (const group of batches) {
    if (game.minute < group.readyAt) { remaining.push(group); continue }
    const port = active.get(group.port)!
    const wait = game.minute - group.requestedAt
    let used = port
    let free = supply.get(used.id + group.direction) ?? 0
    if (!free && wait > 22) {
      const choice = ports.find((entry) => entry.id !== port.id && (supply.get(entry.id + group.direction) ?? 0) >=
        Math.min(group.count, 4) && (group.direction === 'inbound' || group.mode !== 'rail'))
      if (choice) { used = choice; free = supply.get(used.id + group.direction)! }
    }
    const admitted = Math.min(group.count, free)
    if (admitted) {
      supply.set(used.id + group.direction, free - admitted)
      if (used !== port) recordBorder(game, group, { diverted: admitted })
      const cleared = { ...group, port: used.id }
      recordBorder(game, cleared, { crossed: admitted, waitMinutes: (wait + (used !== port ? 10 : 0)) * admitted })
      if (group.direction === 'inbound') chooseRail(game, cleared, used, targetOf(group.zone), admitted, group.requestedAt, links, access, getPath, admit)
    }
    if (group.count === admitted) continue
    const count = group.count - admitted
    if (wait >= maxPortWait || !port.passengers) recordBorder(game, group, { lost: count })
    else {
      remaining.push({ ...group, count })
      const key = group.port + group.direction
      const row = queues.get(key) ?? { port: group.port, direction: group.direction, count: 0 }
      row.count += count
      queues.set(key, row)
    }
  }
  for (const row of queues.values()) recordBorder(game, row, { maxQueue: row.count })
  game.borderNetwork = { waiting: remaining }
}
