import { developCity, getCity } from './city.ts'
import { DAY, HONG_KONG_OPENING, LEGACY_EPOCH, TICK } from './calendar.ts'
import { applyOperatingMinute, blankTotals, grantMilestones, HKD, INITIAL_BUDGET, netOperating } from './economy.ts'
import { defaultFarePolicy } from './fares.ts'
import { reviewFleet } from './fleetPlanning.ts'
import { cityCoverage, getDistrictAccess, lineLength, servedStationIds } from './network.ts'
import type { DistrictAccess } from './network.ts'
import { DEMAND_INTERVAL, generateDemand, processPassengers } from './passengers.ts'
import { operateTrains } from './trains.ts'
import { dayReport, emptyModes, rememberDay } from './reports.ts'
import { nextProjectClose, observeProjects, recordOpeningFleet } from './projects.ts'
import { servicePeriodKey } from './servicePlan.ts'
import { workSignature } from './works.ts'
import type { GameState, Mode } from './types.ts'

export const SAVE_VERSION = 9
export { TICK } from './calendar.ts'

export const blankOperations = () => ({ lineActivity: {}, od: {}, alternatives: emptyModes() })

export function newGame(mode: Mode, cityId = 'marlow'): GameState {
  const city = getCity(cityId)
  const clock = { minute: city.hongKong ? 420 : 365, calendarStart: city.hongKong ? HONG_KONG_OPENING : LEGACY_EPOCH }
  return {
    version: SAVE_VERSION, cityId: city.id, mode, ...clock, funds: city.hongKong ? HKD.initial : INITIAL_BUDGET, nextId: 1,
    stations: [], lines: [], trains: [], queues: {}, egress: [],
    growth: Object.fromEntries(city.districts.map((area) => [area.id, Number(area.opens === 1)])),
    carry: {}, districtDemand: {}, stationActivity: {}, today: blankTotals(), lifetime: blankTotals(), history: [],
    hourArrivals: 0, hourBalance: 0, milestones: [], revision: 0,
    ...(city.hongKong ? { hongKong: blankOperations(), infrastructure: {}, fareBook: { changes: [{ minute: 0, policy: defaultFarePolicy(clock) }] } } : {}),
  }
}

export function advanceGame(previous: GameState, minutes: number): GameState {
  const steps = Math.floor(minutes / TICK)
  if (!Number.isFinite(steps) || steps <= 0) return previous
  const city = getCity(previous.cityId)
  const game: GameState = {
    ...previous, lines: previous.lines.map((line) => ({ ...line })),
    trains: structuredClone(previous.trains), queues: structuredClone(previous.queues),
    ...(previous.blockReleases ? { blockReleases: { ...previous.blockReleases } } : {}),
    egress: previous.egress.slice(), carry: { ...previous.carry },
    stationActivity: structuredClone(previous.stationActivity),
    districtDemand: { ...previous.districtDemand }, today: { ...previous.today }, lifetime: { ...previous.lifetime },
    milestones: previous.milestones.slice(),
    ...(previous.hongKong ? { hongKong: structuredClone(previous.hongKong) } : {}),
    ...(previous.borderNetwork ? { borderNetwork: structuredClone(previous.borderNetwork) } : {}),
  }
  let access: Record<string, DistrictAccess> | undefined
  let trackLength: number | undefined
  let coverage: number | undefined
  let construction = workSignature(game)
  let service = game.hongKong ? servicePeriodKey(game) : ''
  let closing = nextProjectClose(game)
  for (let i = 0; i < steps; i++) {
    if (game.minute + TICK === closing) {
      observeProjects(game, dayReport(game, closing))
      closing = Math.min(Infinity, ...(game.projects ?? []).filter((project) => project.ends > closing && project.ends % DAY)
        .map((project) => project.ends))
    }
    if ((game.minute + TICK) % DAY === 0) rememberDay(game, dayReport(game, game.minute + TICK))
    game.minute += TICK
    if (game.minute % DAY === 0 && game.hongKong) {
      const previousActivity = game.hongKong.lineActivity
      game.hongKong = blankOperations()
      game.today = blankTotals()
      game.stationActivity = {}
      game.districtDemand = {}
      if (game.blockReleases) for (const [id, release] of Object.entries(game.blockReleases)) {
        if (release <= game.minute) delete game.blockReleases[id]
      }
      const pending = workSignature(game)
      if (pending !== construction) { access = undefined; construction = pending }
      for (const line of game.lines) {
        const purchased = reviewFleet(game, line, false, previousActivity[line.id])
        if (purchased) access = undefined
        recordOpeningFleet(game, line, purchased)
      }
      coverage = undefined
    }
    processPassengers(game)
    operateTrains(game, TICK)
    if (game.minute % 1 !== 0) continue
    if (game.hongKong) {
      const period = servicePeriodKey(game)
      if (period !== service) { access = undefined; coverage = undefined; service = period }
    }
    if (!access) {
      const served = servedStationIds(game)
      access = cachedAccess(city, game, served)
    }
    trackLength ??= game.lines.reduce((length, line) => length + lineLength(line), 0)
    if (coverage === undefined) {
      const reach = cityCoverage(city, game, access)
      coverage = reach.coverage
      if (game.hongKong) {
        const earlier = game.hongKong.extent
        game.hongKong.extent = { population: reach.population, coveredPopulation: Math.max(earlier?.coveredPopulation ?? 0,
          Math.round(coverage * reach.population)), coveredJobs: Math.max(earlier?.coveredJobs ?? 0, Math.round(reach.jobCoverage * reach.jobs)),
          fleet: earlier?.fleet ?? 0 }
      }
    }
    applyOperatingMinute(game, coverage, trackLength)
    grantMilestones(game, coverage)
    if (game.minute % 60 === 0) {
      const balance = netOperating(game.lifetime)
      game.history = [...game.history.slice(-47), {
        minute: game.minute, arrivals: game.lifetime.arrived - game.hourArrivals, coverage,
        balance: balance - game.hourBalance,
      }]
      game.hourArrivals = game.lifetime.arrived
      game.hourBalance = balance
    }
    if (game.minute % DAY === 0 && !game.hongKong) {
      game.today = blankTotals()
      game.stationActivity = {}
      game.growth = { ...game.growth }
      developCity(city, game, Object.fromEntries(Object.entries(access).map(([id, value]) => [id, value.fraction])))
      coverage = undefined
    }
    if (game.minute % DEMAND_INTERVAL === 0) generateDemand(city, game, access)
  }
  return game
}

const activeAccess = new WeakMap<GameState['stations'], { key: string; access: Record<string, DistrictAccess> }>()
function cachedAccess(city: ReturnType<typeof getCity>, game: GameState, served: Set<string>) {
  if (!city.hongKong) return getDistrictAccess(city, game.stations.filter((station) => served.has(station.id)))
  const key = [...served].join('|')
  const prior = activeAccess.get(game.stations)
  if (prior?.key === key) return prior.access
  const access = getDistrictAccess(city, game.stations.filter((station) => served.has(station.id)))
  activeAccess.set(game.stations, { key, access })
  return access
}
