import { DAY } from './calendar.ts'
import { trackLength } from './track.ts'
import type { ConstructionWorks, GameState, Line, TrackSection } from './types.ts'

export function scheduleWorks(game: GameState, sections: TrackSection[], stationCount: number): ConstructionWorks {
  const kilometres = sections.reduce((sum, section) => sum + trackLength(section.pieces) / 100, 0)
  const days = Math.ceil(40 + kilometres * 24 + stationCount * 18)
  return { start: game.minute, end: (Math.floor(game.minute / DAY) + days + 1) * DAY }
}

export function serviceOpen(line: Line, minute: number, routeId?: string) {
  const branch = routeId && line.branches?.find((candidate) => candidate.id === routeId)
  return !line.suspended && (!line.works || line.works.end <= minute) && (!branch || !branch.works || branch.works.end <= minute)
}

export function activeWorks(game: GameState) {
  return game.lines.flatMap((line) => [line.works, ...(line.branches ?? []).map((branch) => branch.works)])
    .filter((entry): entry is ConstructionWorks => Boolean(entry && entry.end > game.minute))
}

export const workSignature = (game: GameState) => activeWorks(game).map((job) => job.end).join('|')
