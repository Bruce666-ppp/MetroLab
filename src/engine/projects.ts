import { addCalendarMonths, DAY } from './calendar.ts'
import { activeFare } from './fares.ts'
import type { FareMode } from './fares.ts'
import type { OperatingForecast } from './forecast.ts'
import type { LineQuote } from './planning.ts'
import type { OperatingPlan } from './servicePlan.ts'
import type { GameState, Line, LineReport, OperatingReport } from './types.ts'

export const workItems = ['atGrade', 'elevated', 'underground', 'deep', 'mountain', 'water', 'portal', 'station',
  'interchange', 'turnout', 'signals', 'power', 'border', 'other', 'vehicles'] as const
export type WorkItem = typeof workItems[number]
export interface ProjectCapital {
  covers: Record<WorkItem, number>
  construction: number
  fleet: number
  total: number
  km: number
  reusedKm: number
  marineKm: number
  stations: number
  interchanges: number
}
type OpeningFleet = Pick<OperatingPlan, 'model' | 'cars' | 'fleet' | 'reserves' | 'duties'>
export interface ProjectPrediction { report: OperatingForecast; baseline?: OperatingForecast }
export interface ProjectRecord {
  id: string
  lineId: string
  branchId?: string
  builtAt: number
  opens: number
  ends: number
  capital: ProjectCapital
  policy: FareMode | 'legacy'
  fleet?: OpeningFleet
  forecast?: ProjectPrediction
  forecastBasis?: Omit<GameState, 'projects'>
  baseline?: LineReport
  actual?: { through: number; trips: number; fares: number; expenses: number; estimatedDays: number; crossBorderTrips: number }
}

export function openingBasis({ projects, operatingBook, ...game }: GameState): Omit<GameState, 'projects'> {
  return { ...game, queues: {}, egress: [], blockReleases: {}, carry: {}, districtDemand: {}, stationActivity: {},
    history: [], trains: game.trains.map((train) => ({ ...train, loads: [] })),
    ...(game.borderNetwork ? { borderNetwork: { waiting: [] } } : {}) }
}

export function projectCapital(quote: LineQuote, construction: number, fleet: number): ProjectCapital {
  const { infrastructure: out } = quote
  const base = out.atGrade + out.elevated + out.underground
  // These allocations are already part of the modeled guideway cost.
  const signals = Math.round(base * .05)
  const power = Math.round(base * .08)
  const covers: Record<WorkItem, number> = {
    atGrade: Math.round(out.atGrade * .87), elevated: Math.round(out.elevated * .87), underground: Math.round(out.underground * .87),
    deep: Math.round(out.deep), mountain: Math.round(out.mountain), water: Math.round(out.water), portal: Math.round(out.portal),
    station: quote.stationsCost - quote.borderCost, interchange: quote.interchangeCost, turnout: out.turnout,
    signals, power, border: quote.borderCost, other: 0, vehicles: fleet,
  }
  covers.other = construction + fleet - Object.values(covers).reduce((sum, cost) => sum + cost, 0)
  return { covers, construction, fleet, total: construction + fleet, km: quote.length / 100, reusedKm: quote.reusedLength / 100,
    marineKm: quote.marineLength / 100, stations: quote.newStations.length, interchanges: quote.interchanges.length }
}

export function captureProject(game: GameState, line: Line, quote: LineQuote, fleet: number, branchId?: string) {
  const branch = branchId && line.branches?.find((item) => item.id === branchId)
  const opens = Math.max(game.minute, line.works?.end ?? 0, branch ? branch.works?.end ?? 0 : 0)
  const id = line.id + ':' + game.revision
  const plan = line.operations?.plan
  const baseline = opens === game.minute ? game.hongKong?.lineActivity[line.id] : undefined
  const record: ProjectRecord = {
    id, lineId: line.id, builtAt: game.minute, opens, ends: addCalendarMonths({ ...game, minute: opens }, 1),
    capital: projectCapital(quote, quote.cost, fleet), policy: activeFare(game)?.mode ?? 'legacy',
    ...(branchId ? { branchId } : {}), ...(plan ? { fleet: plan } : {}),
    ...(baseline ? { baseline: { ...baseline } } : {}),
  }
  game.projects = [...(game.projects ?? []), record]
  return record
}

export function recordOpeningFleet(game: GameState, line: Line, amount: number) {
  if (!game.projects?.some((entry) => entry.lineId === line.id && entry.opens === game.minute && entry.builtAt < entry.opens)) return
  game.projects = game.projects.map((entry) => {
    if (entry.lineId !== line.id || entry.opens !== game.minute || entry.builtAt >= entry.opens) return entry
    const plan = line.operations?.plan
    const capital = entry.capital
    return { ...entry, ...(plan ? { fleet: plan } : {}), capital: { ...capital, fleet: capital.fleet + amount,
      total: capital.total + amount, covers: { ...capital.covers, vehicles: capital.covers.vehicles + amount } } }
  })
}

export function observeProjects(game: GameState, report: OperatingReport) {
  if (!game.projects?.some((project) => project.opens < report.to && (project.actual?.through ?? project.opens) < report.to &&
      (project.actual?.through ?? project.opens) < project.ends)) return
  game.projects = game.projects.map((project) => {
    const prior = project.actual?.through ?? project.opens
    if (prior >= project.ends || prior >= report.to || project.opens >= report.to || report.to > project.ends) return project
    const row = report.lines?.[project.lineId]
    const baseline = project.opens >= report.from ? project.baseline : undefined
    const actual = project.actual
    return { ...project, actual: { through: report.to,
      trips: (actual?.trips ?? 0) + (row?.arrivals ?? 0) - (baseline?.arrivals ?? 0),
      fares: (actual?.fares ?? 0) + (row?.fares ?? 0) - (baseline?.fares ?? 0),
      expenses: (actual?.expenses ?? 0) + (row?.expenses ?? 0) - (baseline?.expenses ?? 0),
      crossBorderTrips: (actual?.crossBorderTrips ?? 0) + (row?.crossBorderArrivals ?? 0) - (baseline?.crossBorderArrivals ?? 0),
      estimatedDays: (actual?.estimatedDays ?? 0) + report.estimatedDays } }
  })
}

export function nextProjectClose(game: GameState) {
  return Math.min(Infinity, ...(game.projects ?? []).flatMap((project) =>
    project.ends > game.minute && project.ends % DAY && (project.actual?.through ?? 0) < project.ends ? [project.ends] : []))
}
