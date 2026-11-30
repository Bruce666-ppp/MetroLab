import type { Point, Station } from '../engine/types.ts'

export interface Rect { left: number; right: number; top: number; bottom: number }
export interface StationPosition { station: Station; point: Point; order: number }

const stationCell = 64
const labelCell = 56
const cellKey = (x: number, y: number) => `${x},${y}`
const intersects = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

export function stationPositionIndex(stations: Station[], moves?: Record<string, Point>) {
  const cells = new Map<string, StationPosition[]>()
  const byId = new Map<string, StationPosition>()
  for (const [order, station] of stations.entries()) {
    const point = moves?.[station.id] ?? station.position
    const key = cellKey(Math.floor(point.x / stationCell), Math.floor(point.y / stationCell))
    const bucket = cells.get(key) ?? []
    const entry = { station, point, order }
    bucket.push(entry)
    byId.set(station.id, entry)
    cells.set(key, bucket)
  }
  function inView(bounds: Rect) {
    const visible: StationPosition[] = []
    for (let x = Math.floor(bounds.left / stationCell); x <= Math.floor(bounds.right / stationCell); x++) {
      for (let y = Math.floor(bounds.top / stationCell); y <= Math.floor(bounds.bottom / stationCell); y++) {
        for (const entry of cells.get(cellKey(x, y)) ?? []) {
          const { point } = entry
          if (point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom) visible.push(entry)
        }
      }
    }
    return visible
  }
  function closest(point: Point, radius: number) {
    let nearest: StationPosition | undefined
    let distance = radius ** 2
    for (const entry of inView({ left: point.x - radius, right: point.x + radius, top: point.y - radius, bottom: point.y + radius })) {
      const gap = (entry.point.x - point.x) ** 2 + (entry.point.y - point.y) ** 2
      if (gap < distance || gap === distance && (!nearest || entry.order < nearest.order)) {
        nearest = entry
        distance = gap
      }
    }
    return nearest
  }
  return { inView, closest, byId }
}

export interface StationLabelCandidate {
  id: string
  x: number
  y: number
  radius: number
  label: string
  priority: number
}

export interface StationLabelPosition {
  x: number
  y: number
  anchor: 'start' | 'middle' | 'end'
}

export function mapLabelWidth(name: string) {
  return Array.from(name).reduce((width, char) => width + (char.charCodeAt(0) > 0xff ? 12 : 7), 10)
}

function cellKeys(box: Rect) {
  const keys: string[] = []
  for (let x = Math.floor(box.left / labelCell); x <= Math.floor(box.right / labelCell); x++) {
    for (let y = Math.floor(box.top / labelCell); y <= Math.floor(box.bottom / labelCell); y++) keys.push(cellKey(x, y))
  }
  return keys
}

export function layoutStationLabels(candidates: StationLabelCandidate[], width: number, height: number, reserves: Rect[] = []) {
  const cells = new Map<string, Rect[]>()
  const placed = new Map<string, StationLabelPosition>()
  function reserve(box: Rect, keys = cellKeys(box)) {
    for (const key of keys) {
      const bucket = cells.get(key) ?? []
      bucket.push(box)
      cells.set(key, bucket)
    }
  }
  for (const box of reserves) reserve(box)
  for (const { x, y, radius } of candidates) reserve({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius })

  for (const { id, label, x, y, radius, priority } of candidates.slice().sort((a, b) => b.priority - a.priority)) {
    if (priority < 0 || x < 0 || x > width || y < 0 || y > height) continue
    const gap = radius + 6
    const textWidth = mapLabelWidth(label)
    const alternatives: StationLabelPosition[] = [
      { x: 0, y: -gap, anchor: 'middle' }, { x: gap, y: 4, anchor: 'start' },
      { x: -gap, y: 4, anchor: 'end' }, { x: 0, y: gap + 10, anchor: 'middle' },
    ]
    for (const y of [-gap, gap + 10]) {
      alternatives.push({ x: -12, y, anchor: 'middle' }, { x: 12, y, anchor: 'middle' })
    }
    for (const y of [-gap - 12, gap + 22]) {
      alternatives.push({ x: 0, y, anchor: 'middle' }, { x: -12, y, anchor: 'middle' }, { x: 12, y, anchor: 'middle' })
    }
    for (const option of alternatives) {
      const left = x + option.x - (option.anchor === 'middle' ? textWidth / 2 : option.anchor === 'end' ? textWidth : 0)
      const top = y + option.y - 12
      const box = { left, right: left + textWidth, top, bottom: top + 16 }
      if (box.left < 4 || box.right > width - 4 || box.top < 4 || box.bottom > height - 4) continue
      const keys = cellKeys(box)
      if (keys.some((key) => cells.get(key)?.some((entry) => intersects(box, entry)))) continue
      reserve(box, keys)
      placed.set(id, option)
      break
    }
  }
  return placed
}
