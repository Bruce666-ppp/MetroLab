import type { GameState } from './types.ts'
import type { AdvanceMonths, CalendarProgress } from './calendarAdvance.ts'
import type { OperatingReport } from './types.ts'
import type { FarePolicy } from './fares.ts'
import type { ConstructionAction, ConstructionForecast, FareComparison, ForecastMonths } from './forecast.ts'
import type { ProjectPrediction, ProjectRecord } from './projects.ts'

type RuntimeState = Omit<GameState, 'version' | 'cityId' | 'mode' | 'stations' | 'lines' | 'infrastructure' | 'revision' | 'fareBook'>
type RuntimeUpdate = RuntimeState & { releaseTimes: number[]; routeReleaseTimes: (Record<string, number> | undefined)[];
  operations: [number, GameState['lines'][number]['operations']][] }

export type SimulationRequest = { minutes: number; game?: GameState } | { kind: 'calendar'; months: AdvanceMonths; game: GameState } |
  { kind: 'forecastFare'; policy: FarePolicy; game: GameState } |
  { kind: 'forecastProject'; action: ConstructionAction; months: ForecastMonths; game: GameState } |
  { kind: 'forecastOpening'; project: ProjectRecord; game: GameState }
export type SimulationResponse = 'ready' | { kind: 'advanced'; runtime: RuntimeUpdate; simulationMs: number } |
  { kind: 'calendarProgress'; progress: CalendarProgress } | { kind: 'calendarDone'; game: GameState; report: OperatingReport } |
  { kind: 'calendarError' } | { kind: 'forecastProgress'; fraction: number } |
  { kind: 'fareForecastDone'; comparison: FareComparison } | { kind: 'forecastProjectDone'; forecast: ConstructionForecast } |
  { kind: 'forecastOpeningDone'; prediction: ProjectPrediction } | { kind: 'forecastError' }

export function clockSnapshot(game: GameState, before?: GameState): RuntimeUpdate {
  const { version, cityId, mode, stations, lines, infrastructure, revision, fareBook, ...runtime } = game
  const operations: RuntimeUpdate['operations'] = []
  lines.forEach((line, index) => {
    if (line.operations !== before?.lines[index]?.operations) operations.push([index, line.operations])
  })
  return { ...runtime, operations, releaseTimes: lines.map((line) => line.releaseAt), routeReleaseTimes: lines.map((line) => line.routeReleases) }
}

export function applyClockSnapshot(game: GameState, update: RuntimeUpdate): GameState {
  const { releaseTimes, routeReleaseTimes, operations, ...runtime } = update
  const edited = new Map(operations)
  const unchanged = (line: GameState['lines'][number], index: number) => {
    if (line.releaseAt !== releaseTimes[index] || edited.has(index) && edited.get(index) !== line.operations) return false
    const before = line.routeReleases, after = routeReleaseTimes[index]
    return before === after || !!(before && after && Object.keys(before).length === Object.keys(after).length &&
      Object.keys(before).every((key) => before[key] === after[key]))
  }
  const lines = game.lines.every(unchanged) ? game.lines : game.lines.map((line, index) => {
    if (unchanged(line, index)) return line
    const next = { ...line, releaseAt: releaseTimes[index] }
    const releases = routeReleaseTimes[index]
    if (releases) next.routeReleases = releases
    else delete next.routeReleases
    if (edited.has(index)) {
      const plan = edited.get(index)
      if (plan) next.operations = plan
      else delete next.operations
    }
    return next
  })
  return { ...game, ...runtime, lines, growth: game.hongKong ? game.growth : runtime.growth }
}
