import { memo, useMemo } from 'react'
import { calendarDayType, DAY } from '../engine/calendar.ts'
import { hongKong, walkCells } from '../engine/hongKong.ts'
import { demandDirections, demandSurface } from '../engine/hongKongDemand.ts'
import { historicalProfile } from '../engine/hkHistory.ts'
import { coveredCells } from '../engine/network.ts'
import type { GameState, Layer, Point, Station } from '../engine/types.ts'
import { layerColors } from './BaseMap.tsx'
import { mapPath } from './HongKongMap.tsx'

const areas = hongKong.zones.map((zone) => mapPath(zone.shape))
const land = mapPath(hongKong.map.land)
const size = hongKong.map.cellSize
const zonesById = new Map(hongKong.zones.map((zone, index) => [zone.id, index]))

export const HongKongAnalysis = memo(function HongKongAnalysis({ layer, clock, unmet, stations, served, zone, station, preview }: {
  layer: Layer; clock: Pick<GameState, 'minute' | 'calendarStart'>; unmet?: Record<string, number>
  stations: Station[]; served: Set<string>; zone?: string; station?: Station; preview?: Point
}) {
  const profile = historicalProfile(clock)
  const model = useMemo(() => {
    if (layer === 'demand') return demandSurface(clock)
    if (layer === 'unmet') return hongKong.zones.map(({ id }) => (unmet?.[id] ?? 0) / 18)
    if (layer !== 'activity') return []
    const hour = clock.minute % DAY / 60
    const work = calendarDayType(clock, true) === 'weekday' && hour >= 8 && hour < 19 ? .75 : .12
    const shops = hour >= 10 && hour < 22 ? .68 : .08
    const school = hour >= 8 && hour < 16 ? work * .8 : .015
    return profile.zones.map((zone, i) => (zone.jobs * work + (zone.shops + zone.leisure + zone.visitors) * shops +
      zone.students * school + zone.health * (.2 + work * .5)) / Math.max(.05, hongKong.zones[i].areaKm2) / 65)
  }, [layer, clock, profile, unmet])
  const coverageLayer = layer === 'coverage' || layer === 'accessibility'
  const shaded = layer === 'population' || layer === 'employment' || coverageLayer
  const covered = useMemo(() => coverageLayer ? coveredCells(layer === 'coverage' ? stations : stations.filter((stop) => served.has(stop.id))) :
    station ? coveredCells([station]) : new Map(), [coverageLayer, layer, station, stations, served])
  const prospective = useMemo(() => preview ? walkCells(preview, station?.level ?? 1) : undefined, [preview, station?.level])
  const shadePaths = useMemo(() => {
    const grid = new Map<string, { value: number; x: number; y: number }>()
    function add(index: number, access: number) {
      const cell = hongKong.cells[index]
      const baseline = hongKong.zones[cell.zone]
      const current = profile.zones[cell.zone]
      const background = layer === 'population' ? cell.residents / 2900 * current.residents / Math.max(1, baseline.residents) :
        layer === 'employment' ? cell.jobs / 4300 * current.jobs / Math.max(1, baseline.jobs) : 0
      const value = Math.max(background, access)
      if (!value) return
      const key = cell.column + ',' + cell.row
      const existing = grid.get(key)
      if (existing) existing.value = Math.min(1, existing.value + value)
      else grid.set(key, { value, x: cell.column * size, y: cell.row * size })
    }
    if (layer === 'population' || layer === 'employment') {
      hongKong.cells.forEach((_, index) => add(index, prospective?.has(index) || covered.has(index) ? .84 : 0))
    } else {
      for (const index of new Set([...covered.keys(), ...(prospective?.keys() ?? [])])) add(index, .84)
    }
    const paths = new Map<number, string[]>()
    for (const { value, x, y } of grid.values()) {
      const opacity = Math.round(Math.min(.73, .11 + value * .62) * 48) / 48
      const batch = paths.get(opacity) ?? []
      batch.push('M' + x + ',' + y + 'h' + size + 'v' + size + 'h-' + size + 'Z')
      paths.set(opacity, batch)
    }
    return [...paths].map(([opacity, batch]) => ({ opacity, d: batch.join('') }))
  }, [layer, covered, prospective, profile])
  const selected = zone && zonesById.get(zone)
  const region = typeof selected === 'number' ? hongKong.zones[selected] : undefined
  const preferred = useMemo(() => (layer === 'demand' || layer === 'od') && region ?
    demandDirections(region.id, clock).destinations : [], [layer, region, clock])
  const maximum = preferred[0]?.trips ?? 1
  return <g pointerEvents="none" className="hk-analysis" data-layer={layer} aria-hidden="true">
    {(shadePaths.length > 0 || model.length > 0) && <defs><clipPath id="hk-analysis-land"><path d={land} fillRule="evenodd"/></clipPath></defs>}
    {shadePaths.length > 0 && <g clipPath="url(#hk-analysis-land)">{shadePaths.map(({ opacity, d }) =>
      <path key={opacity} d={d} fill={shaded ? layerColors[layer] : layerColors.coverage}
        opacity={opacity} stroke="#faf5e5" strokeWidth=".35"/>)}</g>}
    {model.length > 0 && <g clipPath="url(#hk-analysis-land)">{model.map((value, index) => value >= 1 &&
      <path key={index} d={areas[index]} fill={layerColors[layer]} fillRule="evenodd"
        fillOpacity={Math.min(.69, .12 + value / 1700)} stroke="#b77842" strokeWidth=".75"/>)}</g>}
    {typeof selected === 'number' && <path d={areas[selected]} fill="#23856b" fillRule="evenodd" fillOpacity=".14"
      stroke="#267963" strokeWidth="1.8" vectorEffect="non-scaling-stroke"/>}
    {region && preferred.length > 0 && <g data-testid="hk-demand-directions">
      <defs><marker id="hk-demand-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3.8" markerHeight="3.8" orient="auto">
        <path d="M0 0L10 5L0 10Z" fill="#905627"/>
      </marker></defs>
      {preferred.map(({ id, trips, point }) => {
        const x = region.center.x, y = region.center.y
        const bend = Math.min(45, Math.hypot(point.x - x, point.y - y) / 7)
        return <path key={id} d={`M${x},${y}Q${(x + point.x) / 2 + bend},${(y + point.y) / 2 - bend} ${point.x},${point.y}`}
          stroke="#a3632e" strokeWidth={1.45 + trips / maximum * 2.8} fill="none" strokeOpacity={.85}
          markerEnd="url(#hk-demand-arrow)" vectorEffect="non-scaling-stroke"/>
      })}
    </g>}
  </g>
})
