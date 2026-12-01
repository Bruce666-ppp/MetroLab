import { activityOf, getCity, jobsOf, populationOf } from './city.ts'
import { HKD, netOperating } from './economy.ts'
import { cityCoverage, getDistrictAccess, lineLength, servedStationIds, stationCapacity, trainLoad, waitingAt } from './network.ts'
import { alignmentMetrics, allTrack, legacyRestricted } from './alignment.ts'
import { DWELL, TRAIN_SPEED } from './network.ts'
import { lineRoutes } from './services.ts'
import { movingService, passengerFleet, plannedBand, terminalRecovery } from './servicePlan.ts'
import { buildStationNetwork } from './stations.ts'
import { curveSpeedKmh, ENGINEERING, trackLength, trackProfile } from './track.ts'
import { serviceProfile } from './trains.ts'
import type { City, GameState, Line } from './types.ts'

export function networkReach(game: GameState) {
  const city = getCity(game.cityId)
  const served = servedStationIds(game)
  const active = getDistrictAccess(city, game.stations.filter((station) => served.has(station.id)))
  return { served, active, planned: getDistrictAccess(city, game.stations) }
}

export function gameMetrics(game: GameState, reach: ReturnType<typeof networkReach>, stations = buildStationNetwork(game.stations, game.lines)) {
  const city = getCity(game.cityId)
  const { coverage, population, jobs, jobCoverage } = cityCoverage(city, game, reach.active)
  const planned = cityCoverage(city, game, reach.planned)
  const today = game.today
  const waiting = game.stations.reduce((sum, station) => sum + waitingAt(game, station.id), 0)
  const byId = new Map(game.lines.map((line) => [line.id, line]))
  const fleet = game.trains.filter((train) => {
    const line = byId.get(train.lineId)
    return line && movingService(line, train, game.minute)
  })
  const onboard = fleet.reduce((sum, train) => sum + trainLoad(train), 0)
  const trainCongestion = fleet.length ? onboard / fleet.reduce((sum, train) => sum + train.capacity, 0) : 0
  const stationCongestion = game.stations.length
    ? waiting / game.stations.reduce((sum, station) => sum + stationCapacity(station), 0) : 0
  return {
    coverage, population, jobs, jobCoverage, waiting, onboard, fleet: fleet.length,
    plannedCoverage: planned.coverage, plannedJobCoverage: planned.jobCoverage,
    networkLength: game.infrastructure ? Object.values(game.infrastructure).reduce((sum, section) => sum + trackLength(section.pieces), 0) :
      game.lines.reduce((sum, line) => sum + lineLength(line), 0),
    operatingLines: new Set(fleet.map((train) => train.lineId)).size,
    transferStations: [...stations.values()].filter((node) => node.interchange).length,
    servedShare: today.demand ? Math.min(1, today.arrived / today.demand) : 0,
    ridership: today.arrived,
    travelTime: today.arrived ? today.travelMinutes / today.arrived : undefined,
    satisfaction: today.arrived ? today.satisfactionPoints / today.arrived * (game.hongKong ? 1 : 1 - Math.min(0.3, today.unmet / Math.max(1, today.demand) * 0.3)) : undefined,
    unmet: today.unmet,
    congestion: 0.62 * trainCongestion + 0.38 * stationCongestion,
    operating: netOperating(today),
  }
}

export function lineDetails(game: GameState, line: Line) {
  const { length: distance, radius } = alignmentMetrics(allTrack(line))
  const trains = game.trains.filter((train) => train.lineId === line.id)
  const fleet = line.suspended ? [] : trains.filter(passengerFleet)
  const services = lineRoutes(line).flatMap((route) => (route.circular ? [1, -1] as const : [1] as const).map((direction) => {
    const band = plannedBand(game, line, route.id, direction)
    const available = fleet.filter((train) => train.routeId === route.id &&
      (!route.circular || (train.loopDirection ?? train.direction) === direction))
    const assigned = line.operations?.plan ? available.slice(0, band?.trains ?? 0) : available
    const duration = (travelDirection: 1 | -1) => route.track.reduce((sum, section) => {
      const travel = assigned.length ? assigned.reduce((total, train) => total +
        serviceProfile(section, train, travelDirection).duration, 0) / assigned.length :
        trackProfile(section, TRAIN_SPEED, travelDirection).duration
      return sum + travel + DWELL
    }, 0)
    const travel = duration(direction)
    const cycle = travel + (route.circular ? 0 : duration(-1) + (line.operations?.plan ? 2 * terminalRecovery : 0))
    const interval = assigned.length ? Math.max(band?.interval ?? line.headway, cycle / assigned.length) : undefined
    const capacity = interval === undefined ? undefined :
      60 * (assigned.reduce((sum, train) => sum + train.capacity, 0) / assigned.length) / interval
    return { routeId: route.id, direction, travel, cycle, interval, capacity }
  }))
  const { travel, cycle, interval, capacity } = line.circular ?
    services.find((entry) => entry.interval !== undefined) ?? services[0] : services[0]
  const legacy = legacyRestricted(line, !!game.hongKong)
  const maxSpeed = Math.min(ENGINEERING.designSpeedKmh, ...allTrack(line).flatMap((section) => section.pieces.map((piece) => {
    const method = piece.method ?? section.method
    return method ? HKD.methods[method].speedKmh : Infinity
  })))
  return { distance, trains, services, active: trains.filter((train) => movingService(line, train, game.minute)).length, radius: legacy ? 0 : radius,
    limit: legacy ? undefined : Math.min(curveSpeedKmh(radius), maxSpeed), designSpeed: ENGINEERING.designSpeedKmh, travel, cycle,
    interval, waiting: interval === undefined ? undefined : .5 * interval, capacity, legacy }
}

export function districtDetails(city: City, game: GameState, id: string) {
  const district = city.districts.find((area) => area.id === id)
  return district ? { district, population: populationOf(district, game), jobs: jobsOf(district, game),
    demand: game.districtDemand[id] ?? 0, activity: activityOf(district, game) } : undefined
}
