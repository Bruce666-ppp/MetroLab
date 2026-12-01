import type { GameState } from './types.ts'
import type { AdvanceMonths, CalendarProgress } from './calendarAdvance.ts'
import type { OperatingReport } from './types.ts'

type RuntimeState = Omit<GameState, 'version' | 'cityId' | 'mode' | 'nextId' | 'stations' | 'lines' | 'infrastructure' | 'revision'>
type RuntimeUpdate = RuntimeState & { releaseTimes: number[]; routeReleaseTimes: (Record<string, number> | undefined)[] }

export type SimulationRequest = { minutes: number; game?: GameState } | { kind: 'calendar'; months: AdvanceMonths; game: GameState }
export type SimulationResponse = 'ready' | { kind: 'advanced'; runtime: RuntimeUpdate; simulationMs: number } |
  { kind: 'calendarProgress'; progress: CalendarProgress } | { kind: 'calendarDone'; game: GameState; report: OperatingReport } |
  { kind: 'calendarError' }

export function clockSnapshot(game: GameState): RuntimeUpdate {
  const { version, cityId, mode, nextId, stations, lines, infrastructure, revision, ...runtime } = game
  return { ...runtime, releaseTimes: lines.map((line) => line.releaseAt), routeReleaseTimes: lines.map((line) => line.routeReleases) }
}

export function applyClockSnapshot(game: GameState, update: RuntimeUpdate): GameState {
  const { releaseTimes, routeReleaseTimes, ...runtime } = update
  const unchanged = (line: GameState['lines'][number], index: number) => {
    if (line.releaseAt !== releaseTimes[index]) return false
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
    return next
  })
  return { ...game, ...runtime, lines, growth: game.hongKong ? game.growth : runtime.growth }
}
