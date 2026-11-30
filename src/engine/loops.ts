import { distance } from './geometry.ts'
import { nearestOnTrack, pieceTangent, pointOnPiece, tangentsAgree } from './track.ts'
import type { Point, TrackPiece, TrackSection } from './types.ts'

const tolerance = 1e-5
const subtract = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const along = (a: Point, b: Point, amount: number) => ({ x: a.x + b.x * amount, y: a.y + b.y * amount })
const onPiece = (point: Point, piece: TrackPiece) => nearestOnTrack([piece], point)!.distance <= tolerance
type Arc = Extract<TrackPiece, { kind: 'arc' }>
type Straight = Extract<TrackPiece, { kind: 'straight' }>

function straightIntersections(a: Straight, b: Straight) {
  const u = subtract(a.to, a.from), v = subtract(b.to, b.from), separation = subtract(b.from, a.from)
  const divisor = cross(u, v)
  if (Math.abs(divisor) > tolerance) {
    const t = cross(separation, v) / divisor
    const point = along(a.from, u, t)
    return onPiece(point, a) && onPiece(point, b) ? [point] : []
  }
  return [a.from, a.to, b.from, b.to].filter((point) => onPiece(point, a) && onPiece(point, b))
}

function straightArcIntersections(straight: Straight, arc: Arc) {
  const direction = subtract(straight.to, straight.from), start = subtract(straight.from, arc.center)
  const squared = dot(direction, direction), projection = -dot(start, direction) / squared
  const chord = arc.radius ** 2 - (dot(start, start) - projection ** 2 * squared)
  if (chord < -tolerance) return []
  const half = Math.sqrt(Math.max(0, chord) / squared)
  return [projection - half, projection + half].map((fraction) => along(straight.from, direction, fraction))
    .filter((point) => onPiece(point, straight) && onPiece(point, arc))
}

function arcIntersections(a: Arc, b: Arc) {
  const separation = distance(a.center, b.center)
  if (separation < tolerance) {
    if (Math.abs(a.radius - b.radius) > tolerance) return []
    return [a.from, a.to, b.from, b.to, pointOnPiece(a, .5), pointOnPiece(b, .5)]
      .filter((point) => onPiece(point, a) && onPiece(point, b))
  }
  if (separation > a.radius + b.radius + tolerance || separation < Math.abs(a.radius - b.radius) - tolerance) return []
  const x = (a.radius ** 2 - b.radius ** 2 + separation ** 2) / (2 * separation)
  const y = Math.sqrt(Math.max(0, a.radius ** 2 - x ** 2))
  const direction = { x: (b.center.x - a.center.x) / separation, y: (b.center.y - a.center.y) / separation }
  const base = along(a.center, direction, x)
  const normal = { x: -direction.y, y: direction.x }
  return [along(base, normal, y), along(base, normal, -y)].filter((point) => onPiece(point, a) && onPiece(point, b))
}

export function pieceIntersections(a: TrackPiece, b: TrackPiece) {
  if (a.kind === 'straight') return b.kind === 'straight' ? straightIntersections(a, b) : straightArcIntersections(a, b)
  return b.kind === 'straight' ? straightArcIntersections(b, a) : arcIntersections(a, b)
}

export function simpleLoop(track: TrackSection[]) {
  const pieces = track.flatMap((section) => section.pieces)
  if (track.length < 3 || pieces.some((piece, index) => {
    const next = pieces[(index + 1) % pieces.length]
    return distance(piece.to, next.from) > .012 || !tangentsAgree(pieceTangent(piece, true), pieceTangent(next))
  })) return false
  const rails = track.flatMap((section) => section.rails?.map(({ id }) => id) ?? [])
  if (new Set(rails).size !== rails.length) return false
  for (const [i, piece] of pieces.entries()) {
    for (let j = i + 1; j < pieces.length; j++) {
      const permitted = j === i + 1 ? piece.to : i === 0 && j === pieces.length - 1 ? piece.from : undefined
      if (pieceIntersections(piece, pieces[j]).some((point) => !permitted || distance(point, permitted) > .001)) return false
    }
  }
  return true
}
