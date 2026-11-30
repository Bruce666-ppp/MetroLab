import type { GameState } from './types.ts'

type RuntimeState = Omit<GameState, 'version' | 'cityId' | 'mode' | 'nextId' | 'stations' | 'lines' | 'infrastructure' | 'revision'>
type RuntimeUpdate = RuntimeState & { releaseTimes: number[] }

export type SimulationRequest = { minutes: number; game?: GameState }
export type SimulationResponse = 'ready' | { kind: 'advanced'; runtime: RuntimeUpdate; simulationMs: number }

export function clockSnapshot(game: GameState): RuntimeUpdate {
  const { version, cityId, mode, nextId, stations, lines, infrastructure, revision, ...runtime } = game
  return { ...runtime, releaseTimes: lines.map((line) => line.releaseAt) }
}

export function applyClockSnapshot(game: GameState, update: RuntimeUpdate): GameState {
  const { releaseTimes, ...runtime } = update
  const lines = game.lines.some((line, index) => line.releaseAt !== releaseTimes[index]) ?
    game.lines.map((line, index) => line.releaseAt === releaseTimes[index] ? line : { ...line, releaseAt: releaseTimes[index] }) : game.lines
  return { ...game, ...runtime, lines, growth: game.hongKong ? game.growth : runtime.growth }
}
