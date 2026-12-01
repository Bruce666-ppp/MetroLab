import { isWater } from './geometry.ts'
import { densityAt, elevationAt, HONG_KONG, surfaceAt } from './hongKong.ts'
import { HKD } from './hongKongConfig.ts'
import { priceScale } from './hkHistory.ts'
import { railUsers } from './rails.ts'
import { vehicleResale } from './rollingStock.ts'
import { lineStationIds, routeFor } from './services.ts'
import { allTrack, pieceLength, pointOnPiece } from './track.ts'
import type { City, GameState, Point, Station, Totals, TrackMethod, TrackPiece, TrackSection, Train } from './types.ts'
import { serviceOpen } from './works.ts'

export const INITIAL_BUDGET = 20_000_000
export const TRAIN_PRICE = 520_000
export const TRAIN_REFUND = 190_000
export const INTERCHANGE_PRICE = 235_000
export const FARE = 32

export { HKD, trackMethods } from './hongKongConfig.ts'
type PriceDate = Pick<GameState, 'minute' | 'calendarStart'>
const nominal = (amount: number, clock?: PriceDate) => Math.round(amount * priceScale(clock))
export const trainPrice = (game: GameState) => game.cityId === HONG_KONG ? nominal(HKD.train, game) : TRAIN_PRICE
export const trainRefund = (game: GameState, train?: Train) => game.cityId !== HONG_KONG ? TRAIN_REFUND :
  train ? vehicleResale(game, train, nominal(HKD.resale, game)) : nominal(HKD.resale, game)
export const interchangePrice = (game: GameState) => game.cityId === HONG_KONG ? nominal(HKD.interchange, game) : INTERCHANGE_PRICE
export const initialFare = (game: GameState) => Math.max(1, nominal(HKD.fare, game))

export const blankTotals = (): Totals => ({
  demand: 0, unmet: 0, arrived: 0, transfers: 0, travelMinutes: 0, satisfactionPoints: 0,
  fares: 0, subsidy: 0, rewards: 0, expenses: 0, construction: 0, fleetCapital: 0, salvage: 0,
})

export function post(game: GameState, category: keyof Totals, amount: number) {
  game.today[category] += amount
  game.lifetime[category] += amount
}

export const canAfford = (game: GameState, amount: number) => amount <= 0 || game.mode === 'sandbox' || game.funds >= amount

export function spendCapital(game: GameState, amount: number) {
  game.funds -= amount
  post(game, 'construction', amount)
}

export function buyRollingStock(game: GameState, amount: number) {
  spendCapital(game, amount)
  post(game, 'fleetCapital', amount)
}

export function salvage(game: GameState, amount: number) {
  game.funds += amount
  post(game, 'salvage', amount)
}

export type EngineeringError = 'outsideArea' | 'surfaceWater' | 'surfaceObstruction' | 'surfaceGrade'

export function stationGroundError(position: Point, method: TrackMethod): EngineeringError | undefined {
  if (densityAt(position) > Math.min(0.84, HKD.methods[method].occupancy + 0.18)) {
    return method === 'underground' ? undefined : 'surfaceObstruction'
  }
}

const measuredTrack = new WeakMap<TrackPiece[], { city: City; fallback: TrackMethod; result: ReturnType<typeof measureGeometry> }>()

export function measurePieces(city: City, pieces: TrackPiece[], fallback: TrackMethod = 'underground', clock?: PriceDate) {
  const known = measuredTrack.get(pieces)
  const result = known?.city === city && known.fallback === fallback ? known.result : measureGeometry(city, pieces, fallback)
  if (result !== known?.result) measuredTrack.set(pieces, { city, fallback, result })
  if (!clock || !city.hongKong) return result
  const factor = priceScale(clock)
  return { ...result, price: Math.ceil(result.subtotal * factor / 1000) * 1000,
    methods: { underground: result.methods.underground * factor, elevated: result.methods.elevated * factor,
      atGrade: result.methods.atGrade * factor }, terrain: result.terrain * factor, waterPremium: result.waterPremium * factor,
    deep: result.deep * factor, mountain: result.mountain * factor, portal: result.portal * factor }
}

function measureGeometry(city: City, pieces: TrackPiece[], fallback: TrackMethod) {
  let length = 0
  let waterLength = 0
  const methods = { underground: 0, elevated: 0, atGrade: 0 }
  let terrain = 0
  let waterPremium = 0
  let marineLength = 0
  let deep = 0, mountain = 0, portal = 0
  let error: EngineeringError | undefined
  let previous: { point: Point; height: number } | undefined
  for (const piece of pieces) {
    const extent = pieceLength(piece)
    length += extent
    const samples = Math.max(1, Math.ceil(extent / (city.hongKong ? 3 : 9)))
    const step = extent / samples
    const method = piece.method ?? fallback
    const rules = HKD.methods[method]
    if (city.hongKong) {
      const kilometres = extent / 100
      methods[method] += kilometres * rules.perKm
      if (piece.structure === 'subsea') { marineLength += extent; waterPremium += kilometres * HKD.harbourPerKm }
      if (piece.structure === 'deep') deep += kilometres * HKD.engineering.deepPerKm
      if (piece.structure === 'mountain') mountain += kilometres * HKD.engineering.mountainPerKm
      if (piece.structure === 'portal') portal += kilometres * HKD.engineering.portalPerKm
    }
    let obstructed = 0
    let steep = 0
    for (let i = 0; i < samples; i++) {
      const point = pointOnPiece(piece, (i + 0.5) / samples)
      if (!city.hongKong) {
        if (isWater(city, point)) waterLength += step
        continue
      }
      const surface = surfaceAt(point)
      if (surface === 'outside') error ??= 'outsideArea'
      if (surface === 'water') {
        waterLength += step
        if (method === 'underground') {
          if (!piece.structure) { marineLength += step; waterPremium += step * HKD.harbourPerKm / 100 }
        }
        else error ??= 'surfaceWater'
        previous = undefined
        continue
      }
      const altitude = elevationAt(point)
      const occupancy = densityAt(point)
      const slope = previous ? Math.abs(altitude - previous.height) /
        Math.max(35, 10 * Math.hypot(point.x - previous.point.x, point.y - previous.point.y)) : 0
      previous = { point, height: altitude }
      terrain += step * rules.perKm / 100 * (occupancy * (method === 'underground' ? .32 : .75) + Math.min(.36, slope)
        * (method === 'underground' ? .29 : .83) + Math.min(.18, altitude / 1800))
      if (occupancy > rules.occupancy) obstructed += step
      if (slope > rules.grade) steep += step
    }
    if (obstructed * 10 > Math.max(45, extent * 1.2)) error ??= 'surfaceObstruction'
    if (steep * 10 > Math.max(55, extent * 1.3)) error ??= 'surfaceGrade'
  }
  const subtotal = city.hongKong ? Object.values(methods).reduce((sum, price) => sum + price, terrain + waterPremium + deep + mountain + portal) :
    length * 4900 + waterLength * 9400
  return { length, waterLength, marineLength, subtotal, price: Math.ceil(subtotal / 1000) * 1000, methods, terrain, waterPremium,
    deep, mountain, portal, error }
}

export function stationPrice(city: City, position: Point, jobs: number, method: TrackMethod = 'underground', clock?: PriceDate) {
  if (city.hongKong) {
    const density = densityAt(position)
    const depth = method === 'underground' && density >= HKD.engineering.deepDensity ? HKD.engineering.deepStation : 0
    const price = HKD.methods[method].station * (1 + density * 0.5 + elevationAt(position) / 2500) + depth
    return Math.round(nominal(price, clock) / 1000) * 1000
  }
  return Math.round((470 + jobs / 100 + (isWater(city, position, 37) ? 135 : 0)) / 5) * 5000
}

export const upgradePrice = (station: Station, clock?: PriceDate) => station.method ?
  nominal(HKD.methods[station.method].station * (station.level === 1 ? 0.34 : 0.55), clock) :
  station.level === 1 ? 370_000 : 610_000

export const netOperating = (totals: Totals) => totals.fares + totals.subsidy - totals.expenses

export const trackUpkeepMinute = (section: TrackSection) => section.pieces.reduce((amount, piece) =>
  amount + pieceLength(piece) * HKD.methods[piece.method ?? section.method ?? 'underground'].upkeepKmMinute / 100, 0)

export function lineActivity(game: GameState, id: string) {
  if (!game.hongKong) return undefined
  return game.hongKong.lineActivity[id] ??= { boarded: 0, peak: 0, load: 0, departures: 0, fares: 0, expenses: 0 }
}

export function postExpense(game: GameState, amount: number, id?: string) {
  if (id) {
    const stats = lineActivity(game, id)
    if (stats) stats.expenses += amount
  }
  game.funds -= amount
  post(game, 'expenses', amount)
}

function operateHongKong(game: GameState) {
  const active = new Map<string, Set<string>>()
  const lines = new Map(game.lines.map((line) => [line.id, line]))
  const prices = priceScale(game)
  for (const train of game.trains) {
    const line = lines.get(train.lineId)
    const running = train.active && line && serviceOpen(line, game.minute, train.routeId)
    if (running) {
      const stops = active.get(line.id) ?? new Set<string>()
      routeFor(line, train.routeId)?.stops.forEach((id) => stops.add(id))
      active.set(line.id, stops)
    }
    postExpense(game, Math.round(prices * (running ? HKD.crewMinute : HKD.idleTrainMinute)), train.lineId)
  }
  const byStation = new Map<string, string[]>()
  const maintenance = new Map<string, number>()
  const usersByRail = railUsers(game.lines)
  for (const [id, users] of usersByRail) {
    const section = game.infrastructure?.[id]
    if (!section) continue
    const share = trackUpkeepMinute(section) * prices / users.length
    for (const line of users) maintenance.set(line.id, (maintenance.get(line.id) ?? 0) + share)
  }
  const standalone = Object.entries(game.connections ?? {}).reduce((sum, [id, section]) =>
    sum + (usersByRail.has(id) ? 0 : trackUpkeepMinute(section) * prices), 0)
  if (standalone > 0) postExpense(game, Math.round(standalone))
  let total = 0
  for (const line of game.lines) {
    const upkeep = (maintenance.get(line.id) ?? 0) + allTrack(line).filter((section) => !section.rails).reduce((sum, section) =>
      sum + trackUpkeepMinute(section), 0)
    postExpense(game, Math.round(total + upkeep) - Math.round(total), line.id)
    total += upkeep
    for (const id of lineStationIds(line)) {
      const entries = byStation.get(id) ?? []
      entries.push(line.id)
      byStation.set(id, entries)
    }
  }
  for (const station of game.stations) {
    const entries = byStation.get(station.id) ?? []
    const operating = entries.filter((id) => active.get(id)?.has(station.id))
    const amount = Math.round(prices * (operating.length ? HKD.stationMinute * station.level + (station.interchange ? 36 : 0) : HKD.idleStationMinute))
    const charging = operating.length ? operating : entries
    if (!charging.length) postExpense(game, amount)
    else charging.forEach((id, i) => postExpense(game, Math.floor(amount * (i + 1) / charging.length) - Math.floor(amount * i / charging.length), id))
  }
}

export function applyOperatingMinute(game: GameState, coverage: number, trackLength: number) {
  if (game.hongKong) { operateHongKong(game); return }
  const activeTrains = game.trains.filter((train) => train.active)
  const stationUpkeep = game.stations.reduce((total, station) => total + 14 + 6 * station.level + (station.interchange ? 6 : 0), 0)
  const fleetUpkeep = game.trains.reduce((total, train) => total + (train.active ? train.operatingCost : 12), 0)
  const expenses = Math.round(fleetUpkeep + stationUpkeep + trackLength * 0.056)
  const subsidy = activeTrains.length ? Math.round(170 + 510 * coverage) : 0
  game.funds += subsidy - expenses
  post(game, 'expenses', expenses)
  post(game, 'subsidy', subsidy)
}

export const milestones = [
  { id: 'firstRide', target: 50, reward: 700_000, metric: 'lifetime' },
  { id: 'connected', target: 0.36, reward: 1_200_000, metric: 'coverage' },
  { id: 'busyDay', target: 550, reward: 1_900_000, metric: 'today' },
  { id: 'transfer', target: 120, reward: 1_500_000, metric: 'transfers' },
] as const

export function milestoneValue(game: GameState, coverage: number, metric: typeof milestones[number]['metric']) {
  switch (metric) {
    case 'coverage': return coverage
    case 'today': return game.today.arrived
    case 'transfers': return game.lifetime.transfers
    case 'lifetime': return game.lifetime.arrived
  }
}

export function grantMilestones(game: GameState, coverage: number) {
  if (game.mode !== 'career' || game.hongKong) return
  for (const milestone of milestones) {
    if (game.milestones.includes(milestone.id) || milestoneValue(game, coverage, milestone.metric) < milestone.target) continue
    game.funds += milestone.reward
    post(game, 'rewards', milestone.reward)
    game.milestones.push(milestone.id)
  }
}
