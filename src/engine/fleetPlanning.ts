import { DAY, TICK } from './calendar.ts'
import { getCity } from './city.ts'
import { buyRollingStock, HKD, salvage, trainRefund } from './economy.ts'
import { activeFare, fareCents, fareSection } from './fares.ts'
import type { FareRider } from './fares.ts'
import { clamp } from './geometry.ts'
import { historicalProfile, priceScale } from './hkHistory.ts'
import { demandWindows, forecastRouteDemand } from './hongKongDemand.ts'
import type { DemandWindow } from './hongKongDemand.ts'
import { DWELL, getDistrictAccess, TRAIN_SPEED } from './network.ts'
import { availableOrders, purchasedVehicle, stock, vehicleCapacity, vehiclePrice, vehicleSpeed } from './rollingStock.ts'
import type { StockOrder } from './rollingStock.ts'
import { lineRoutes, lineStationIds } from './services.ts'
import type { ServiceRoute } from './services.ts'
import { dutyKey, firstService, fleetLimit, lastService, reviewDays, terminalRecovery, trainDutyKey } from './servicePlan.ts'
import type { DutyPlan, OperatingPlan, OperatingSettings, ServiceBand } from './servicePlan.ts'
import { trackProfile } from './track.ts'
import type { Direction, GameState, Line, LineActivity, Train } from './types.ts'
import { serviceOpen } from './works.ts'

const targetIntervals = { morning: 12, midday: 16, evening: 12, night: 22, weekend: 15 }
const observedLoad = .73

interface Duty {
  key: string
  route: ServiceRoute
  direction: Direction
  signal: number
  weight?: number
}

const directionsOf = (route: ServiceRoute): Direction[] => route.circular ? [1, -1] : [1]

export function compatibleOrders(game: GameState, line: Line) {
  return availableOrders(game, line, new Set(lineStationIds(line)))
}

function routeDuties(game: GameState, line: Line, settings: OperatingSettings) {
  const paths = (entry: Line) => lineRoutes(entry).filter((route) => route.stops.length > 1 && serviceOpen(entry, game.minute, route.id))
  const railUsage = new Map<string, number>()
  const railKeys = (route: ServiceRoute, direction: Direction) => new Set(route.track.flatMap((section) =>
    (section.rails ?? []).flatMap((ref) => route.circular ? [ref.id + ':' + (ref.direction * direction)] :
      [ref.id + ':1', ref.id + ':-1'])))
  for (const entry of game.lines) for (const route of paths(entry)) for (const direction of directionsOf(route)) {
    if (entry === line && settings.routeWeights?.[dutyKey(route.id, direction < 0)] === 0) continue
    for (const key of railKeys(route, direction)) railUsage.set(key, (railUsage.get(key) ?? 0) + 1)
  }
  const minGap = historicalProfile(game).year < 2000 ? 2 : 1.5
  return paths(line).flatMap((route) => directionsOf(route).flatMap((direction): Duty[] => {
    const key = dutyKey(route.id, direction < 0)
    const weight = settings.routeWeights?.[key]
    if (weight === 0) return []
    const keys = [...railKeys(route, direction)]
    const signal = Math.max(minGap, ...keys.map((key) => {
      const ref = game.infrastructure?.[key.split(':')[0]]
      const blockTime = ref ? trackProfile(ref, TRAIN_SPEED, 1).duration + TICK : minGap
      return Math.max(blockTime, minGap) * (railUsage.get(key) ?? 1)
    }))
    return [{ key, route, direction, signal, weight }]
  }))
}

interface RouteForecast {
  demand: ReturnType<typeof forecastRouteDemand>
  km: number
}

const forecasts = new WeakMap<Line['track'], {
  stations: GameState['stations']; key: string; values: Map<ServiceRoute, RouteForecast>
}>()
function forecast(game: GameState, line: Line, route: ServiceRoute): RouteForecast {
  const policy = activeFare(game)
  const legacy = line.fare ?? HKD.fare
  const key = historicalProfile(game).key + '|' + (policy ? JSON.stringify(policy) : legacy)
  const known = forecasts.get(line.track)
  const values = known?.stations === game.stations && known.key === key ? known.values : new Map<ServiceRoute, RouteForecast>()
  const cached = values.get(route)
  if (cached) return cached
  const ids = new Set(route.stops)
  const stations = game.stations.filter((station) => ids.has(station.id))
  const access = getDistrictAccess(getCity(game.cityId), stations)
  const elapsed = [0], distances = [0], crossing = [0]
  for (const section of route.track) {
    elapsed.push(elapsed.at(-1)! + trackProfile(section, TRAIN_SPEED, 1).duration + DWELL)
    const { km, harbour } = fareSection(section)
    distances.push(distances.at(-1)! + km)
    crossing.push(crossing.at(-1)! + Number(harbour))
  }
  const price = policy ? (a: number, b: number, wraps: boolean, rider: FareRider) => {
    const direct = Math.abs(distances[a] - distances[b])
    const crossings = Math.abs(crossing[a] - crossing[b])
    const km = wraps ? distances.at(-1)! - direct : direct
    return fareCents(policy, { km, harbour: (wraps ? crossing.at(-1)! - crossings : crossings) > 0, lines: { [line.id]: km } }, rider) / 100
  } : legacy
  const demand = forecastRouteDemand(game, access, route.stops, elapsed, price, 8, route.circular ? elapsed.at(-1) : 0, stations)
  const result = { demand, km: distances.at(-1)! }
  values.set(route, result)
  forecasts.set(line.track, { stations: game.stations, key, values })
  return result
}

function cycleMinutes(duty: Duty, order: StockOrder) {
  const duration = (direction: Direction) => duty.route.track.reduce((sum, section) => {
    const moving = trackProfile(section, vehicleSpeed(order), direction, stock[order.model]).duration
    return sum + Math.ceil(moving / TICK) * TICK + DWELL + TICK
  }, 0)
  return duty.route.circular ? duration(duty.direction) : duration(1) + duration(-1) + 2 * terminalRecovery
}

const matchingOrder = (train: Train, order: StockOrder) => train.vehicle ?
  train.vehicle.model === order.model && train.vehicle.cars === order.cars : order.model === 'm' && order.cars === 4

function serviceHours(first: number, last: number) {
  const windows = first < last ? [[first, last]] : [[0, last], [first, DAY]]
  const overlap = (ranges: number[][]) => ranges.reduce((total, [a, b]) =>
    total + windows.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(b, end) - Math.max(a, start)), 0) / 60, 0)
  return { morning: overlap([[420, 600]]) * 5 / 7, midday: overlap([[360, 420], [600, 1020], [1200, 1260]]) * 5 / 7,
    evening: overlap([[1020, 1200]]) * 5 / 7, night: overlap([[0, 360], [1260, DAY]]),
    weekend: overlap([[360, 1260]]) * 2 / 7 }
}

function candidatePlan(game: GameState, line: Line, settings: OperatingSettings, order: StockOrder, duties: Duty[], replace: boolean,
  activity: LineActivity | undefined) {
  const capacity = vehicleCapacity(order), unitPrice = vehiclePrice(game, order)
  const maxWeight = Math.max(1, ...duties.map((duty) => duty.weight ?? 100))
  const recentDepartures = activity?.departures ?? 0
  const recentLoad = activity?.load ?? line.operations?.peakObserved ?? 0
  const forecasts = duties.map((duty) => forecast(game, line, duty.route))
  const desired = duties.map((duty, index) => {
    const cycle = cycleMinutes(duty, order)
    const bands = Object.fromEntries(demandWindows.map((time) => {
      const prediction = forecasts[index].demand[time]
      const demand = duty.route.circular ? duty.direction === 1 ? prediction.forward : prediction.reverse :
        Math.max(prediction.forward, prediction.reverse)
      const crowd = recentDepartures >= 4 && recentLoad > .8 && (time === 'morning' || time === 'evening') ?
        Math.max(demand, recentLoad * capacity * 60 / (line.operations?.plan?.duties[index]?.bands[time].interval ?? line.headway)) : demand
      const preference = targetIntervals[time] / (1 + crowd / 150)
      const limit = crowd ? 60 * observedLoad * capacity / crowd : Infinity
      const target = settings.headways?.[time] ?? Math.round(clamp(Math.min(preference, limit), 2.5, 24) * 2) / 2
      const interval = Math.max(duty.signal, target * maxWeight / (duty.weight ?? 100))
      return [time, { target, interval, trains: Math.max(1, Math.ceil(cycle / interval)), demand,
        trips: duty.route.circular ? prediction.trips * demand / Math.max(1, prediction.forward + prediction.reverse) : prediction.trips }]
    })) as Record<DemandWindow, Omit<ServiceBand, 'capacity' | 'interval'> & { interval: number }>
    return { ...duty, cycle, bands, need: Math.max(...demandWindows.map((time) => bands[time].trains)) }
  })
  const existing = game.trains.filter((train) => train.lineId === line.id && !train.retiring && (!replace || matchingOrder(train, order))).length
  const requiredWorking = desired.reduce((sum, duty) => sum + duty.need, 0)
  const requiredReserve = settings.reserve ?? Math.max(1, Math.ceil(requiredWorking * .12))
  const required = requiredWorking + requiredReserve
  const targetFleet = settings.fleet ?? Math.min(fleetLimit, required)
  const affordable = game.mode === 'sandbox' ? fleetLimit : Math.max(0, Math.floor(game.funds / unitPrice))
  const fleet = Math.min(targetFleet, existing + affordable)
  const reserves = Math.min(requiredReserve, Math.max(0, fleet - Math.min(desired.length, requiredWorking)))
  const slots = desired.map(() => 0)
  for (let i = 0; i < fleet - reserves; i++) {
    const index = slots.reduce((best, count, n) => count < desired[n].need && (best < 0 ||
      (count + .25) / desired[n].need < (slots[best] + .25) / desired[best].need) ? n : best, -1)
    if (index >= 0) slots[index]++
  }
  const planDuties: DutyPlan[] = desired.map(({ key, direction, route, cycle, bands }, index) => ({
    key, direction, ...(route.id ? { routeId: route.id } : {}), cycle, bands: Object.fromEntries(demandWindows.map((time) => {
      const band = bands[time], trains = Math.min(band.trains, slots[index])
      const interval = trains ? Math.max(band.interval, cycle / trains) : null
      return [time, { ...band, trains, interval, capacity: interval ? Math.floor(60 * capacity / interval) : 0 }]
    })) as DutyPlan['bands'],
  }))
  const first = settings.first ?? firstService, last = settings.last ?? lastService
  const hoursPerBand = serviceHours(first, last)
  let dailyOperating = fleet * HKD.idleTrainMinute * DAY, dailyRevenue = 0, opportunityCost = 0
  const model = stock[order.model]
  for (const [index, duty] of planDuties.entries()) for (const time of demandWindows) {
    const band = duty.bands[time], hours = hoursPerBand[time]
    const departures = band.interval ? hours * 60 / band.interval : 0
    const dispatches = departures * (desired[index].route.circular ? 1 : 2)
    dailyOperating += hours * 60 * band.trains * (HKD.crewMinute + model.maintenancePerCarMinute * order.cars - HKD.idleTrainMinute) +
      dispatches * forecasts[index].km * order.cars * model.kWhPerCarKm * 2.2
    const market = forecasts[index].demand[time]
    dailyRevenue += hours * Math.min(band.trips, band.capacity * (desired[index].route.circular ? 1 : 2)) *
      market.revenue / Math.max(1, market.trips)
    opportunityCost += hours * (band.interval ? band.trips * (band.interval * 1.8) + Math.max(0, band.demand - band.capacity * observedLoad) * 70 :
      band.trips * 80 + 50_000)
  }
  const purchase = unitPrice * Math.max(0, fleet - existing)
  const price = priceScale(game)
  const plan: OperatingPlan = { ...order, duties: planDuties, fleet, reserves, required, purchase, first, last,
    dailyOperating: Math.round(dailyOperating * price), dailyRevenue: Math.round(dailyRevenue),
    constrained: fleet < required || planDuties.some(({ bands }) => demandWindows.some((time) =>
      bands[time].interval === null || bands[time].interval! > bands[time].target + .25)) }
  const score = (unitPrice / (model.lifeYears * 365) * fleet + plan.dailyOperating) / price + opportunityCost - plan.dailyRevenue / price * .35
  return { plan, score }
}

export function previewFleet(game: GameState, line: Line, settings: OperatingSettings = {}, replace = false,
  activity = game.hongKong?.lineActivity[line.id]) {
  const orders = compatibleOrders(game, line).filter((order) =>
    (!settings.model || order.model === settings.model) && (!settings.cars || order.cars === settings.cars))
  const duties = routeDuties(game, line, settings)
  if (!duties.length || !orders.length) return
  const candidates = orders.map((order) => candidatePlan(game, line, settings, order, duties, replace, activity))
  return candidates.reduce((best, candidate) => candidate.score < best.score ? candidate : best).plan
}

export function newFleetTrain(game: GameState, line: Line, order: StockOrder, duty?: Pick<DutyPlan, 'routeId' | 'direction'>, reserve = false): Train {
  const number = game.nextId++
  const vehicle = purchasedVehicle(game, order)
  const direction = line.circular ? duty?.direction ?? 1 : 1
  return { id: 'train-' + number, number, lineId: line.id, vehicle, capacity: vehicleCapacity(order), speed: vehicleSpeed(order),
    operatingCost: HKD.crewMinute + stock[order.model].maintenancePerCarMinute * order.cars,
    active: !reserve, reserve, parked: true, at: 0, direction, ...(duty?.routeId ? { routeId: duty.routeId } : {}),
    ...(line.circular ? { loopDirection: direction } : {}), phase: 'dwell', remaining: DWELL, duration: DWELL, loads: [] }
}

export function commissionFleet(game: GameState, line: Line, plan: OperatingPlan, replace = false) {
  const fleet = game.trains.filter((train) => train.lineId === line.id && !train.retiring)
  if (replace) for (const train of fleet) if (!matchingOrder(train, plan)) train.retiring = true
  const working = fleet.filter((train) => !train.retiring)
  const assigned = new Set<Train>()
  const needs = plan.duties.map((duty) => Math.max(...demandWindows.map((time) => duty.bands[time].trains)))
  const missing = plan.duties.map((duty, index) => {
    const trains = working.filter((train) => train.active && !train.reserve && trainDutyKey(line, train) === duty.key)
      .slice(0, needs[index])
    for (const train of trains) { assigned.add(train); delete train.reassign }
    return needs[index] - trains.length
  })
  const queue = working.filter((train) => !assigned.has(train))
    .sort((a, b) => Number(b.reserve || b.parked || !b.active) - Number(a.reserve || a.parked || !a.active))
  let paid = 0
  const add = (duty?: DutyPlan, reserve = false) => {
    const train = newFleetTrain(game, line, plan, duty, reserve)
    game.trains.push(train)
    working.push(train)
    paid += train.vehicle!.price
  }
  for (const [index, duty] of plan.duties.entries()) {
    for (let n = 0; n < missing[index]; n++) {
      const held = queue.shift()
      if (held) {
        assigned.add(held)
        if (held.reserve || held.parked || !held.active) assignDuty(line, held, duty)
        else held.reassign = { ...(duty.routeId ? { routeId: duty.routeId } : {}), direction: duty.direction }
      } else if (working.length < plan.fleet) add(duty)
    }
  }
  while (working.length < plan.fleet) add(undefined, true)
  if (paid) buyRollingStock(game, paid)
  if (replace && working.length > plan.fleet) {
    const extra = working.length - plan.fleet
    const removable = working.filter((train) => !assigned.has(train))
      .sort((a, b) => Number(b.reserve) - Number(a.reserve) || b.number - a.number)
    removable.slice(0, extra).forEach((train) => { train.retiring = true })
  }
  retireStabledTrains(game)
  return paid
}

export function assignDuty(line: Line, train: Train, duty: Pick<DutyPlan, 'routeId' | 'direction'>) {
  train.active = true
  train.reserve = false
  train.at = 0
  if (duty.routeId) train.routeId = duty.routeId
  else delete train.routeId
  train.direction = line.circular ? duty.direction : 1
  if (line.circular) train.loopDirection = duty.direction
  else delete train.loopDirection
  train.phase = 'dwell'
  train.remaining = DWELL
  train.duration = DWELL
  delete train.reassign
}

export function retireStabledTrains(game: GameState) {
  if (!game.trains.some((train) => train.retiring && (train.reserve || train.parked || !train.active))) return
  const retired = game.trains.filter((train) => train.retiring && (train.reserve || train.parked || !train.active))
  const ids = new Set(retired.map((train) => train.id))
  const credit = retired.reduce((total, train) => total + trainRefund(game, train), 0)
  game.trains = game.trains.filter((train) => !ids.has(train.id))
  salvage(game, credit)
}

export function reviewFleet(game: GameState, line: Line, force = false, activity = game.hongKong?.lineActivity[line.id]) {
  const operations = line.operations
  if (operations?.mode !== 'auto' || line.suspended || line.stops.length < 2 || !serviceOpen(line, game.minute)) return 0
  const profile = historicalProfile(game).key + ':' + (line.branches ?? []).filter((branch) => serviceOpen(line, game.minute, branch.id)).length
  if (!force && operations.reviewProfile === profile && (operations.reviewAt ?? 0) > game.minute) return 0
  const plan = previewFleet(game, line, operations.settings, false, activity)
  if (!plan) return 0
  const paid = commissionFleet(game, line, plan)
  const peak = activity?.load || operations.peakObserved
  line.operations = { ...operations, plan: { ...plan, purchase: 0 }, reviewProfile: profile,
    reviewAt: (Math.floor(game.minute / DAY) + reviewDays) * DAY,
    ...(peak === undefined ? {} : { peakObserved: peak }) }
  return paid
}

export function replanEditedLines(before: GameState, game: GameState, opened?: string) {
  const layout = (line: Line) => JSON.stringify([line.circular, line.stops, line.track, line.branches])
  const oldLines = new Map(before.lines.map((line) => [line.id, line]))
  const changed = game.lines.filter((line) => {
    const old = oldLines.get(line.id)
    oldLines.delete(line.id)
    return line.id === opened || !old || layout(old) !== layout(line)
  })
  const adjacent = [...changed, ...oldLines.values()]
  const stations = new Set(adjacent.flatMap(lineStationIds))
  const railsOf = (line: Line) => lineRoutes(line).flatMap((route) =>
    route.track.flatMap((section) => (section.rails ?? []).map((ref) => ref.id)))
  const rails = new Set(adjacent.flatMap(railsOf))
  let paid = 0
  for (const line of game.lines) {
    if (!changed.includes(line) && !lineStationIds(line).some((id) => stations.has(id)) && !railsOf(line).some((id) => rails.has(id))) continue
    const operations = line.operations
    if (!operations) continue
    if (line.stops.length < 2) {
      line.operations = { mode: operations.mode, settings: operations.settings }
      continue
    }
    if (operations.mode === 'manual' || line.suspended) {
      if (!operations.plan) continue
      const plan = previewFleet({ ...game, mode: 'career', funds: 0 }, line.suspended ? { ...line, suspended: false } : line, operations.settings)
      if (plan) {
        if (!line.suspended) commissionFleet(game, line, plan)
        line.operations = { ...operations, plan }
      } else line.operations = { ...operations, plan: { ...operations.plan, duties: [], constrained: true } }
    } else paid += reviewFleet(game, line, true)
  }
  return paid
}
