import { applyAction } from './actions.ts'
import { borderTotals } from './borderAccounts.ts'
import { borderProfile } from './borderHistory.ts'
import type { Action } from './actions.ts'
import { addCalendarMonths, calendarDayType, DAY, TICK } from './calendar.ts'
import { blankTotals } from './economy.ts'
import { activeFare } from './fares.ts'
import type { FareMode, FarePolicy } from './fares.ts'
import { previewFleet, reviewFleet } from './fleetPlanning.ts'
import { historicalProfile } from './hkHistory.ts'
import { quoteBranch, quoteLine } from './planning.ts'
import { captureProject, projectCapital } from './projects.ts'
import type { ProjectPrediction, ProjectRecord } from './projects.ts'
import { dayReport, expenseCategories } from './reports.ts'
import { advanceGame, blankOperations } from './simulation.ts'
import type { GameState, LineReport, OperatingReport, Totals } from './types.ts'
import { resetTrain } from './trains.ts'
import { workSignature } from './works.ts'

export type ForecastMonths = 1 | 3 | 12 | 60
export type ForecastExpenses = Record<typeof expenseCategories[number], number>
export interface ServiceForecast {
  trips: number
  crossBorderTrips: number
  boardings: number
  peak: number
  fares: number
  expenses: number
  breakdown: ForecastExpenses
  satisfaction?: number
  peakLoad: number
  minutesSaved: number
}
export interface OperatingForecast {
  from: number
  to: number
  days: number
  sampleDays: number
  policy: FareMode | 'legacy'
  total: ServiceForecast
  lines: Record<string, ServiceForecast>
  transfers: number
  demand: number
  waitMinutes: number
  utilization: number
  population: number
  jobs: number
  fleet: number
  requiredFleet: number
  peakInterval?: number
  offPeakInterval?: number
}
export interface FareComparison { current: OperatingForecast; proposed: OperatingForecast; purchase: number }
export type ConstructionAction = Extract<Action, { type: 'saveLine' | 'saveBranch' }>
export interface ConstructionForecast {
  project: ProjectRecord
  prediction: ProjectPrediction
}

const emptyService = (): ServiceForecast => ({
  trips: 0, crossBorderTrips: 0, boardings: 0, peak: 0, fares: 0, expenses: 0, peakLoad: 0, minutesSaved: 0,
  breakdown: { energy: 0, crew: 0, vehicleMaintenance: 0, railMaintenance: 0, stationCosts: 0 },
})
type Experience = { count: number; score: number }
const experienceAverage = ({ count, score }: Experience) => count >= 20 ? score / count : undefined
type Account = Pick<Totals, 'fares' | 'expenses'> & Partial<ForecastExpenses>
function account(service: ServiceForecast, values: Account, days: number) {
  service.fares += values.fares * days
  service.expenses += values.expenses * days
  for (const category of expenseCategories) service.breakdown[category] += (values[category] ?? 0) * days
}
function lineSample(service: ServiceForecast, row: LineReport, days: number) {
  service.trips += (row.arrivals ?? 0) * days
  service.crossBorderTrips += (row.crossBorderArrivals ?? 0) * days
  service.boardings += row.boarded * days
  service.peak += (row.peak ?? 0) * days
  service.peakLoad = Math.max(service.peakLoad, row.load ?? 0)
  account(service, row, days)
}

function prepareDay(source: GameState, minute: number) {
  const game = structuredClone(source)
  game.minute = minute
  game.queues = {}
  delete game.borderNetwork
  game.egress = []
  game.carry = {}
  game.blockReleases = {}
  game.hongKong = blankOperations()
  game.operatingBook = undefined
  game.projects = undefined
  game.stationActivity = {}
  game.districtDemand = {}
  game.today = blankTotals()
  for (const line of game.lines) {
    line.releaseAt = minute
    delete line.routeReleases
  }
  for (const train of game.trains) {
    train.loads = []
    if (game.lines.some((line) => line.id === train.lineId)) resetTrain(train)
  }
  for (const line of game.lines) reviewFleet(game, line, true, source.hongKong?.lineActivity[line.id])
  return game
}

function serviceIntervals(game: GameState) {
  const plans = game.lines.flatMap(({ operations }) => operations?.plan ? [operations.plan] : [])
  const requiredFleet = game.lines.reduce((sum, line) => {
    const ops = line.operations
    const suggestion = ops?.mode === 'manual' && ops.plan ? previewFleet(game, line, { ...ops.settings, fleet: undefined }) : undefined
    return sum + (suggestion?.required ?? ops?.plan?.required ?? 0)
  }, 0)
  const intervals = (band: 'morning' | 'midday') => {
    const values = plans.flatMap((plan) => plan.duties.flatMap((duty) => duty.bands[band].interval ?? []))
    return values.length ? values.reduce((total, minutes) => total + minutes, 0) / values.length : undefined
  }
  const peakInterval = intervals('morning'), offPeakInterval = intervals('midday')
  return { fleet: game.trains.filter((train) => !train.retiring).length, requiredFleet,
    ...(peakInterval === undefined ? {} : { peakInterval }), ...(offPeakInterval === undefined ? {} : { offPeakInterval }) }
}

function sampleDates(game: GameState, start: number, end: number) {
  const dates = new Map<string, { minute: number; days: number }>()
  for (let minute = Math.floor(start / DAY) * DAY; minute < end; minute += DAY) {
    const civilDay = { ...game, minute }
    const days = (Math.min(end, minute + DAY) - Math.max(start, minute)) / DAY
    const key = [historicalProfile(civilDay).key, borderProfile(civilDay).key, calendarDayType(civilDay, true), workSignature(civilDay)].join('|')
    const sample = dates.get(key)
    if (sample) sample.days += days
    else dates.set(key, { minute, days })
  }
  return [...dates.values()]
}

const yieldToWorker = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
export async function forecastOperations(game: GameState, months: ForecastMonths, options: {
  start?: number; progress?: (fraction: number) => void
} = {}): Promise<OperatingForecast> {
  const from = options.start ?? game.minute
  const to = addCalendarMonths({ ...game, minute: from }, months)
  const dates = sampleDates(game, from, to)
  const opening = prepareDay(game, from)
  const result: OperatingForecast = { from, to, days: (to - from) / DAY, sampleDays: dates.length, policy: activeFare(game)?.mode ?? 'legacy',
    total: emptyService(), lines: {}, transfers: 0, demand: 0, waitMinutes: 0, utilization: 0, population: 0, jobs: 0,
    ...serviceIntervals(opening) }
  const experience = new Map<string, Experience>()
  let weightedSeats = 0, weightedPassengers = 0, time = 0, lastYield = performance.now()
  const collect = (report: OperatingReport, days: number) => {
    const { total } = result
    account(total, report.totals, days)
    total.trips += report.totals.arrived * days
    total.crossBorderTrips += borderTotals(report.border).rail * days
    total.boardings += report.boardings * days
    total.peak += Object.values(report.lines ?? {}).reduce((sum, row) => sum + (row.peak ?? 0), 0) * days
    result.transfers += report.totals.transfers * days
    result.demand += report.totals.demand * days
    result.waitMinutes += report.waitMinutes * days
    result.population = Math.max(result.population, report.extent?.coveredPopulation ?? 0)
    result.jobs = Math.max(result.jobs, report.extent?.coveredJobs ?? 0)
    for (const row of Object.values(report.segments)) {
      weightedSeats += row.seats * days
      weightedPassengers += row.passengers * days
      total.peakLoad = Math.max(total.peakLoad, row.peak)
    }
    for (const [id, row] of Object.entries(report.lines ?? {})) lineSample(result.lines[id] ??= emptyService(), row, days)
    const book = report.satisfaction
    if (!book) return
    for (const [id, slice] of [['network', book.network] as const, ...Object.entries(book.lines)]) {
      const rolling = experience.get(id) ?? { count: 0, score: 0 }
      rolling.count += slice.count * days
      rolling.score += slice.score * days
      experience.set(id, rolling)
      const service = id === 'network' ? total : result.lines[id]
      if (service) service.minutesSaved += slice.minutesSaved * days
    }
  }
  for (const [index, { minute, days }] of dates.entries()) {
    let state = prepareDay(game, minute)
    const end = minute + DAY - TICK
    while (state.minute < end) {
      state = advanceGame(state, Math.min(60, end - state.minute))
      if (performance.now() - lastYield > 50) {
        options.progress?.((index + (state.minute - minute) / DAY) / dates.length)
        await yieldToWorker()
        lastYield = performance.now()
      }
    }
    const report = dayReport(state, minute + DAY)
    collect(report, days)
    time += DAY
  }
  result.utilization = weightedSeats ? weightedPassengers / weightedSeats : 0
  const networkRating = experienceAverage(experience.get('network') ?? { count: 0, score: 0 })
  if (networkRating !== undefined) result.total.satisfaction = networkRating
  for (const [id, line] of Object.entries(result.lines)) {
    const rolling = experience.get(id)
    const score = rolling && experienceAverage(rolling)
    if (score !== undefined) line.satisfaction = score
  }
  options.progress?.(time ? 1 : 0)
  return result
}

export async function forecastFare(game: GameState, policy: FarePolicy, progress?: (fraction: number) => void): Promise<FareComparison | undefined> {
  const change = applyAction(game, { type: 'setFarePolicy', policy })
  if (!change.game) return
  const current = await forecastOperations(game, 1, { progress: (fraction) => progress?.(fraction / 2) })
  const proposed = await forecastOperations(change.game, 1, { progress: (fraction) => progress?.(.5 + fraction / 2) })
  return { current, proposed, purchase: change.procurement ?? 0 }
}

export async function forecastConstruction(game: GameState, command: ConstructionAction, months: ForecastMonths,
  progress?: (fraction: number) => void): Promise<ConstructionForecast | undefined> {
  const built = applyAction(game, command)
  if (!built.game || !built.id) return
  const line = built.game.lines.find((entry) => entry.id === built.id)!
  const old = game.lines.find((entry) => entry.id === command.id)
  const quote = command.type === 'saveBranch' ? quoteBranch(game, old, command.design, command.location, command.branchId) :
    quoteLine(game, command.design, old)
  const saved = built.game.projects?.find((entry) => entry.id === built.projectId)
  const project = saved ?? captureProject(built.game, line, quote, built.procurement ?? 0)
  const opening = prepareDay(built.game, project.opens)
  if (project.opens > game.minute) {
    project.capital = projectCapital(quote, built.cost, project.capital.fleet + opening.lifetime.fleetCapital - built.game.lifetime.fleetCapital)
    const plan = opening.lines.find((entry) => entry.id === built.id)?.operations?.plan
    if (plan) project.fleet = plan
  }
  const baseline = await forecastOperations(game, months, { start: project.opens, progress: (fraction) => progress?.(fraction / 2) })
  const report = await forecastOperations(built.game, months, { start: project.opens, progress: (fraction) => progress?.(.5 + fraction / 2) })
  return { project, prediction: { baseline, report } }
}

export async function forecastOpening(game: GameState, project: ProjectRecord,
  progress?: (fraction: number) => void): Promise<ProjectPrediction> {
  return { report: await forecastOperations(game, 1, { start: project.opens, progress }) }
}
