import { densityAt, elevationAt, surfaceAt } from './hongKong.ts'
import { HKD } from './hongKongConfig.ts'
import { pieceLength, pointOnPiece, splitTrack } from './track.ts'
import type { TrackMethod, TrackPiece, TrackStructure } from './types.ts'

const rule = HKD.engineering
type Work = { method: TrackMethod; structure?: TrackStructure }
const margin = rule.portalMeters / 10

/** Survey the alignment at 30 m or finer. Split the original circular and
 * straight pieces at classification boundaries to retain their exact tangents. */
export function engineerAlignment(pieces: TrackPiece[], fallback: TrackMethod): TrackPiece[] {
  let offset = 0
  const water: [number, number][] = []
  const grid = pieces.map((piece) => {
    const length = pieceLength(piece)
    const samples = Math.max(1, Math.ceil(length / 3)), step = length / samples
    const cells = Array.from({ length: samples }, (_, index) => {
      const point = pointOnPiece(piece, (index + .5) / samples)
      const start = offset + index * step, end = start + step
      const wet = surfaceAt(point) === 'water'
      if (wet) {
        const last = water.at(-1)
        if (last && start - last[1] < 1e-5) last[1] = end
        else water.push([start, end])
      }
      return { point, wet, start, end }
    })
    offset += length
    return { cells, step, piece }
  })
  return grid.flatMap(({ cells, step, piece }) => {
    const runs: { count: number; design: Work }[] = []
    for (const { point, wet, start, end } of cells) {
      const coast = !wet && water.some(([a, b]) => start < b + margin && end > a - margin)
      const method = wet || coast ? 'underground' : fallback
      const structure = wet ? 'subsea' : coast ? 'portal' : method !== 'underground' ? undefined :
        elevationAt(point) > rule.mountainElevation ? 'mountain' : densityAt(point) >= rule.deepDensity ? 'deep' : 'shallow'
      const prior = runs.at(-1)
      if (prior?.design.method === method && prior.design.structure === structure) prior.count++
      else runs.push({ count: 1, design: { method, ...(structure ? { structure } : {}) } })
    }
    const output: TrackPiece[] = []
    const { structure: _oldStructure, ...geometry } = piece
    let rest: TrackPiece[] = [geometry]
    for (const [index, run] of runs.entries()) {
      if (index === runs.length - 1) output.push(...rest.map((part) => ({ ...part, ...run.design })))
      else {
        const { head, tail } = splitTrack(rest, run.count * step)
        output.push(...head.map((part) => ({ ...part, ...run.design })))
        rest = tail
      }
    }
    return output
  })
}

export function isMarine(piece: TrackPiece) {
  return piece.structure === 'subsea'
}
