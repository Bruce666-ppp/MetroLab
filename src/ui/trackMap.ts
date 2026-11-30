import { allTrack, openEndOf } from '../engine/alignment.ts'
import type { TrackHit } from '../engine/alignment.ts'
import { nearestOnTrack, trackPath } from '../engine/track.ts'
import type { Line, Point, TrackSection } from '../engine/types.ts'
import type { Rect } from './stationMap.ts'

const boxes = new WeakMap<TrackSection, Rect>()
const paths = new WeakMap<TrackSection, string>()
const circle = Math.PI * 2

export function sectionPath(section: TrackSection) {
  let path = paths.get(section)
  if (path === undefined) { path = trackPath(section.pieces); paths.set(section, path) }
  return path
}

export function sectionBounds(section: TrackSection) {
  const found = boxes.get(section)
  if (found) return found
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  function add({ x, y }: Point) {
    box.left = Math.min(box.left, x); box.right = Math.max(box.right, x)
    box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y)
  }
  for (const piece of section.pieces) {
    add(piece.from)
    add(piece.to)
    if (piece.kind === 'straight') continue
    const start = Math.atan2(piece.from.y - piece.center.y, piece.from.x - piece.center.x)
    for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const distance = (angle - start) * Math.sign(piece.sweep)
      if ((distance % circle + circle) % circle <= Math.abs(piece.sweep) + 1e-9) {
        add({ x: piece.center.x + piece.radius * Math.cos(angle), y: piece.center.y + piece.radius * Math.sin(angle) })
      }
    }
  }
  boxes.set(section, box)
  return box
}

const overlap = (a: Rect, b: Rect) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
const cell = 128
const key = (x: number, y: number) => x + ':' + y
function sectionsByArea<T extends { section: TrackSection }>(entries: T[]) {
  const layout = new Map<string, number[]>()
  const spanning: number[] = []
  for (const [index, { section }] of entries.entries()) {
    const box = sectionBounds(section)
    const minX = Math.floor(box.left / cell), maxX = Math.floor(box.right / cell)
    const minY = Math.floor(box.top / cell), maxY = Math.floor(box.bottom / cell)
    if ((maxX - minX + 1) * (maxY - minY + 1) > 64) { spanning.push(index); continue }
    for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
      const id = key(x, y)
      const occupants = layout.get(id) ?? []
      occupants.push(index)
      layout.set(id, occupants)
    }
  }
  return (bounds: Rect) => {
    const indices = new Set(spanning)
    for (let x = Math.floor(bounds.left / cell); x <= Math.floor(bounds.right / cell); x++) {
      for (let y = Math.floor(bounds.top / cell); y <= Math.floor(bounds.bottom / cell); y++) {
        for (const index of layout.get(key(x, y)) ?? []) indices.add(index)
      }
    }
    return [...indices].sort((a, b) => a - b).map((index) => entries[index])
      .filter(({ section }) => overlap(sectionBounds(section), bounds))
  }
}

export function trackMapIndex(lines: Line[]) {
  const area = sectionsByArea(lines.flatMap((line) => allTrack(line).map((section) => {
    const index = line.track.indexOf(section)
    const branch = index < 0 ? line.branches?.find((candidate) => candidate.track.includes(section)) : undefined
    return { lineId: line.id, index: branch ? branch.track.indexOf(section) : index, section, branchId: branch?.id, end: openEndOf(section) }
  })))
  return (point: Point, tolerance: number, trunk?: { lineId?: string }) => {
    const best = new Map<string, TrackHit>()
    const box = { left: point.x - tolerance, right: point.x + tolerance, top: point.y - tolerance, bottom: point.y + tolerance }
    for (const entry of area(box)) {
      if (trunk && (entry.branchId || entry.end || trunk.lineId && trunk.lineId !== entry.lineId)) continue
      const hit = nearestOnTrack(entry.section.pieces, point)
      if (hit && hit.distance <= tolerance && hit.distance < (best.get(entry.lineId)?.distance ?? Infinity)) {
        best.set(entry.lineId, { ...entry, ...hit })
      }
    }
    return [...best.values()].sort((a, b) => a.distance - b.distance)
  }
}

export function visibleTrackIndex(sections: TrackSection[]) {
  const area = sectionsByArea(sections.map((section) => ({ section })))
  return (bounds: Rect) => new Set(area(bounds).map(({ section }) => section))
}
