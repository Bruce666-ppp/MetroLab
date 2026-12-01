import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { stationCapacity } from '../engine/network.ts'
import { stationPassengerCounts } from '../engine/stations.ts'
import type { StationKind, StationNetwork } from '../engine/stations.ts'
import type { GameState, Layer, Line, Point, Station } from '../engine/types.ts'
import { lineLabel, stationLabel } from './format.ts'
import { layoutStationLabels } from './stationMap.ts'
import type { Rect, StationLabelPosition, StationPosition } from './stationMap.ts'
import { StationGlyph, stationGlyphRadius } from './StationGlyph.tsx'
import type { LineDraft } from './interaction.ts'

const StationMark = memo(function StationMark({ id, point, name, services, lineIds, kind, colors, size, label, night,
  focusable, focused, selected, highlighted, snap, order, boarded, pressure, layer, chartColor, construction }: {
  id: string; point: Point; name: string; services: string; lineIds: string; kind: StationKind; colors: readonly string[]
  size: number; label?: StationLabelPosition; night: boolean; focused: boolean; selected: boolean; highlighted: boolean; snap: boolean
  focusable: boolean; order: number; boarded: number; pressure: number; layer: Layer; chartColor: string; construction: 'built'
}) {
  const radius = stationGlyphRadius[kind]
  const color = colors[0] || '#44736c'
  const emphasized = focused || selected || highlighted || snap
  return <g role="button" tabIndex={focusable ? 0 : -1} aria-label={name} aria-describedby={'station-services-' + id} className="map-station"
    data-testid="map-station" data-id={id} data-station-kind={kind} data-construction={construction}
    data-interchange={kind === 'interchange'} data-highlighted={highlighted} data-snap={snap} data-lines={lineIds}
    transform={`translate(${point.x} ${point.y}) scale(${size})`}>
    <desc id={'station-services-' + id}>{services}</desc>
    {layer === 'stationFlow' && boarded > 0 && <circle r={12 + Math.min(18, Math.sqrt(boarded / 35))}
      fill={chartColor} opacity=".28" stroke={chartColor} strokeWidth="1"/>}
    {layer === 'congestion' && pressure > 0 && <circle r={22 + pressure * 36}
      fill={chartColor} opacity={.18 + pressure * .33} stroke={chartColor} strokeWidth="1.6"/>}
    {night && <circle className="station-night-glow" r={radius + 4.5} fill="#fff5c9" opacity=".27" pointerEvents="none"/>}
    {emphasized && <circle r={radius + (snap ? 5.8 : 4)} fill={snap ? '#e6fae9' : '#d9f3e2'}
      stroke={color} strokeWidth={snap || selected ? '2.2' : '1.4'} strokeDasharray={snap ? '3 2' : undefined} />}
    <StationGlyph kind={kind} colors={colors}/>
    <circle r={Math.max(11, radius + 1.6)} fill="transparent"/>
    {order >= 0 && <g transform={`translate(${radius - 1} ${radius - 1})`} aria-hidden="true">
      <circle r="5.5" fill={color} stroke="#fffffa" strokeWidth="1.4"/>
      <text textAnchor="middle" dominantBaseline="central" fontSize="7.5" fill="#fff">{order + 1}</text>
    </g>}
    {pressure >= .83 && <circle cx={radius - 1} cy={-radius + 1} r="3" fill="#cc5d43" stroke="#fcfff7" strokeWidth="1.2"/>}
    {label && <text x={label.x} y={label.y} textAnchor={label.anchor} fontSize="12" pointerEvents="none"
      data-testid="map-station-label" className="station-name station-label">{name}</text>}
  </g>
})

interface Props {
  visible: StationPosition[]
  network: StationNetwork
  lineById: ReadonlyMap<string, Line>
  game: GameState
  draft?: LineDraft
  interchanges?: Station[]
  selectedId?: string
  focusId?: string
  hoverId?: string
  snapId?: string
  highlightedIds: ReadonlySet<string>
  view: { left: number; top: number; scale: number; width: number; height: number }
  reserves?: Rect[]
  night: boolean
  moving: boolean
  glow: boolean
  layer: Layer
  chartColor: string
  focus: (id: string | undefined) => void
  activate: (id: string) => void
}

const emptyColors: readonly string[] = []

export const StationLayer = memo(function StationLayer({ visible, network, lineById, game, draft, interchanges, selectedId, focusId, hoverId, snapId,
  highlightedIds, view, reserves, night, moving, glow, layer, chartColor, focus, activate }: Props) {
  const { t } = useTranslation()
  const { left, top, scale, width, height } = view
  const lineNames = useMemo(() => new Map([...lineById].map(([id, line]) => [id, lineLabel(line, t, false, game)])),
    [lineById, game.stations, game.growth, t])
  const metadata = useMemo(() => {
    const transferIds = new Set(interchanges?.map(({ id }) => id))
    const stopOrder = new Map(draft?.stops.map((id, index) => [id, index]))
    return new Map([...network.values()].map((node) => {
      const { station } = node
      const id = station.id
      const lines = node.services.flatMap(({ lineId }) => {
        const line = lineById.get(lineId)
        return line ? [line] : []
      })
      const stationName = draft?.stationNames?.[id] ? { ...station, names: draft.stationNames[id] } : station
      const order = stopOrder.get(id) ?? -1
      const kind: StationKind = transferIds.has(id) ? 'interchange' : node.kind
      const colors = transferIds.has(id) && draft ? [...lines.map((line) => line.color), draft.color] :
        lines.length ? lines.map((line) => line.color) : order >= 0 && draft ? [draft.color] : emptyColors
      return [id, { label: stationLabel(game, stationName, t), radius: stationGlyphRadius[kind] + .65, kind, order, colors,
        lines: lines.map((line) => line.id).join(' '), services: lines.map((line) => lineNames.get(line.id)).join(' · ') || t('service.unserved'),
        capacity: stationCapacity(station), construction: node.construction }]
    }))
  }, [network, lineById, lineNames, game.stations, game.growth, draft, interchanges, t])
  const countsById = useMemo(() => new Map(game.stations.map(({ id }) => [id, stationPassengerCounts(game, id)])),
    [game.stations, game.minute, game.queues, game.stationActivity])
  const labels = useMemo(() => moving ? undefined : layoutStationLabels(visible.map(({ station: { id }, point }) => {
    const { label, radius, kind, order } = metadata.get(id)!
    const priority = id === selectedId || id === focusId || id === hoverId || id === snapId ? 6 :
      order >= 0 || highlightedIds.has(id) ? 5 : kind === 'interchange' ? 3 : kind === 'terminal' ? 2 : 1
    return { id, label, x: (point.x - left) * scale, y: (point.y - top) * scale, radius, priority }
  }), width, height, reserves), [moving, visible, metadata, left, top, width, height, scale, reserves, selectedId, focusId, hoverId, snapId, highlightedIds])

  const targetId = (target: EventTarget) => target instanceof Element ? target.closest<SVGGElement>('.map-station')?.dataset.id : undefined
  return <g data-testid="station-layer" data-night={night} onFocus={(event) => focus(targetId(event.target))} onBlur={() => focus(undefined)}
    onKeyDown={(event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      const id = targetId(event.target)
      if (!id) return
      event.preventDefault()
      event.stopPropagation()
      activate(id)
    }}>
    {visible.map(({ station: { id }, point }) => {
      const { label, kind, colors, services, lines, order, capacity, construction } = metadata.get(id)!
      const counts = countsById.get(id)!
      return <StationMark key={id} id={id} point={point} kind={kind} colors={colors} size={1 / scale} name={label} label={labels?.get(id)}
        night={night && glow && !moving} focusable={point.x >= left && point.x <= left + width / scale && point.y >= top && point.y <= top + height / scale}
        services={services} lineIds={lines} snap={id === snapId} focused={id === focusId || id === hoverId} selected={id === selectedId}
        highlighted={highlightedIds.has(id)} order={order} boarded={counts.boarded + counts.alighted} pressure={counts.waiting / capacity}
        layer={layer} chartColor={chartColor} construction={construction}/>
    })}
  </g>
})
