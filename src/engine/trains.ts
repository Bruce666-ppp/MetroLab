import { sectionAt } from './alignment.ts'
import { DWELL, nextStop, TRAIN_SPEED, trainLoad } from './network.ts'
import { HKD, lineActivity, post, postExpense } from './economy.ts'
import { isPeak } from './hongKongDemand.ts'
import { priceScale } from './hkHistory.ts'
import { admitGroup, trackStationActivity } from './passengers.ts'
import { routeFor, serviceKey } from './services.ts'
import { motionAt, nearestOnTrack, pointOnTrack, timeAtDistance, trackProfile } from './track.ts'
import type { GameState, Line, PassengerGroup, Station, TrackSection, Train } from './types.ts'
import { serviceOpen } from './works.ts'

export const CAPACITY = 96
const OPERATING_COST = 85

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
}

function unload(game: GameState, train: Train, stationId: string) {
  let leaving = 0
  train.loads = train.loads.filter((group) => {
    if (group.legs[0].alight !== stationId) return true
    leaving += group.count
    trackStationActivity(game, stationId, 'alighted', group.count)
    const legs = group.legs.slice(1)
    if (legs.length) {
      const transferred = admitGroup(game, stationId, { ...group, legs, readyAt: game.minute + 2.5 })
      if (legs[0].lineId !== train.lineId) {
        post(game, 'transfers', transferred)
        trackStationActivity(game, stationId, 'transferred', transferred)
      }
    } else {
      game.egress.push({ ...group, legs, readyAt: game.minute + group.egress })
    }
    return false
  })
  return leaving
}

function board(game: GameState, train: Train, stationId: string) {
  const queue = game.queues[stationId]
  if (!queue?.length) return
  let seats = train.capacity - trainLoad(train)
  const remaining: PassengerGroup[] = []
  for (const group of queue) {
    const leg = group.legs[0]
    const eligible = seats > 0 && group.readyAt <= game.minute && leg.lineId === train.lineId &&
      leg.routeId === train.routeId && leg.direction === train.direction
    if (!eligible) {
      remaining.push(group)
      continue
    }
    const boarded = Math.min(seats, group.count)
    trackStationActivity(game, stationId, 'boarded', boarded)
    if (game.hongKong) {
      game.hongKong.waitMinutes = (game.hongKong.waitMinutes ?? 0) + (game.minute - group.readyAt) * boarded
      game.hongKong.boardings = (game.hongKong.boardings ?? 0) + boarded
    }
    const stats = lineActivity(game, train.lineId)
    if (stats) {
      stats.boarded += boarded
      if (isPeak(game)) stats.peak += boarded
    }
    train.loads.push({ ...group, count: boarded })
    seats -= boarded
    if (boarded < group.count) remaining.push({ ...group, count: group.count - boarded })
  }
  game.queues[stationId] = remaining
}

export function operateTrains(game: GameState, elapsed: number) {
  const lines = new Map(game.lines.map((line) => [line.id, line]))
  for (const train of game.trains) {
    if (!train.active) continue
    const line = lines.get(train.lineId)
    if (!line || !serviceOpen(line, game.minute, train.routeId)) continue
    const route = routeFor(line, train.routeId)
    if (!route) continue
    const timeBefore = train.remaining
    train.remaining = Math.max(0, timeBefore - elapsed)
    if (game.hongKong && train.phase === 'travel') {
      const section = sectionAt(route, train.at, train.direction)!
      const profile = trackProfile(section, train.speed, train.direction)
      const before = motionAt(profile, profile.duration * (1 - timeBefore / train.duration)).offset
      const after = motionAt(profile, profile.duration * (1 - train.remaining / train.duration)).offset
      postExpense(game, Math.max(0, Math.round((after - before) / 100 * HKD.travelCostKm * priceScale(game))), line.id)
    }
    if (train.remaining > 0) continue
    if (train.phase === 'travel') {
      train.at = nextStop(route, train.at, train.direction)
      const leaving = unload(game, train, route.stops[train.at])
      train.phase = 'dwell'
      train.duration = DWELL + Math.min(0.75, leaving / 120)
      train.remaining = train.duration
      continue
    }
    if (!route.circular) {
      if (train.at === 0) train.direction = 1
      if (train.at === route.stops.length - 1) train.direction = -1
    }
    const service = serviceKey(route, train.direction)
    if (train.at === 0 && game.minute < (service ? line.routeReleases?.[service] ?? 0 : line.releaseAt)) continue
    const section = sectionAt(route, train.at, train.direction)
    if (!section) continue
    board(game, train, route.stops[train.at])
    const stats = lineActivity(game, line.id)
    if (stats) {
      stats.departures++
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
    if (train.at === 0) {
      const release = game.minute + line.headway
      if (service) line.routeReleases = { ...line.routeReleases, [service]: release }
      else line.releaseAt = release
    }
    train.phase = 'travel'
    train.duration = trackProfile(section, train.speed, train.direction).duration
    train.remaining = train.duration
  }
}

export function trainPosition(train: Train, line: Line, stations: Map<string, Station>, progress = 1 - train.remaining / train.duration) {
  const route = routeFor(line, train.routeId)
  const from = route && stations.get(route.stops[train.at])?.position
  if (!from) return undefined
  const section = train.phase === 'travel' ? sectionAt(route, train.at, train.direction) : undefined
  if (!section) return { ...from, angle: 0, velocity: 0 }
  const profile = trackProfile(section, train.speed, train.direction)
  const { offset, velocity } = motionAt(profile, profile.duration * progress)
  const point = pointOnTrack(section.pieces, train.direction === 1 ? offset : profile.length - offset)!
  return { ...point, angle: point.angle + (train.direction === 1 ? 0 : 180), velocity }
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
  const oldProfile = trackProfile(original, train.speed, train.direction)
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
  const profile = trackProfile(target, train.speed, train.direction)
  const offset = splitSection ? routeOffset : routeOffset / oldProfile.length * profile.length
  train.duration = profile.duration
  train.remaining = Math.max(0, profile.duration - timeAtDistance(profile, offset))
}
