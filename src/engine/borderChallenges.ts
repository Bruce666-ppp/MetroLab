import { borderTotals } from './borderAccounts.ts'
import { borderProfile } from './borderHistory.ts'
import { DAY } from './calendar.ts'
import { satisfactionScore } from './satisfaction.ts'
import type { GameState, OperatingReport } from './types.ts'

export const challengeIds = ['connection', 'tourism', 'commute', 'capacity', 'recovery'] as const
export type BorderChallengeId = typeof challengeIds[number]
export interface BorderChallengeProgress { enrolledAt: number; completedAt?: number }

export function borderChallenges(game: GameState, report: OperatingReport) {
  const profile = borderProfile(game)
  const past = borderProfile({ ...game, minute: game.minute - 35 * DAY })
  const today = profile.ports.reduce((sum, port) => sum + port.passengers, 0)
  const earlier = past.ports.reduce((sum, port) => sum + port.passengers, 0)
  const row = borderTotals(report.border)
  const morning = borderTotals(report.border, 'morning')
  const evening = borderTotals(report.border, 'evening')
  const visitors = (row.purposes.tourism ?? 0) + (row.purposes.shopping ?? 0)
  const visitorRail = (row.railPurposes?.tourism ?? 0) + (row.railPurposes?.shopping ?? 0)
  const commuting = (morning.purposes.commute ?? 0) + (evening.purposes.commute ?? 0)
  const peakTrips = morning.boardings + evening.boardings
  const wait = peakTrips ? (morning.boardingWait + evening.boardingWait) / peakTrips : Infinity
  const rating = satisfactionScore(report.satisfaction?.border)
  const targetShare = Math.max(.08, Math.min(.28, .08 + today / 450_000))
  const targetVisitors = targetShare * 1.15
  const targetClearance = Math.min(.98, 1 - targetShare / 4)
  const boardingTarget = Math.max(6, 14 - today / 16_000)
  const objective = (id: BorderChallengeId, offered: boolean, value: number, target: number, lower = false, unit = 'share') => {
    const saved = game.borderChallenges?.[id]
    return { id, offered: offered || !!saved, value, target, unit, progress: saved,
      reached: Number.isFinite(value) && (lower ? value <= target : value >= target) }
  }
  return [
    objective('connection', today > 0, row.crossed ? row.rail / row.crossed : 0, targetShare),
    objective('tourism', profile.individual && visitors > 0, visitors ? visitorRail / visitors : 0, targetVisitors),
    objective('commute', commuting > 0, wait, boardingTarget, true, 'minutes'),
    objective('capacity', row.maxQueue > 0 && (row.lost > 0 || row.peakLoad >= .72),
      row.requested ? Math.min(1, row.crossed / row.requested) : 0, targetClearance),
    objective('recovery', today > 0 && Math.abs(today - earlier) / Math.max(today, earlier) > .19, rating ?? 0,
      65 + Math.min(12, today / 8500), false, 'score'),
  ].filter(({ offered }) => offered)
}

export function finishBorderChallenges(game: GameState, report: OperatingReport) {
  if (!game.borderChallenges || !Object.values(game.borderChallenges).some((value) => !value.completedAt)) return
  for (const challenge of borderChallenges(game, report)) {
    if (challenge.progress && !challenge.progress.completedAt && challenge.reached && report.to > challenge.progress.enrolledAt) {
      game.borderChallenges = { ...game.borderChallenges, [challenge.id]: { ...challenge.progress, completedAt: report.to } }
    }
  }
}
