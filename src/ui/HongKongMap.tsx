import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hongKong } from '../engine/hongKong.ts'
import type { Polygon, Ring, Road } from '../engine/hongKong.ts'
import type { GraphicsQuality } from '../engine/save.ts'
import { graphics } from './graphics.ts'
import type { PerformanceStats } from './performanceStats.ts'

const files = import.meta.env.BASE_URL + 'data/hong-kong/'
const map = hongKong.map
const tileSize = map.tileSize
const tiles = map.tiles.map(([x, y]) => ({ id: x + '-' + y, x: x * tileSize, y: y * tileSize }))
const roofs = ['#d7baa9', '#adbec4', '#d9c19d', '#c1bab0', '#e1ce9b', '#d9bdaf', '#d9cbbb']
const walls = ['#a5887b', '#798f99', '#a49070', '#97938e', '#ab9b73', '#aa9081', '#aa9b8d']
const buildingTotal = Object.values(map.buildingHeights).reduce((sum, count) => sum + count, 0)
const maximumTiles = 48
const padding = .24

interface Bounds { left: number; top: number; right: number; bottom: number }
interface Building extends Bounds { height: number; use: number; outline: Polygon; size: number }
interface BuildingBatch { roof: Path2D; walls?: Path2D; edges?: Path2D }
interface BuildingChunk extends Bounds {
  buildings: Building[]
  batches: Map<string, BuildingBatch[]>
}
interface RoadChunk extends Bounds { paths: (Path2D | undefined)[] }
interface Tile { buildings: BuildingChunk[]; roads: RoadChunk[] }
interface RawTile { buildings: [number, number, Polygon][]; roads: Road[] }
interface Surface {
  canvas: HTMLCanvasElement
  bounds: Bounds
  scale: number
  ratio: number
  flat: boolean
  quality: GraphicsQuality
  approximate: boolean
  ready: boolean
  assets: number
  hasRelief: boolean
}
type View = { left: number; top: number; scale: number; width: number; height: number; flat: boolean; quality: GraphicsQuality }

const intersects = (a: Bounds, b: Bounds) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
const contains = (a: Bounds, b: Bounds) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom
const emptyBounds = () => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity })
function grow(bounds: Bounds, x: number, y: number) {
  bounds.left = Math.min(bounds.left, x)
  bounds.top = Math.min(bounds.top, y)
  bounds.right = Math.max(bounds.right, x)
  bounds.bottom = Math.max(bounds.bottom, y)
}

function trace(path: Path2D, ring: Ring, close = false, dx = 0, dy = 0) {
  path.moveTo(ring[0] + dx, ring[1] + dy)
  for (let index = 2; index < ring.length; index += 2) path.lineTo(ring[index] + dx, ring[index + 1] + dy)
  if (close) path.closePath()
}

function polygonPath(polygons: Polygon[]) {
  const path = new Path2D()
  for (const polygon of polygons) for (const ring of polygon) trace(path, ring, true)
  return path
}

export function mapPath(polygons: Polygon[]) {
  return polygons.map((polygon) => polygon.map((ring) => {
    let value = 'M' + ring[0] + ',' + ring[1]
    for (let i = 2; i < ring.length; i += 2) value += 'L' + ring[i] + ',' + ring[i + 1]
    return value + 'Z'
  }).join('')).join('')
}

let paths: { full: Path2D; land: Path2D; wild: Path2D; park: Path2D; coast: Path2D } | undefined
function basePaths() {
  if (!paths) {
    const coast = new Path2D()
    map.coast.forEach((ring) => trace(coast, ring))
    paths = { full: polygonPath(map.fullLand), land: polygonPath(map.land),
      wild: polygonPath(map.parks.filter(([kind]) => kind === 0).map(([, shape]) => shape)),
      park: polygonPath(map.parks.filter(([kind]) => kind === 1).map(([, shape]) => shape)), coast }
  }
  return paths
}

function batchRoads(roads: Road[]) {
  const chunks = new Map<string, RoadChunk>()
  for (const [grade, , ring] of roads) {
    if (!ring.length) continue
    const key = Math.floor(ring[0] / 150) + ':' + Math.floor(ring[1] / 150)
    let chunk = chunks.get(key)
    if (!chunk) {
      chunk = { ...emptyBounds(), paths: [] }
      chunks.set(key, chunk)
    }
    const path = chunk.paths[grade] ??= new Path2D()
    trace(path, ring)
    for (let i = 0; i < ring.length; i += 2) grow(chunk, ring[i], ring[i + 1])
  }
  return [...chunks.values()]
}

function groupBuildings(raw: RawTile['buildings']) {
  const chunks = new Map<string, BuildingChunk>()
  for (const [height, use, outline] of raw) {
    const ring = outline[0]
    const bounds = emptyBounds()
    for (let i = 0; i < ring.length; i += 2) grow(bounds, ring[i], ring[i + 1])
    const key = Math.floor((bounds.left + bounds.right) / 144) + ':' + Math.floor((bounds.top + bounds.bottom) / 80)
    let chunk = chunks.get(key)
    if (!chunk) {
      chunk = { ...emptyBounds(), buildings: [], batches: new Map() }
      chunks.set(key, chunk)
    }
    chunk.buildings.push({ ...bounds, height, use, outline, size: Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) })
    grow(chunk, bounds.left, bounds.top - 32)
    grow(chunk, bounds.right + 14, bounds.bottom)
  }
  return [...chunks.values()]
}

const resolvedTiles = new Map<string, Tile>()
const tileRequests = new Map<string, Promise<Tile>>()
let reliefRequest: Promise<HTMLImageElement> | undefined
let majorRoads: RoadChunk[] | undefined
function loadRelief() {
  return reliefRequest ??= new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not read Hong Kong relief'))
    image.src = files + 'relief.png'
  })
}

function loadTile(id: string) {
  const cached = resolvedTiles.get(id)
  if (cached) return Promise.resolve(cached)
  let request = tileRequests.get(id)
  if (!request) {
    request = fetch(files + 'tiles/' + id + '.json').then(async (response) => {
      if (!response.ok) throw new Error('Could not read Hong Kong map tile ' + id)
      const raw = await response.json() as RawTile
      const tile = { buildings: groupBuildings(raw.buildings), roads: batchRoads(raw.roads) }
      if (resolvedTiles.size >= maximumTiles) resolvedTiles.delete(resolvedTiles.keys().next().value!)
      resolvedTiles.set(id, tile)
      return tile
    }).finally(() => tileRequests.delete(id))
    tileRequests.set(id, request)
  }
  return request
}

function paintRoads(context: CanvasRenderingContext2D, chunks: RoadChunk[], bounds: Bounds,
  scale: number, minimum: number, maximum: number, edges: boolean) {
  let calls = 0
  context.lineCap = 'round'
  context.lineJoin = 'round'
  const visible = chunks.filter((chunk) => intersects(chunk, bounds))
  for (let grade = maximum; grade >= minimum; grade--) {
    context.strokeStyle = ['#cbbf9f', '#d3c9ae', '#d1c9b7', '#b7bd9f'][grade]
    context.lineWidth = [2.2, 1.6, 1.03, .55][grade] / scale
    for (const chunk of visible) {
      const path = chunk.paths[grade]
      if (path) { context.stroke(path); calls++ }
    }
    if (edges && grade < 3) {
      context.strokeStyle = ['#f6e8c4', '#fbf1d8', '#f7f0df'][grade]
      context.lineWidth = [1.25, .9, .54][grade] / scale
      for (const chunk of visible) {
        const path = chunk.paths[grade]
        if (path) { context.stroke(path); calls++ }
      }
    }
  }
  return calls
}

function buildingDetail(view: View, approximate: boolean) {
  const preset = graphics[view.quality]
  const minimum = (view.scale < .48 ? 3 : view.scale < .83 ? 1.42 : .64) / view.scale *
    preset.buildingDetail * (approximate ? 1.45 : 1)
  const size = Math.max(.15, Math.round(minimum * 4) / 4)
  return { size, flat: view.flat, edges: view.scale >= 1.24 && preset.outlines && !approximate, shaded: preset.shades }
}

function buildingBatches(chunk: BuildingChunk, detail: ReturnType<typeof buildingDetail>) {
  const key = [detail.size, detail.flat, detail.edges].join(':')
  const cached = chunk.batches.get(key)
  if (cached) return cached
  const batches: BuildingBatch[] = []
  for (const building of chunk.buildings) {
    if (building.size < detail.size) continue
    const batch = batches[building.use] ??= { roof: new Path2D() }
    const lift = detail.flat ? 0 : Math.min(32, building.height * .079)
    const right = lift * .43
    if (lift > 1.3) {
      const side = batch.walls ??= new Path2D()
      const outline = building.outline[0]
      for (let i = 0; i < outline.length - 2; i += 2) {
        const x = outline[i], y = outline[i + 1], endX = outline[i + 2], endY = outline[i + 3]
        side.moveTo(x, y)
        side.lineTo(endX, endY)
        side.lineTo(endX + right, endY - lift)
        side.lineTo(x + right, y - lift)
        side.closePath()
      }
    }
    for (const ring of building.outline) trace(batch.roof, ring, true, right, -lift)
    if (detail.edges && building.size >= 3.8) {
      const edges = batch.edges ??= new Path2D()
      for (const ring of building.outline) trace(edges, ring, true, right, -lift)
    }
  }
  if (chunk.batches.size >= 2) chunk.batches.delete(chunk.batches.keys().next().value!)
  chunk.batches.set(key, batches)
  return batches
}

function paintSurface(surface: Surface, view: View, loaded: Tile[], relief?: HTMLImageElement) {
  const context = surface.canvas.getContext('2d', { alpha: false })!
  const { bounds, scale, ratio, approximate } = surface
  const preset = graphics[view.quality]
  const width = bounds.right - bounds.left, height = bounds.bottom - bounds.top
  const resolution = scale * ratio
  surface.canvas.width = Math.ceil(width * resolution)
  surface.canvas.height = Math.ceil(height * resolution)
  context.setTransform(resolution, 0, 0, resolution, -bounds.left * resolution, -bounds.top * resolution)
  context.imageSmoothingQuality = preset.smoothing
  const sea = context.createLinearGradient(bounds.left, bounds.top, bounds.right, bounds.bottom)
  sea.addColorStop(0, '#bbd6da')
  sea.addColorStop(1, '#a7cbd4')
  context.fillStyle = sea
  context.fillRect(bounds.left, bounds.top, width + 1 / resolution, height + 1 / resolution)
  const geometry = basePaths()
  context.fillStyle = '#d3d9c4'
  context.fill(geometry.full, 'evenodd')
  context.save()
  context.clip(geometry.land, 'evenodd')
  context.fillStyle = '#e7e7d0'
  context.fill(geometry.land, 'evenodd')
  if (relief) context.drawImage(relief, 0, 0, hongKong.width, hongKong.height)
  context.fillStyle = '#7e9f6f43'
  context.fill(geometry.wild, 'nonzero')
  context.fillStyle = '#a9c197ac'
  context.fill(geometry.park, 'nonzero')
  let calls = relief ? 7 : 6
  const streetsAt = scale / preset.streetScale
  if (streetsAt >= (approximate ? .67 : .48)) {
    for (const tile of loaded) calls += paintRoads(context, tile.roads, bounds, scale, 2, streetsAt > 1.03 ? 3 : 2, !approximate)
  }
  calls += paintRoads(context, majorRoads ??= batchRoads(map.majorRoads), bounds, scale, 0, 1, !approximate || view.quality !== 'low')
  const detail = buildingDetail(view, approximate)
  const chunks = loaded.flatMap((tile) => tile.buildings.filter((chunk) => intersects(chunk, bounds))).sort((a, b) => a.bottom - b.bottom)
  for (const chunk of chunks) {
    const batches = buildingBatches(chunk, detail)
    batches.forEach((batch, use) => {
      if (!batch.walls) return
      context.fillStyle = detail.shaded ? walls[use] : roofs[use]
      context.fill(batch.walls)
      calls++
    })
    batches.forEach((batch, use) => {
      context.fillStyle = roofs[use]
      context.fill(batch.roof, 'evenodd')
      calls++
      if (batch.edges) {
        context.strokeStyle = '#f2e9d8b0'
        context.lineWidth = .35 / scale
        context.stroke(batch.edges)
        calls++
      }
    })
  }
  context.restore()
  context.strokeStyle = '#7c9ca066'
  context.lineWidth = 1.23 / scale
  context.stroke(geometry.coast)
  return calls
}

function visibleTileIds(bounds: Bounds, scale: number) {
  if (scale < .25) return []
  return tiles.filter(({ x, y }) => x - 36 <= bounds.right && x + tileSize + 36 >= bounds.left &&
    y - 36 <= bounds.bottom && y + tileSize + 36 >= bounds.top).map(({ id }) => id)
}

function visibleBuildings(loaded: Tile[], bounds: Bounds, detail: ReturnType<typeof buildingDetail>) {
  let count = 0
  for (const tile of loaded) for (const chunk of tile.buildings) {
    if (!intersects(chunk, bounds)) continue
    for (const building of chunk.buildings) {
      if (building.size < detail.size) continue
      const lift = detail.flat ? 0 : Math.min(32, building.height * .079)
      if (building.left <= bounds.right && building.right + lift * .43 >= bounds.left &&
        building.top - lift <= bounds.bottom && building.bottom >= bounds.top) count++
    }
  }
  return count
}

export const HongKongMap = memo(function HongKongMap({ left, top, scale, width, height, flat, quality, moving, stats }: View & {
  moving: boolean
  stats?: PerformanceStats
}) {
  const plan = useRef<HTMLCanvasElement>(null)
  const city = useRef<HTMLCanvasElement>(null)
  const surfaces = useRef<Partial<Record<'plan' | 'city', Surface>>>({})
  const lastCount = useRef(0)
  const [relief, setRelief] = useState<HTMLImageElement>()
  const [version, refresh] = useState(0)
  const [missing, setMissing] = useState(false)
  const bounds = { left, top, right: left + width / scale, bottom: top + height / scale }
  const padded = { left: left - width / scale * padding, top: top - height / scale * padding,
    right: bounds.right + width / scale * padding, bottom: bounds.bottom + height / scale * padding }
  const visible = visibleTileIds(padded, scale).join(',')
  const ready = Boolean(relief && visible.split(',').every((id) => !id || resolvedTiles.has(id)))

  useEffect(() => {
    let active = true
    void loadRelief().then((image) => { if (active) setRelief(image) }, () => { if (active) setMissing(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    const unread = visible.split(',').filter((id) => id && !resolvedTiles.has(id))
    if (unread.length) void Promise.allSettled(unread.map(loadTile)).then((outcomes) => {
      if (!active) return
      if (outcomes.some((outcome) => outcome.status === 'rejected')) setMissing(true)
      refresh((value) => value + 1)
    })
    return () => { active = false }
  }, [visible])

  useLayoutEffect(() => {
    const mode = flat ? 'plan' : 'city'
    const canvas = (flat ? plan : city).current!
    const view = { left, top, scale, width, height, flat, quality }
    const onScreen = { left, top, right: left + width / scale, bottom: top + height / scale }
    const screenRatio = Math.min(window.devicePixelRatio || 1, graphics[quality].pixelRatio)
    let cache = surfaces.current[mode]
    let calls = 0
    let loaded: Tile[] | undefined
    const valid = cache && cache.quality === quality && contains(cache.bounds, onScreen) &&
      (moving ? scale / cache.scale <= 2.6 : cache.scale === scale && !cache.approximate && (cache.ready || !ready) &&
        cache.assets === version && cache.hasRelief === Boolean(relief))
    if (!valid) {
      const padX = width / scale * padding, padY = height / scale * padding
      const required = { left: left - padX, top: top - padY, right: onScreen.right + padX, bottom: onScreen.bottom + padY }
      const maxRatio = Math.sqrt(5_500_000 / (width * height * (1 + 2 * padding) ** 2))
      cache = surfaces.current[mode] = { canvas, bounds: required, scale,
        ratio: Math.min(screenRatio * (moving ? .72 : 1), maxRatio), flat, quality, approximate: moving, ready,
        assets: version, hasRelief: Boolean(relief) }
      loaded = visibleTileIds(required, scale).flatMap((id) => resolvedTiles.get(id) ?? [])
      calls = paintSurface(cache, view, loaded, relief)
      canvas.style.width = (required.right - required.left) * scale + 'px'
      canvas.style.height = (required.bottom - required.top) * scale + 'px'
    }
    const scene = cache!
    canvas.style.transform = 'translate3d(' + (scene.bounds.left - left) * scale + 'px,' +
      (scene.bounds.top - top) * scale + 'px,0) scale(' + scale / scene.scale + ')'
    if (stats) {
      const previous = stats.canvas
      const now = performance.now()
      const recount = !previous || !moving || now - lastCount.current > 300
      if (recount) lastCount.current = now
      stats.canvas = { drawCalls: calls, total: buildingTotal, visible: recount ?
        visibleBuildings(loaded ?? visibleTileIds(onScreen, scale).flatMap((id) => resolvedTiles.get(id) ?? []),
          onScreen, buildingDetail({ ...view, scale: scene.scale }, scene.approximate)) : previous.visible }
    }
  }, [left, top, scale, width, height, flat, quality, moving, stats, relief, ready, version])

  const assets = missing ? 'partial' : ready ? 'ready' : 'loading'
  return <>
    <canvas className="hong-kong-canvas" ref={plan} aria-hidden="true" hidden={!flat}
      data-testid={flat ? 'hk-map-canvas' : undefined} data-assets={flat ? assets : undefined}/>
    <canvas className="hong-kong-canvas" ref={city} aria-hidden="true" hidden={flat}
      data-testid={flat ? undefined : 'hk-map-canvas'} data-assets={flat ? undefined : assets}/>
  </>
})
