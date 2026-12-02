import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { borderDirections, borderTotals } from '../engine/borderAccounts.ts'
import type { BorderDirection, BorderFilter, BorderLayer, BorderReport } from '../engine/borderAccounts.ts'
import { borderConnections } from '../engine/borderDemand.ts'
import { borderGateways, borderMinute, borderProfile, portOpen } from '../engine/borderHistory.ts'
import type { GatewayId } from '../engine/borderHistory.ts'
import { gateways } from '../engine/hkHistory.ts'
import { hongKong, walkCells } from '../engine/hongKong.ts'
import type { DistrictAccess } from '../engine/network.ts'
import type { GameState, Point, Station } from '../engine/types.ts'
import { mapPath } from './HongKongMap.tsx'
import type { Rect } from './stationMap.ts'

const zoneGeometry = new Map(hongKong.zones.map((zone) => [zone.id, { point: zone.center, path: mapPath(zone.shape) }]))
const directionColor: Record<BorderDirection, string> = { inbound: '#5d4ca2', outbound: '#067d81' }
const inView = (point: Point, bounds: Rect) =>
  point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom
const visibleLine = (a: Point, b: Point, bounds: Rect) =>
  Math.min(a.x, b.x) <= bounds.right && Math.max(a.x, b.x) >= bounds.left &&
  Math.min(a.y, b.y) <= bounds.bottom && Math.max(a.y, b.y) >= bounds.top
const zoneAt = (id: string) => zoneGeometry.get(id.startsWith('@') ? gateways.find((gate) => '@' + gate.id === id)?.proxy ?? id : id)

export const BorderMarks = memo(function BorderMarks({ game, bounds, scale, selected, night, interact, pick }: {
  game: Pick<GameState, 'minute' | 'calendarStart'>; bounds: Rect; scale: number; selected?: string; night: boolean;
  interact: boolean; pick: (id: GatewayId) => void
}) {
  const { t } = useTranslation()
  const profile = borderProfile(game)
  return <g className="border-mark-layer">
    {borderGateways.filter((gate) => inView(gate.point, bounds)).map((gate) => {
      const open = profile.ports.some((port) => port.gateway === gate.id && portOpen(port, borderMinute(game)))
      const name = t('border.gateway.' + gate.id)
      return <g key={gate.id} role="button" tabIndex={interact ? 0 : -1} pointerEvents={interact ? 'auto' : 'none'} aria-label={name}
        data-testid="map-gateway" data-gateway={gate.id} data-open={open}
        className={'gateway-marker' + (gate.id === selected ? ' selected' : '')}
        transform={`translate(${gate.point.x} ${gate.point.y}) scale(${1 / scale})`}
        onPointerDown={(event) => { if (event.button === 0 && interact) event.stopPropagation() }}
        onClick={(event) => { if (interact) { event.stopPropagation(); pick(gate.id) } }}
        onKeyDown={(event) => {
          if (interact && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopPropagation(); pick(gate.id) }
        }}>
        <title>{name}</title>
        {night && <circle r="15" fill="#ded4ff" opacity=".35"/>}
        <rect x="-16" y="-16" width="32" height="32" fill="transparent"/>
        <path className="gateway-shield" d="M -10 -8 L 0 -13 L 10 -8 V 7 L 0 12 L -10 7 Z"
          fill={open ? '#665189' : '#747880'} stroke="#fcfcf7" strokeWidth="2.3"/>
        <path d="M -4 -3 H 4 M 1 -6 L 4 -3 L 1 0 M 4 4 H -4 M -1 1 L -4 4 L -1 7"
          fill="none" stroke="#fff" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"/>
        <text y="-19" textAnchor="middle" className="station-name" fontSize="12">{name}</text>
      </g>
    })}
  </g>
})

export const BorderFlowLayer = memo(function BorderFlowLayer({ layer, report, filter, stations, access, bounds, scale, moving }: {
  layer: BorderLayer; report?: BorderReport; filter: BorderFilter; stations: Station[]; access: Record<string, DistrictAccess>;
  bounds: Rect; scale: number; moving: boolean
}) {
  const { t } = useTranslation()
  const data = useMemo(() => borderGateways.map((gate) => {
    const ports = gate.id === 'loWu' ? ['loWuRail'] as const : ['lokMaChauRoad', 'lokMaChauRail'] as const
    const byGate = Object.fromEntries(ports.map((id) => [id, report?.[id]]))
    const totals = borderTotals(byGate, filter)
    return { gate, totals, directions: borderDirections.map((direction) => ({ direction, row: borderTotals(byGate, filter, undefined, direction) })) }
  }), [report, filter])
  const connected = useMemo(() => layer === 'borderCoverage' ? borderConnections(stations, access) : undefined, [layer, stations, access])
  const areaMarks = useMemo(() => {
    if (layer !== 'borderDemand') return []
    const totals = borderTotals(report, filter)
    return Object.entries(totals.zones).filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a)
  }, [layer, report, filter])
  return <g pointerEvents="none" aria-hidden="true" data-testid="border-layer" data-mode={layer}>
    <defs>{borderDirections.map((way) => <marker key={way} id={'border-' + way} markerWidth={15 / scale} markerHeight={15 / scale}
      markerUnits="userSpaceOnUse" viewBox="0 0 10 10" refX="8" refY="5" orient="auto">
      <path d="M 1 1 L 9 5 L 1 9 Z" fill={directionColor[way]} stroke="#fffdf2" strokeWidth=".65" strokeLinejoin="round"/>
    </marker>)}</defs>
    {layer === 'borderDemand' && areaMarks.map(([id, count]) => {
      const zone = zoneAt(id)
      if (!zone) return null
      return <path key={id} d={zone.path} data-trips={count} fill="#7751ac"
        opacity={.1 + .52 * Math.sqrt(count / areaMarks[0][1])}/>
    })}
    {data.map(({ gate, totals, directions }) => <g key={gate.id}>
      {layer !== 'borderOD' && visibleLine(gate.point, gate.feeder, bounds) &&
        <line x1={gate.point.x} y1={gate.point.y} x2={gate.feeder.x} y2={gate.feeder.y}
          vectorEffect="non-scaling-stroke" stroke="#725489" strokeDasharray="3 5" strokeWidth="1.75" opacity=".77"/>}
      {layer === 'borderOD' && !moving && directions.flatMap(({ direction, row }) => Object.entries(row.zones)
        .filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a).slice(0, 6).map(([id, count]) => {
          const area = zoneAt(id)
          if (!area || !visibleLine(gate.point, area.point, bounds)) return null
          const inbound = direction === 'inbound'
          const from = inbound ? gate.point : area.point, to = inbound ? area.point : gate.point
          const control = { x: (from.x + to.x) / 2 + (inbound ? -28 : 28), y: (from.y + to.y) / 2 }
          return <path key={id + direction} data-testid="gateway-flow" data-trips={count} data-direction={direction}
            d={`M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}`} fill="none" stroke={directionColor[direction]}
            strokeWidth={1.4 + Math.min(6, Math.sqrt(count) / 8)} vectorEffect="non-scaling-stroke" opacity=".64"
            markerEnd={'url(#border-' + direction + ')'}/>
        }))}
      {layer === 'borderCoverage' && connected?.get(gate.id)?.map((entry) => {
        const stop = stations.find((station) => station.id === entry.stationId)
        if (!stop) return null
        const size = hongKong.map.cellSize
        const path = [...walkCells(stop.position, stop.level).keys()].map((index) => {
          const { column, row } = hongKong.cells[index]
          return 'M' + column * size + ' ' + row * size + 'h' + size + 'v' + size + 'h-' + size + 'Z'
        }).join('')
        return <g key={entry.stationId} data-testid="border-catchment">
          <path d={path} fill="#329979" opacity=".29"/>
          <line x1={gate.feeder.x} y1={gate.feeder.y} x2={stop.position.x} y2={stop.position.y} stroke="#197059"
            strokeDasharray="3 3" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
        </g>
      })}
      {layer === 'borderCongestion' && (totals.maxQueue > 0 || totals.peakLoad > 0) && <g data-testid="gateway-pressure">
        <circle cx={gate.point.x} cy={gate.point.y} r={Math.min(41, 14 + Math.sqrt(totals.maxQueue) / 2) / scale}
          fill="#cf6946" opacity=".32" stroke="#ab442f" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
        {totals.peakLoad > 0 && <circle cx={gate.feeder.x} cy={gate.feeder.y} r={(11 + 19 * totals.peakLoad) / scale}
          fill="#e29b52" opacity=".45" stroke="#b67743" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
      </g>}
      {layer === 'borderGateways' && inView(gate.feeder, bounds) && <text x={gate.feeder.x} y={gate.feeder.y + 21 / scale}
        textAnchor="middle" className="station-name" fontSize={11 / scale}>{t('border.feeder.' + gate.id)}</text>}
    </g>)}
  </g>
})
