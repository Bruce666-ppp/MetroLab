import { addCalendarMonths, calendarDayType, DAY } from './calendar.ts'
import { borderProfile } from './borderHistory.ts'
import { historicalProfile } from './hkHistory.ts'
import { demandWindows } from './hongKongDemand.ts'
import { nextProjectClose } from './projects.ts'
import { combineReports, dayReport, emptyReport, rememberDay, reportDifference, totalsBetween } from './reports.ts'
import { advanceGame } from './simulation.ts'
import type { GameState, OperatingReport, PassengerGroup, Totals } from './types.ts'
import { workSignature } from './works.ts'

export type AdvanceMonths = 1 | 3 | 12
export interface CalendarProgress { minute: number; target: number; fraction: number }
interface Sample { duration: number; state: GameState; record: OperatingReport; delta: Totals }

const defer = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const waitingAndOnboard = (game: GameState) => [...Object.values(game.queues).flat(), ...game.egress, ...game.trains.flatMap((train) => train.loads)]
  .reduce((sum, group) => sum + group.count, 0)

function applySample(game: GameState, sample: Sample) {
  const source = sample.state
  const target = game.minute + sample.duration
  const shift = target - source.minute
  const redate = (group: PassengerGroup) => ({ ...group, started: group.started + shift, readyAt: group.readyAt + shift,
    ...(group.reconsiderAfter === undefined ? {} : { reconsiderAfter: group.reconsiderAfter + shift }) })
  const next: GameState = {
    ...game, minute: target, today: { ...source.today }, carry: { ...source.carry }, stationActivity: structuredClone(source.stationActivity),
    districtDemand: { ...source.districtDemand }, hongKong: structuredClone(source.hongKong),
    trains: source.trains.map((train) => ({ ...train, loads: train.loads.map(redate) })),
    ...(source.blockReleases ? { blockReleases: Object.fromEntries(Object.entries(source.blockReleases)
      .filter(([, time]) => time > source.minute).map(([id, time]) => [id, time + shift])) } : {}),
    queues: Object.fromEntries(Object.entries(source.queues).map(([id, groups]) => [id, groups.map(redate)])),
    ...(source.borderNetwork ? { borderNetwork: { waiting: source.borderNetwork.waiting.map((group) =>
      ({ ...group, readyAt: group.readyAt + shift, requestedAt: group.requestedAt + shift })) } } : {}),
    egress: source.egress.map(redate), lines: game.lines.map((line, i) => ({
      ...line, releaseAt: source.lines[i].releaseAt + shift,
      ...(source.lines[i].routeReleases ? { routeReleases: Object.fromEntries(Object.entries(source.lines[i].routeReleases!)
        .map(([service, time]) => [service, time + shift])) } : {}),
    })),
  }
  for (const activity of Object.values(next.hongKong?.lineActivity ?? {})) if (activity.terminalTimes) {
    activity.terminalTimes = Object.fromEntries(Object.entries(activity.terminalTimes).map(([key, time]) => [key, time + shift]))
  }
  const delta = { ...sample.delta, construction: 0, stationCapital: 0, trackCapital: 0, demolitionCapital: 0,
    fleetCapital: 0, salvage: 0, rewards: 0 }
  // Reconcile the carried cohorts when adjacent days have different demand profiles.
  const unmet = Math.max(0, delta.demand + waitingAndOnboard(game) - waitingAndOnboard(next) - delta.arrived)
  const correction = unmet - delta.unmet
  delta.unmet = unmet
  next.lifetime = Object.fromEntries((Object.keys(delta) as (keyof Totals)[])
    .map((key) => [key, game.lifetime[key] + delta[key]])) as unknown as Totals
  next.funds = game.funds + delta.fares + delta.subsidy - delta.expenses
  next.hourArrivals = next.lifetime.arrived
  next.hourBalance = next.lifetime.fares + next.lifetime.subsidy - next.lifetime.expenses
  const firstHour = game.minute - 1440
  next.history = game.history.filter((hour) => hour.minute > firstHour)
    .concat(source.history.filter((hour) => hour.minute > source.minute - DAY)
      .map((hour) => ({ ...hour, minute: hour.minute + shift }))).slice(-48)
  const record: OperatingReport = { ...sample.record, from: game.minute, to: target, estimatedDays: 1,
    totals: { ...sample.record.totals, rewards: 0, unmet: Math.max(0, sample.record.totals.unmet + correction) },
    alternatives: { ...sample.record.alternatives, bus: Math.max(0, sample.record.alternatives.bus + correction) } }
  rememberDay(next, record)
  return { game: next, record }
}

function sampleKey(game: GameState) {
  const tomorrow = { ...game, minute: game.minute + DAY }
  if (nextProjectClose(game) < tomorrow.minute) return
  const profile = historicalProfile(game).key
  const works = workSignature(game)
  const border = borderProfile(game).key
  if (historicalProfile(tomorrow).key !== profile || workSignature(tomorrow) !== works || borderProfile(tomorrow).key !== border) return
  if (game.lines.some(({ operations }) => operations?.mode === 'auto' && operations.reviewAt !== undefined &&
    operations.reviewAt <= tomorrow.minute) || game.trains.some((train) => train.retiring || train.reassign)) return
  const fleet = game.trains.map((train) => [train.id, train.routeId, train.loopDirection, train.active, train.reserve, train.capacity, train.speed]).join('|')
  const plans = game.lines.map(({ operations }) => {
    const plan = operations?.plan
    return plan ? [plan.first, plan.last, ...plan.duties.map((duty) =>
      [duty.key, ...demandWindows.map((period) => [duty.bands[period].trains, duty.bands[period].interval])])] : []
  })
  return profile + ':' + calendarDayType(game, true) + ':' + calendarDayType({ ...game, minute: game.minute - DAY }, true) +
    ':' + border + ':' + works + ':' + JSON.stringify(plans) + ':' + fleet
}

/** Samples exact operating days by historical profile and day type, then replays
 * their measured accounts and cohorts for comparable dates within this advance. */
export async function runCalendarAdvance(initial: GameState, months: AdvanceMonths, options: {
  cancelled?: () => boolean; progress?: (value: CalendarProgress) => void; exact?: boolean
} = {}) {
  const target = addCalendarMonths(initial, months)
  let game = initial
  let report = emptyReport(game.minute)
  const samples = new Map<string, Sample>()
  let lastYield = performance.now()
  while (game.minute < target) {
    if (options.cancelled?.()) return
    const start = game
    const boundary = (Math.floor(start.minute / DAY) + 1) * DAY
    const end = Math.min(boundary, target)
    const day = end - start.minute === DAY
    const key = !options.exact && game.hongKong && day ? sampleKey(start) : undefined
    const known = key && samples.get(key)
    let record: OperatingReport
    if (known) {
      const next = applySample(game, known)
      game = next.game
      record = next.record
    } else {
      const before = dayReport(start)
      while (game.minute < end) {
        if (options.cancelled?.()) return
        game = advanceGame(game, Math.min(end - game.minute, 45))
        if (performance.now() - lastYield > 50) {
          options.progress?.({ minute: game.minute, target, fraction: (game.minute - initial.minute) / (target - initial.minute) })
          await defer()
          lastYield = performance.now()
        }
      }
      const closed = end === boundary ? game.operatingBook?.periods.day : undefined
      record = reportDifference(before, closed ?? dayReport(game))
      if (key && closed) samples.set(key, { duration: DAY, state: game, record: closed, delta: totalsBetween(start.lifetime, game.lifetime) })
    }
    report = combineReports(report, record)
    if (performance.now() - lastYield > 50) {
      options.progress?.({ minute: game.minute, target, fraction: (game.minute - initial.minute) / (target - initial.minute) })
      await defer()
      lastYield = performance.now()
    }
  }
  if (options.cancelled?.()) return
  // Calendar endpoints can include a midnight pulse from the following period.
  // Use ledger deltas so the summary always reconciles to the committed save.
  report = { ...report, to: target, totals: totalsBetween(initial.lifetime, game.lifetime) }
  options.progress?.({ minute: target, target, fraction: 1 })
  return { game: { ...game, operatingBook: { ...game.operatingBook, periods: game.operatingBook?.periods ?? {}, lastAdvance: report } }, report }
}
