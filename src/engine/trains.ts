import { sectionAt } from './alignment.ts'
import { recordBorderBoarding } from './borderAccounts.ts'
import { calendarYear, TICK } from './calendar.ts'
import { assignDuty, retireStabledTrains } from './fleetPlanning.ts'
import { DWELL, nextStop, TRAIN_SPEED, trainLoad } from './network.ts'
import { HKD, lineActivity, post, postExpense } from './economy.ts'
import { addFareSection, fareSection } from './fares.ts'
import { isPeak } from './hongKongDemand.ts'
import { priceScale } from './hkHistory.ts'
import { admitGroup, trackStationActivity } from './passengers.ts'
import { stock } from './rollingStock.ts'
import { serviceSpan } from './satisfaction.ts'
import { firstService, lastService, movingService, passengerFleet, runningBand, terminalRecovery, trainDutyKey } from './servicePlan.ts'
import type { ServiceBand } from './servicePlan.ts'
import { routeFor, serviceKey } from './services.ts'
import { motionAt, nearestOnTrack, pointOnTrack, timeAtDistance, trackLength, trackProfile } from './track.ts'
import type { GameState, Line, PassengerGroup, Station, TrackSection, Train } from './types.ts'
import { serviceOpen } from './works.ts'

export const CAPACITY = 96
const OPERATING_COST = 85
export const serviceProfile = (section: TrackSection, train: Train, direction = train.direction) =>
  trackProfile(section, train.speed, direction, train.vehicle ? stock[train.vehicle.model] : undefined)

export function makeTrain(lineId: string, number: number, hongKong = false): Train {
  return {
    id: 'train-' + number, lineId, number, active: true, capacity: hongKong ? HKD.capacity : CAPACITY, speed: TRAIN_SPEED,
    operatingCost: hongKong ? HKD.crewMinute : OPERATING_COST, at: 0, direction: 1, phase: 'dwell', remaining: DWELL, duration: DWELL, loads: [],
  }
}

export function resetTrain(train: Train) {
  train.at = 0
  train.direction = train.loopDirection ?? 1
  train.phase = 'dwell'
  train.duration = DWELL
  train.remaining = DWELL
  delete train.reassign
}

function unload(game: GameState, train: Train, stationId: string) {
  let leaving = 0
  train.loads = train.loads.filter((group) => {
    if (group.legs[0].alight !== stationId) return true
    leaving += group.count
    trackStationActivity(game, stationId, 'alighted', group.count)
    const legs = group.legs.slice(1)
    if (legs.length) {
      const transferTime = game.hongKong && legs[0].lineId !== train.lineId ? 4 : 2.5
      const transferred = admitGroup(game, stationId, { ...group, legs, readyAt: game.minute + transferTime,
        ...(game.hongKong ? { boardingDenied: false, reconsiderAfter: game.minute + transferTime + 12 } : {}) })
      if (legs[0].lineId !== train.lineId) {
        post(game, 'transfers', transferred)
        trackStationActivity(game, stationId, 'transferred', transferred)
      }
    } else {
      if (game.hongKong) trackStationActivity(game, stationId, 'exited', group.count)
      game.egress.push({ ...group, legs, readyAt: game.minute + group.egress })
    }
    return false
  })
  return leaving
}

function board(game: GameState, train: Train, stationId: string, headway: number, span: number) {
  const queue = game.queues[stationId]
  if (!queue?.length) return
  let seats = train.capacity - trainLoad(train)
  const peak = !!game.hongKong && isPeak(game)
  const remaining: PassengerGroup[] = []
  for (const group of queue) {
    const leg = group.legs[0]
    const eligible = group.readyAt <= game.minute && leg.lineId === train.lineId &&
      leg.routeId === train.routeId && leg.direction === train.direction
    if (!eligible) {
      remaining.push(group)
      continue
    }
    const boarded = Math.min(seats, group.count)
    if (boarded < group.count) {
      const denial = game.hongKong ? { boardingDenied: true, reconsiderAfter: group.reconsiderAfter ?? game.minute + 8 } : {}
      if (game.hongKong && !group.boardingDenied) {
        const denied = group.count - boarded
        trackStationActivity(game, stationId, 'boardingDenied', denied)
        const stats = lineActivity(game, train.lineId)!
        stats.boardDenied = (stats.boardDenied ?? 0) + denied
      }
      remaining.push({ ...group, count: group.count - boarded, ...denial })
    }
    if (!boarded) continue
    recordBorderBoarding(game, group, boarded, (train.capacity - seats + boarded) / train.capacity)
    trackStationActivity(game, stationId, 'boarded', boarded)
    if (peak) trackStationActivity(game, stationId, 'peakBoarded', boarded)
    if (game.hongKong) {
      game.hongKong.waitMinutes = (game.hongKong.waitMinutes ?? 0) + (game.minute - group.readyAt) * boarded
      game.hongKong.boardings = (game.hongKong.boardings ?? 0) + boarded
    }
    const stats = lineActivity(game, train.lineId)
    if (stats) {
      stats.boarded += boarded
      if (peak) stats.peak += boarded
    }
    const riddenLines = game.hongKong && !group.riddenLines?.includes(train.lineId) ?
      [...(group.riddenLines ?? []), train.lineId] : group.riddenLines
    const trip = group.experience
    train.loads.push({ ...group, count: boarded, ...(riddenLines ? { riddenLines } : {}), ...(trip ? { experience: { ...trip,
      wait: trip.wait + game.minute - group.readyAt, headway: trip.headway + headway, span: trip.span + span, boardings: trip.boardings + 1 } } : {}) })
    seats -= boarded
  }
  game.queues[stationId] = remaining
}

function trackAvailable(game: GameState, section: TrackSection, train: Train, duration: number) {
  if (!section.rails?.length || !game.hongKong) return true
  const releases = game.blockReleases ??= {}
  const refs = train.direction === 1 ? section.rails : section.rails.slice().reverse()
  const keys = refs.map((ref) => ref.id + ':' + (ref.direction * train.direction))
  if (keys.some((key) => (releases[key] ?? 0) > game.minute)) return false
  const gap = calendarYear(game) < 2000 ? 2 : 1.5
  const lengths = refs.map(({ id }) => game.infrastructure?.[id] ? trackLength(game.infrastructure[id].pieces) : 0)
  const total = lengths.reduce((sum, length) => sum + length, 0)
  let traversed = 0
  keys.forEach((key, index) => {
    traversed += lengths[index]
    releases[key] = game.minute + Math.max(gap, (total ? duration * traversed / total : duration) + TICK)
  })
  return true
}

function rosterFor(game: GameState, lines: Map<string, Line>) {
  const bands = new Map<string, Map<string, ServiceBand>>()
  for (const line of lines.values()) {
    const plan = line.operations?.plan
    if (!plan) continue
    const period = runningBand(game, plan)
    bands.set(line.id, new Map(period ? plan.duties.map((duty) => [duty.key, duty.bands[period]]) : []))
  }
  const used = new Map<ServiceBand, number>()
  const roster = new Map<Train, ServiceBand>()
  for (const train of game.trains) {
    if (!passengerFleet(train)) continue
    const line = lines.get(train.lineId)
    if (!line || !serviceOpen(line, game.minute, train.routeId)) continue
    const band = bands.get(line.id)?.get(trainDutyKey(line, train))
    if (!band) continue
    const count = used.get(band) ?? 0
    if (count >= band.trains) continue
    roster.set(train, band)
    used.set(band, count + 1)
  }
  return roster
}

export function operateTrains(game: GameState, elapsed: number) {
  const lines = new Map(game.lines.map((line) => [line.id, line]))
  const roster = rosterFor(game, lines)
  for (const train of game.trains) {
    if (!train.active || train.reserve) continue
    const line = lines.get(train.lineId)
    if (!line) continue
    if (!serviceOpen(line, game.minute, train.routeId)) {
      if (train.retiring) train.parked = true
      continue
    }
    const route = routeFor(line, train.routeId)
    if (!route) continue
    const band = roster.get(train)
    const scheduled = !train.retiring && !train.reassign && (!line.operations?.plan || !!band)
    const terminal = train.at === 0 || !route.circular && train.at === route.stops.length - 1
    if (!scheduled && terminal && train.phase === 'dwell' && !train.loads.length) {
      train.parked = true
      if (train.reassign) {
        const duty = train.reassign
        if (!duty.routeId || serviceOpen(line, game.minute, duty.routeId) && routeFor(line, duty.routeId)) {
          assignDuty(line, train, duty)
          train.remaining = DWELL + terminalRecovery
        }
      }
      continue
    }
    if (train.parked) {
      if (!scheduled) continue
      train.parked = false
    }
    const timeBefore = train.remaining
    train.remaining = Math.max(0, timeBefore - elapsed)
    if (game.hongKong && train.phase === 'travel') {
      const section = sectionAt(route, train.at, train.direction)!
      const profile = serviceProfile(section, train)
      const before = motionAt(profile, profile.duration * (1 - timeBefore / train.duration)).offset
      const after = motionAt(profile, profile.duration * (1 - train.remaining / train.duration)).offset
      const energy = train.vehicle ? stock[train.vehicle.model].kWhPerCarKm * train.vehicle.cars * 2.2 : HKD.travelCostKm
      postExpense(game, Math.max(0, Math.round((after - before) / 100 * energy * priceScale(game))), line.id, 'energy')
    }
    if (train.remaining > 0) continue
    if (train.phase === 'travel') {
      train.at = nextStop(route, train.at, train.direction)
      const leaving = unload(game, train, route.stops[train.at])
      train.phase = 'dwell'
      const reversal = line.operations?.plan && !route.circular && (train.at === 0 || train.at === route.stops.length - 1)
      train.duration = DWELL + Math.min(0.75, leaving / 120) + (reversal ? terminalRecovery : 0)
      train.remaining = train.duration
      continue
    }
    if (!route.circular) {
      if (train.at === 0) train.direction = 1
      if (train.at === route.stops.length - 1) train.direction = -1
    }
    const service = serviceKey(route, train.direction)
    const holdsForDispatch = train.at === 0 || !!line.operations?.plan && terminal
    const releaseKey = train.at === 0 ? service : (service ?? 'main') + ':return'
    if (holdsForDispatch && game.minute < (releaseKey ? line.routeReleases?.[releaseKey] ?? 0 : line.releaseAt)) continue
    const section = sectionAt(route, train.at, train.direction)
    if (!section) continue
    const profile = serviceProfile(section, train)
    if (!trackAvailable(game, section, train, Math.ceil(profile.duration / TICK) * TICK)) continue
    const plan = line.operations?.plan
    if (scheduled) board(game, train, route.stops[train.at], band?.interval ?? line.headway,
      serviceSpan(plan?.first ?? firstService, plan?.last ?? lastService))
    if (game.hongKong && train.loads.length) {
      const load = trainLoad(train) / train.capacity
      const crowdedMinutes = profile.duration * Math.max(0, (load - .55) / .45)
      const { km, harbour } = fareSection(section)
      for (const group of train.loads) {
        const meter = group.fareMeter
        if (meter) group.fareMeter = { ...meter, path: addFareSection(meter.path, train.lineId, km, harbour) }
        const trip = group.experience
        if (trip) group.experience = { ...trip, ride: trip.ride + profile.duration, crowded: trip.crowded + crowdedMinutes }
      }
    }
    const stats = lineActivity(game, line.id)
    if (stats) {
      stats.departures++
      if (holdsForDispatch && scheduled) {
        const key = releaseKey ?? 'main'
        const times = stats.terminalTimes ??= {}
        const previous = times[key]
        if (previous !== undefined && game.minute - previous <= 60) {
          stats.intervalMinutes = (stats.intervalMinutes ?? 0) + game.minute - previous
          stats.countedIntervals = (stats.countedIntervals ?? 0) + 1
        }
        times[key] = game.minute
      }
      const passengers = trainLoad(train)
      if (isPeak(game)) stats.load = Math.max(stats.load, passengers / train.capacity)
      const segments = game.hongKong!.segments ??= {}
      for (const ref of section.rails ?? []) {
        const counts = segments[ref.id] ??= { passengers: 0, seats: 0, peak: 0 }
        counts.passengers += passengers
        counts.seats += train.capacity
        counts.peak = Math.max(counts.peak, passengers / train.capacity)
      }
    }
    if (holdsForDispatch) {
      const release = game.minute + (band?.interval ?? line.headway)
      if (releaseKey) line.routeReleases = { ...line.routeReleases, [releaseKey]: release }
      else line.releaseAt = release
    }
    train.phase = 'travel'
    train.duration = profile.duration
    train.remaining = train.duration
  }
  retireStabledTrains(game)
}

export function trainPosition(train: Train, line: Line, stations: Map<string, Station>, progress = 1 - train.remaining / train.duration) {
  const route = routeFor(line, train.routeId)
  const from = route && stations.get(route.stops[train.at])?.position
  if (!from) return undefined
  const section = train.phase === 'travel' ? sectionAt(route, train.at, train.direction) : undefined
  if (!section) return { ...from, angle: 0, velocity: 0 }
  const profile = serviceProfile(section, train)
  const { offset, velocity } = motionAt(profile, profile.duration * progress)
  const point = pointOnTrack(section.pieces, train.direction === 1 ? offset : profile.length - offset)!
  return { ...point, angle: point.angle + (train.direction === 1 ? 0 : 180), velocity }
}

export function trainJourneyInfo(game: GameState, train: Train, line: Line) {
  const route = routeFor(line, train.routeId)
  if (!route) return
  const direction = !route.circular && train.phase === 'dwell' && train.at === route.stops.length - 1 ? -1 :
    !route.circular && train.phase === 'dwell' && !train.at ? 1 : train.direction
  const section = sectionAt(route, train.at, direction)
  const next = section && route.stops[nextStop(route, train.at, direction)]
  const running = movingService(line, train, game.minute)
  const eta = running && next && section ? game.minute + train.remaining +
    (train.phase === 'dwell' ? serviceProfile(section, train, direction).duration : 0) : undefined
  return { direction, next, eta, running }
}

export function remapTrain(train: Train, before: Line, after: Line, insertion?: {
  section: TrackSection; offset: number; station: string
}) {
  const oldAt = train.at
  const prior = routeFor(before, train.routeId)
  const next = routeFor(after, train.routeId)
  if (!prior || !next) return
  train.at = next.stops.indexOf(prior.stops[oldAt])
  if (train.at < 0) { resetTrain(train); return }
  if (train.phase !== 'travel') return
  const original = sectionAt(prior, oldAt, train.direction)
  if (!original) { resetTrain(train); return }
  const oldProfile = serviceProfile(original, train)
  const progress = motionAt(oldProfile, oldProfile.duration * (1 - train.remaining / train.duration))
  let routeOffset = progress.offset
  const splitSection = insertion && next.stops[nextStop(next, train.at, train.direction)] === insertion.station
  if (splitSection && insertion) {
    const at = pointOnTrack(insertion.section.pieces, insertion.offset)!
    const position = nearestOnTrack(original.pieces, at)!.offset
    const split = train.direction === 1 ? position : oldProfile.length - position
    if (routeOffset > split) {
      train.at = next.stops.indexOf(insertion.station)
      routeOffset -= split
    }
  }
  const target = sectionAt(next, train.at, train.direction)
  if (!target) { resetTrain(train); return }
  if (original === target) return
  const profile = serviceProfile(target, train)
  const offset = splitSection ? routeOffset : routeOffset / oldProfile.length * profile.length
  train.duration = profile.duration
  train.remaining = Math.max(0, profile.duration - timeAtDistance(profile, offset))
}
