import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Building2, Compass, Hand, Layers3, Map as MapIcon, Minus, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getCity, districtAt, minuteOfDay, populationOf } from '../engine/city.ts'
import { borderFilters, isBorderLayer } from '../engine/borderAccounts.ts'
import type { BorderFilter } from '../engine/borderAccounts.ts'
import type { GatewayId } from '../engine/borderHistory.ts'
import { operatingReport } from '../engine/reports.ts'
import { relocationQuote } from '../engine/actions.ts'
import { allTrack, openEndOf, sectionKey } from '../engine/alignment.ts'
import { canAfford, HKD } from '../engine/economy.ts'
import { isMarine } from '../engine/engineeringSurvey.ts'
import { clamp, distance } from '../engine/geometry.ts'
import { existingMtrStationAt } from '../engine/hongKong.ts'
import { stationPreview, stationRadius, stationSiteError, waitingAt } from '../engine/network.ts'
import { branchStart, quoteInsertion, roundPoint, waterTrackEnds } from '../engine/planning.ts'
import type { LineQuote } from '../engine/planning.ts'
import { railUsers } from '../engine/rails.ts'
import { layers } from '../engine/save.ts'
import type { GraphicsQuality } from '../engine/save.ts'
import { lineStationIds, routeFor } from '../engine/services.ts'
import type { StationNetwork } from '../engine/stations.ts'
import { curveSpeedKmh, ENGINEERING, minimumRadius, nearestOnTrack, offsetTrackPath, pieceTangent, pointOnTrack, radiusStatus, tangentsAgree, trackColors,
  trackCurves, trackLength, trackPath, unitsToMeters } from '../engine/track.ts'
import { trainPosition } from '../engine/trains.ts'
import type { GameState, Layer, Point, Speed, Station, TrackMethod, TrackSection } from '../engine/types.ts'
import { movingService } from '../engine/servicePlan.ts'
import type { networkReach } from '../engine/analytics.ts'
import { AnimatedTrain } from './AnimatedTrain.tsx'
import { BaseMap, layerColors } from './BaseMap.tsx'
import { BorderFlowLayer, BorderMarks } from './BorderMap.tsx'
import { cartography } from './cartography.ts'
import { DrawControls, EngineeringLegend, MethodSelector } from './Engineering.tsx'
import { curveRadiusText, gameMoney, lineCode, lineLabel, number, stationLabel, stationNameAt, trainCode } from './format.ts'
import { graphics } from './graphics.ts'
import { HongKongAnalysis } from './HongKongAnalysis.tsx'
import { HongKongMap } from './HongKongMap.tsx'
import { StationLayer } from './StationLayer.tsx'
import { mapLabelWidth, stationPositionIndex } from './stationMap.ts'
import type { Rect } from './stationMap.ts'
import { activeGaps, appendDraftStop, appendHongKongStop, canDraw, closeDraft, draftPosition, editControl, loopTarget, moveDraftStation,
  placesHongKongStation, quoteDraft, replaceDraftStop, setDraftSectionControls } from './interaction.ts'
import type { ConstructionConnection, ControlSelection, EditTarget, LineDraft, MapTarget, Selection, Tool } from './interaction.ts'
import type { PerformanceStats } from './performanceStats.ts'
import { sectionPath, trackMapIndex, visibleTrackIndex } from './trackMap.ts'

interface Props {
  game: GameState
  stationNetwork: StationNetwork
  reach: ReturnType<typeof networkReach>
  layer: Layer
  setLayer: (layer: Layer) => void
  borderFilter?: BorderFilter
  setBorderFilter?: (filter: BorderFilter) => void
  pickGateway?: (id: GatewayId) => void
  flat: boolean
  quality: GraphicsQuality
  stats?: PerformanceStats
  speed: Speed
  toggleView: () => void
  tool: Tool
  selected: Selection
  draft?: LineDraft
  draftQuote?: LineQuote
  focusPoint?: Point
  demolitionTarget?: EditTarget
  throughPreview?: { sections: TrackSection[]; color: string }
  insertionPoint?: Point
  stationMethod: TrackMethod
  setStationMethod: (method: TrackMethod) => void
  clickMap: (target: MapTarget) => void
  addStop: (id: string) => void
  chooseDraftLine: (id: string) => void
  changeBuildType: (branch: boolean) => void
  commitLine: () => void
  cancelDraft: () => void
  smooth: () => void
  toggleControl: () => void
  setDraftPlacement: (station: boolean) => void
  draftMethod: (method: TrackMethod) => void
  scheduleDraft: (value: boolean) => void
  editPlan: () => void
  discardDraft: () => void
  applySection: () => void
  resumeDraft: () => void
}

interface Camera extends Point { zoom: number }
interface Hover { world: Point; screen: Point; shift: boolean; stationId?: string }
type Gesture = { x: number; y: number; camera: Camera; pointer: number; kind: 'pan' | 'draw' | 'edit'; last?: string;
  station?: string; control?: ControlSelection; moved?: boolean }
const extent = (city: { width: number; height: number }): Camera => ({ x: city.width * 0.5, y: city.height * 0.5, zoom: 1 })
const emptyStations: Station[] = []
const marinePaths = new WeakMap<TrackSection, string>()
function marinePath(section: TrackSection) {
  let path = marinePaths.get(section)
  if (path === undefined) {
    path = section.pieces.filter(isMarine).map((piece) => trackPath([piece])).join('')
    marinePaths.set(section, path)
  }
  return path
}

function TurnoutPreview({ quote, scale, color }: { quote: LineQuote; scale: number; color: string }) {
  const turnout = quote.turnout
  if (!turnout) return null
  const { point, tangent, direction } = turnout
  const section = quote.rows[0]?.section
  const length = section ? trackLength(section.pieces) : 0
  const angle = Math.atan2(tangent.y, tangent.x) * 180 / Math.PI
  const lead = { x: point.x - tangent.x * 19 / scale, y: point.y - tangent.y * 19 / scale, angle }
  const outward = section && pointOnTrack(section.pieces, Math.min(length * .7, 32 / scale))
  const inward = section && pointOnTrack(section.pieces, Math.min(length * .34, 18 / scale))
  const arrow = (position: { x: number; y: number; angle: number }, reverse = false) => <g
    transform={`translate(${position.x} ${position.y}) rotate(${position.angle + (reverse ? 180 : 0)}) scale(${1 / scale})`}>
    <path d="M -5,-4 3,0 -5,4" fill="none" stroke="#fffdf8" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M -5,-4 3,0 -5,4" fill="none" stroke={color} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"/>
  </g>
  return <g data-testid="turnout-preview" data-direction={direction} data-curvature={turnout.curvature}
    data-radius={quote.radius ?? 'straight'} pointerEvents="none">
    <circle cx={point.x} cy={point.y} r={6 / scale} fill="#fffef6" stroke={color} strokeWidth="2.6" vectorEffect="non-scaling-stroke"/>
    {section && arrow(lead)}
    {outward && arrow(outward)}
    {inward && arrow(inward, true)}
  </g>
}

export function CityMap({ game, stationNetwork, reach, layer: savedLayer, setLayer, flat, quality, stats, speed, toggleView, tool, selected, draft, draftQuote, insertionPoint,
  focusPoint, demolitionTarget, throughPreview, editPlan, discardDraft, applySection, resumeDraft,
  stationMethod, setStationMethod, clickMap, addStop, chooseDraftLine, changeBuildType, commitLine, cancelDraft, smooth, toggleControl, setDraftPlacement,
  draftMethod, scheduleDraft, borderFilter = 'all', setBorderFilter, pickGateway }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const city = getCity(game.cityId)
  const hongKong = Boolean(city.hongKong)
  const mapLayers = hongKong ? layers : layers.filter((layer) => !isBorderLayer(layer) &&
    !['employment', 'activity', 'od', 'flow', 'stationFlow', 'unmet', 'trains'].includes(layer))
  const layer = mapLayers.includes(savedLayer) ? savedLayer : 'standard'
  const borderLayer = hongKong && isBorderLayer(layer) ? layer : undefined
  const borderReport = useMemo(() => borderLayer && borderLayer !== 'borderGateways' && borderLayer !== 'borderCoverage' ?
    borderFilter === 'all' ? game.hongKong?.border : operatingReport(game, 'month').border : undefined, [game, borderLayer, borderFilter])
  const hour = Math.floor(game.minute / 60)
  const analysisClock = useMemo(() => ({ calendarStart: game.calendarStart, minute: hour * 60 }), [game.calendarStart, hour])
  const halfHour = Math.floor(game.minute / 30)
  const gatewayClock = useMemo(() => ({ calendarStart: game.calendarStart, minute: halfHour * 30 }), [game.calendarStart, halfHour])
  const maximumZoom = hongKong ? 13 : 3.8
  const viewport = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const [size, setSize] = useState({ width: 1100, height: 660 })
  const [camera, setCamera] = useState<Camera>(() => extent(city))
  const cameraTarget = useRef(camera)
  const frame = useRef(0)
  const pending = useRef<{ camera?: Camera; hover?: () => void }>({})
  const zoomTimer = useRef(0)
  const [hover, setHover] = useState<Hover>()
  const [focusedStation, setFocusedStation] = useState<string>()
  const [panning, setPanning] = useState(false)
  const [zooming, setZooming] = useState(false)
  const moving = panning || zooming
  const baseScale = hongKong ? Math.max(size.width / (city.width * 1.33), size.height / (city.height * .95)) :
    Math.max(size.width / (city.width + 18), size.height / (city.height + 18))
  const scale = baseScale * camera.zoom
  const left = camera.x - size.width / scale / 2
  const top = camera.y - size.height / scale / 2
  const screenTransform = useRef({ baseScale, width: size.width, height: size.height })
  screenTransform.current = { baseScale, width: size.width, height: size.height }
  const stationView = useMemo(() => ({ left, top, scale, width: size.width, height: size.height }), [left, top, scale, size])
  const viewBounds = useMemo(() => ({ left: left - 32 / scale, top: top - 32 / scale,
    right: left + (size.width + 32) / scale, bottom: top + (size.height + 32) / scale }), [left, top, scale, size])

  const flushInput = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = 0
    const changes = pending.current
    pending.current = {}
    if (changes.camera) setCamera(changes.camera)
    changes.hover?.()
  }, [])
  const scheduleInput = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(flushInput)
  }, [flushInput])
  useLayoutEffect(() => {
    if (!focusPoint) return
    cameraTarget.current = pending.current.camera = { ...focusPoint, zoom: Math.max(2.8, cameraTarget.current.zoom) }
    scheduleInput()
  }, [focusPoint, scheduleInput])
  const clearHover = useCallback(() => {
    pending.current.hover = undefined
    setHover(undefined)
  }, [])
  const noteZoom = useCallback(() => {
    setZooming(true)
    window.clearTimeout(zoomTimer.current)
    zoomTimer.current = window.setTimeout(() => setZooming(false), 150)
  }, [])
  useEffect(() => () => {
    if (frame.current) cancelAnimationFrame(frame.current)
    window.clearTimeout(zoomTimer.current)
  }, [])

  useEffect(() => {
    const view = viewport.current
    if (!view) return
    const resize = new ResizeObserver(([entry]) => setSize({
      width: entry.contentRect.width || 1, height: entry.contentRect.height || 1,
    }))
    resize.observe(view)
    return () => resize.disconnect()
  }, [])

  useEffect(() => {
    const map = svg.current
    if (!map) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = map.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const { baseScale, width, height } = screenTransform.current
      const current = cameraTarget.current
      const zoom = clamp(current.zoom * Math.exp(-clamp(event.deltaY, -85, 85) * 0.0038), .47, maximumZoom)
      if (zoom === current.zoom) return
      const delta = (1 - current.zoom / zoom) / (baseScale * current.zoom)
      cameraTarget.current = pending.current.camera = {
        x: current.x + (x - width / 2) * delta, y: current.y + (y - height / 2) * delta, zoom,
      }
      clearHover()
      noteZoom()
      scheduleInput()
    }
    map.addEventListener('wheel', wheel, { passive: false })
    return () => map.removeEventListener('wheel', wheel)
  }, [maximumZoom, clearHover, noteZoom, scheduleInput])

  function setView(next: Camera) {
    cameraTarget.current = next
    pending.current.camera = undefined
    clearHover()
    setCamera(next)
  }
  function zoomBy(factor: number) {
    const current = cameraTarget.current
    noteZoom()
    setView({ ...current, zoom: clamp(current.zoom * factor, .47, maximumZoom) })
  }
  const reset = () => setView(extent(city))
  const stations = useMemo(() => new Map(game.stations.map((station) => [station.id, station])), [game.stations])
  // The simulation clock changes dispatch times without changing map geometry or serving lines.
  const mapLines = useMemo(() => ({ lines: game.lines, infrastructure: game.infrastructure, connections: game.connections }), [stationNetwork])
  const lineById = useMemo(() => new Map(mapLines.lines.map((line) => [line.id, line])), [mapLines])
  const connectionLine = draft?.connection?.chosen
  const selectedLine = connectionLine ? lineById.get(connectionLine) : selected?.type === 'line' ? lineById.get(selected.id) : undefined
  const selectedStation = selected?.type === 'station' ? stations.get(selected.id) : undefined
  const highlightedLines = useMemo(() => new Set(selectedStation ?
    stationNetwork.get(selectedStation.id)?.services.map(({ lineId }) => lineId) : selectedLine ? [selectedLine.id] : []),
  [selectedStation, selectedLine, stationNetwork])
  const highlightedStops = useMemo(() => new Set(selectedLine ? lineStationIds(selectedLine) : []), [selectedLine])
  const owners = useMemo(() => railUsers(mapLines.lines), [mapLines])
  const sharedRails = useMemo(() => [...owners].flatMap(([id, lines]) => {
    const section = mapLines.infrastructure?.[id]
    return section && lines.length > 1 ? [{ id, lines, section }] : []
  }), [mapLines, owners])
  const alignments = useMemo(() => {
    const sharedIds = new Set(sharedRails.map(({ id }) => id))
    return mapLines.lines.map((line) => {
      const sections = allTrack(line)
      const independent = sections.flatMap((section) => section.rails?.some((rail) => sharedIds.has(rail.id)) ?
        section.rails.flatMap((rail) => {
          const track = mapLines.infrastructure?.[rail.id]
          return track && !sharedIds.has(rail.id) ? [track] : []
        }) : [section])
      return { line, sections, independent }
    })
  }, [mapLines, sharedRails])
  const hitsAt = useMemo(() => trackMapIndex(mapLines.lines), [mapLines])
  const links = useMemo(() => Object.entries(mapLines.connections ?? {}), [mapLines])
  const draftTracks = useMemo(() => draftQuote?.rows.map(({ section }) => section) ?? [], [draftQuote])
  const gapTracks = useMemo(() => draft ? activeGaps(game, draft).flatMap(([from, to]): TrackSection[] => {
    const start = draftPosition(game, draft, from) ?? draftQuote?.turnout?.point
    const end = draftPosition(game, draft, to)
    return start && end ? [{ from, to, controls: [], pieces: [{ kind: 'straight', from: start, to: end }] }] : []
  }) : [], [draft, game.stations, game.lines, draftQuote?.turnout])
  const draftIndex = useMemo(() => visibleTrackIndex([...draftTracks, ...gapTracks]), [draftTracks, gapTracks])
  const showSegmentFlow = hongKong && (layer === 'flow' || layer === 'congestion')
  const railSections = useMemo(() => showSegmentFlow ? Object.entries(mapLines.infrastructure ?? {}) : [], [mapLines, showSegmentFlow])
  const drawableSections = useMemo(() => [...new Set([...alignments.flatMap(({ sections, independent }) => [...sections, ...independent]),
    ...sharedRails.map(({ section }) => section), ...railSections.map(([, section]) => section), ...links.map(([, section]) => section)])],
  [alignments, sharedRails, railSections, links])
  const queryTracks = useMemo(() => visibleTrackIndex(drawableSections), [drawableSections])
  const visibleTrack = useMemo(() => queryTracks(viewBounds), [queryTracks, viewBounds])
  const visibleAlignments = useMemo(() => alignments.flatMap(({ line, sections, independent }) => {
    const visible = independent.filter((section) => visibleTrack.has(section))
    const visibleSections = sections.filter((section) => visibleTrack.has(section))
    return visible.length || visibleSections.length ?
      [{ line, sections: visibleSections, independent: visible, allIndependent: independent, path: visible.map(sectionPath).join('') }] : []
  }).sort((a, b) => Number(highlightedLines.has(a.line.id)) - Number(highlightedLines.has(b.line.id))),
  [alignments, visibleTrack, highlightedLines])
  const builtControls = useMemo(() => tool === 'demolish' ? visibleAlignments.flatMap(({ line, sections }) => sections.flatMap((section) => {
    const branch = line.branches?.find((entry) => entry.track.includes(section))
    const index = openEndOf(section) ?? (branch?.track ?? line.track).indexOf(section)
    const key = sectionKey(branch && index === 0 ? branchStart : section.from, section.to)
    return section.controls.map((point, control): Extract<EditTarget, { type: 'builtControl' }> => ({
      type: 'builtControl', point, control: { key, index: control },
      section: { type: 'section', id: line.id, branchId: branch?.id, index, from: section.from, to: section.to },
    }))
  })) : [], [tool, visibleAlignments])
  const sharedDisplay = useMemo(() => sharedRails.map((entry) => {
    const lane = Math.min(4, 16 / entry.lines.length)
    const bands = entry.lines.map((_, index) => offsetTrackPath(entry.section.pieces, (index - (entry.lines.length - 1) / 2) * lane / scale))
    return { ...entry, lane, bands }
  }), [sharedRails, scale])
  const trains = useMemo(() => game.trains.flatMap((train) => {
    const line = lineById.get(train.lineId)
    const point = line && movingService(line, train, game.minute) ? trainPosition(train, line, stations) : undefined
    const station = line && stations.get(routeFor(line, train.routeId)?.stops[train.at] ?? '')
    return line && point && station ? [{ train, line, point, station }] : []
  }), [game.trains, lineById, stations, game.minute])
  const visibleTrains = useMemo(() => trains.filter(({ point }) => point.x >= viewBounds.left && point.x <= viewBounds.right &&
    point.y >= viewBounds.top && point.y <= viewBounds.bottom), [trains, viewBounds])
  const stationIndex = useMemo(() => stationPositionIndex(game.stations, draft?.stationMoves), [game.stations, draft?.stationMoves])
  const drawing = tool === 'line' && canDraw(draft)
  const pickingTurnout = Boolean(drawing && draft?.branch && (!draft.turnout || draft.relocatingTurnout))
  const closureId = drawing && draft ? loopTarget(game, draft) : undefined
  const closurePoint = draft && closureId ? draftPosition(game, draft, closureId) : undefined
  const closureAt = (point: Point) => closureId && closurePoint && distance(closurePoint, point) <= Math.min(30, 14 / scale)
  const turnoutAt = useCallback((point: Point, lineId = draft?.id) => {
    const hit = hitsAt(point, Math.min(27, 14 / scale), { lineId })[0]
    if (!hit) return
    const length = trackLength(hit.section.pieces), snap = Math.min(5, 8 / scale)
    return { ...hit, location: { from: hit.section.from, to: hit.section.to,
      offset: hit.offset < snap ? 0 : length - hit.offset < snap ? length : hit.offset } }
  }, [hitsAt, scale, draft?.id])
  const canChooseConnection = drawing && hongKong && draft?.kind === 'draw' && !draft.id && !draft.branch &&
    !draft.stops.length && !draft.pending.length
  const connectionAt = useCallback((point: Point, station?: Station): ConstructionConnection | undefined => {
    if (!canChooseConnection) return
    if (station) {
      const candidates = stationNetwork.get(station.id)?.services.map(({ lineId }) => {
        const line = lineById.get(lineId)!
        const section = line.track.find((entry) => entry.from === station.id || entry.to === station.id)
        const location = section && { from: section.from, to: section.to,
          offset: section.from === station.id ? 0 : trackLength(section.pieces) }
        return { lineId, location }
      }) ?? []
      if (candidates.length) return { point: station.position, stationId: station.id, candidates, chosen: candidates[0].lineId }
      return
    }
    const primary = hitsAt(point, Math.min(15, 9 / scale))[0]
    if (!primary) return
    const candidates = hitsAt(primary.point, .018).map(({ lineId }) => {
      const match = turnoutAt(primary.point, lineId)
      return { lineId, location: match && match.distance <= .018 ? match.location : undefined }
    })
    return { point: primary.point, candidates, chosen: primary.lineId }
  }, [canChooseConnection, hitsAt, lineById, scale, stationNetwork, turnoutAt])
  const activateStation = useCallback((id: string) => {
    const station = stations.get(id)!
    if (drawing) {
      const connection = connectionAt(station.position, station)
      if (connection) clickMap({ point: station.position, connection, selection: { type: 'station', id } })
      else addStop(id)
    } else if (tool !== 'move') clickMap({ point: station.position, selection: { type: 'station', id }, editTarget: { type: 'station', id } })
  }, [tool, drawing, stations, connectionAt, clickMap, addStop])
  const handles = useMemo(() => draft?.kind === 'edit' ? (draftQuote?.rows ?? []).flatMap(({ section, reused }) => {
    const key = sectionKey(section.from, section.to)
    if (draft.localStation || draft.localSection && draft.localSection !== key) return []
    if (reused && !draft.branch && !lineById.get(draft.id ?? '')?.track.some((entry) => entry.from === section.from && entry.to === section.to)) return []
    const controls = section.controls.map((point, index) => ({ point, key, index }))
    if (hongKong) for (const { side, point } of waterTrackEnds(section)) {
      controls.push({ point, key, index: side === 'head' ? -1 : section.controls.length })
    }
    return controls
  }) : draft && !draft.localStation ? [...Object.entries(draft.controls).flatMap(([key, points]) =>
    !draft.localSection || draft.localSection === key ? points.map((point, index) => ({ key, point, index })) : []),
    ...draft.pending.map((point, index) => ({ key: 'pending', point, index }))] : [], [draft, draftQuote, lineById, hongKong])

  function selectableControl(point: Point) {
    let nearest: typeof handles[number] | undefined
    let closest = (draft?.kind === 'draw' ? 5.5 : 12) / scale
    for (const handle of handles) {
      const gap = distance(handle.point, point)
      if (gap <= closest) { nearest = handle; closest = gap }
    }
    return nearest
  }

  function coordinates(map: SVGSVGElement, clientX: number, clientY: number, shift: boolean): Hover {
    const bounds = map.getBoundingClientRect()
    const screen = { x: clientX - bounds.left, y: clientY - bounds.top }
    const transform = map.getScreenCTM()
    const world = transform ? new DOMPoint(clientX, clientY).matrixTransform(transform.inverse()) :
      { x: left + screen.x / scale, y: top + screen.y / scale }
    return { screen, world: { x: world.x, y: world.y }, shift }
  }

  function stationAt(point: Point, precise = false): Station | undefined {
    if (drawing) {
      if (pickingTurnout || draft?.control || draft?.placingControl) return undefined
      const radius = hongKong ? precise ? Math.min(13, 14 / scale) : Math.min(32, 18 / scale) : 18 / scale
      const station = stationIndex.closest(point, radius)?.station
      if (hongKong && !placesHongKongStation(draft, precise) && !(station && draft?.kind === 'edit' && draft.stops.includes(station.id))) {
        return undefined
      }
      return station
    }
    if (hongKong && tool === 'station') return stationIndex.closest(point, Math.min(13, 14 / scale))?.station
    const found = stationIndex.closest(point, 15 / scale)
    if (!found) return undefined
    const gap = distance(found.point, point) * scale
    const radius = stationNetwork.get(found.station.id)?.interchange ? 15 : 11
    if (gap > radius) return undefined
    // Leave the center of a short shared segment clickable between two station marks.
    if (tool === 'select' && gap > 10 && sharedRails.some(({ section }) =>
      (nearestOnTrack(section.pieces, point)?.distance ?? Infinity) * scale <= 3)) return undefined
    return found.station
  }

  function targetAt(point: Point, precise: boolean): Selection {
    const station = stationAt(point, precise)
    if (station) return { type: 'station', id: station.id }
    const train = trains.find((entry) => distance(point, entry.point) <= 12 / scale)
    if (train) return { type: 'train', id: train.train.id }
    const hit = hitsAt(point, 9 / scale)[0]
    const shared = sharedRails.find(({ section }) => (nearestOnTrack(section.pieces, point)?.distance ?? Infinity) <= (hit?.distance ?? 9 / scale) + 0.01)
    if (shared) return { type: 'track', id: shared.id }
    if (hit) return { type: 'line', id: hit.lineId }
    const district = districtAt(city, point)
    return district.score < 1.23 ? { type: 'district', id: district.area.id } : undefined
  }

  function insertionHits(point: Point) {
    const primary = hitsAt(point, 11 / scale)[0]
    return primary ? hitsAt(primary.point, .012) : []
  }

  function editTargetAt(point: Point): EditTarget | undefined {
    const planned = draft?.stops.find((id) => draft.proposed[id] && distance(draft.proposed[id], point) * scale < 9)
    const station = planned ?? stationAt(point)?.id
    if (station) return { type: 'station', id: station }
    const handle = selectableControl(point)
    if (handle) return { type: 'control', control: handle }
    const builtControl = builtControls.find((entry) => distance(entry.point, point) * scale <= 7)
    if (builtControl) return builtControl
    const tolerance = 9 / scale
    const candidates = draftIndex({ left: point.x - tolerance, right: point.x + tolerance,
      top: point.y - tolerance, bottom: point.y + tolerance })
    let gap = tolerance
    let found: TrackSection | undefined
    for (const section of candidates) {
      const hit = nearestOnTrack(section.pieces, point)
      if (hit && hit.distance <= gap) { found = section; gap = hit.distance }
    }
    const hit = hitsAt(point, Math.min(tolerance, gap))[0]
    if (found && (draft?.kind === 'draw' || !hit)) return { type: 'draftSection', key: sectionKey(found.from, found.to) }
    if (hit) return { type: 'section', id: hit.lineId, branchId: hit.branchId, index: hit.end ?? hit.index,
      from: hit.section.from, to: hit.section.to }
    const link = links.find(([, section]) => (nearestOnTrack(section.pieces, point)?.distance ?? Infinity) <= tolerance)
    if (link) return { type: 'connection', id: link[0] }
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button > 2 || gesture.current) return
    const point = coordinates(event.currentTarget, event.clientX, event.clientY, event.shiftKey).world
    const primary = event.button === 0 && !event.shiftKey && !draft?.control
    const control = primary && drawing && !pickingTurnout && !(hongKong && placesHongKongStation(draft)) ? selectableControl(point) : undefined
    const marker = primary && (drawing || tool === 'move') && !control ? stationAt(point) : undefined
    const planned = primary && drawing && draft && !control && !pickingTurnout ? draft.stops.find((id) =>
      (!draft.localStation || draft.localStation === id) && !draft.localSection &&
      draft.proposed[id] && distance(draft.proposed[id], point) * scale < 9) : undefined
    const movable = planned ?? (marker && (tool === 'move' ? selectedStation?.id === marker.id :
      hongKong && draft?.kind === 'edit' && !draft.localSection && (!draft.localStation || draft.localStation === marker.id) &&
      draft.stops.includes(marker.id)) ? marker.id : undefined)
    const choosingConnection = canChooseConnection && marker && stationNetwork.get(marker.id)?.services.length
    const kind = control || movable ? 'edit' : marker && drawing && !draft?.localStation && !draft?.localSection && !choosingConnection ? 'draw' : 'pan'
    event.currentTarget.focus({ preventScroll: true })
    gesture.current = { x: event.clientX, y: event.clientY, camera: cameraTarget.current, pointer: event.pointerId,
      kind, last: marker?.id, station: movable, control }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (kind === 'draw' && marker) addStop(marker.id)
  }

  function queueHover(event: ReactPointerEvent<SVGSVGElement>, measured?: Hover) {
    const { currentTarget, clientX, clientY, shiftKey } = event
    pending.current.hover = () => {
      const location = measured ?? coordinates(currentTarget, clientX, clientY, shiftKey)
      if (tool === 'select' && layer !== 'engineering') {
        const id = stationAt(location.world)?.id
        setHover((previous) => id === previous?.stationId ? previous : id ? { ...location, stationId: id } : undefined)
      } else setHover(location)
    }
    scheduleInput()
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const current = gesture.current
    if (!current) {
      queueHover(event)
      return
    }
    if (current.pointer !== event.pointerId) return
    if (current.kind === 'edit') {
      current.moved ||= Math.hypot(event.clientX - current.x, event.clientY - current.y) >= (current.control ? 2 : 4)
      queueHover(event)
      return
    }
    if (current.kind === 'draw') {
      const location = coordinates(event.currentTarget, event.clientX, event.clientY, event.shiftKey)
      queueHover(event, location)
      const station = stationAt(location.world, location.shift)
      if (station && station.id !== current.last) {
        current.last = station.id
        addStop(station.id)
      }
      return
    }
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (!current.moved) {
      if (Math.hypot(dx, dy) < 5) return
      current.moved = true
      setPanning(true)
      clearHover()
    }
    const panScale = baseScale * current.camera.zoom
    cameraTarget.current = pending.current.camera = { ...current.camera,
      x: clamp(current.camera.x - dx / panScale, -city.width * .2, city.width * 1.2),
      y: clamp(current.camera.y - dy / panScale, -city.height * .2, city.height * 1.2),
    }
    scheduleInput()
  }

  function pointerUp(event: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const current = gesture.current
    if (!current || current.pointer !== event.pointerId) return
    gesture.current = undefined
    setPanning(false)
    pending.current.hover = undefined
    if (pending.current.camera) flushInput()
    if (!cancelled && current.kind === 'edit' && current.moved) {
      clickMap({ point: coordinates(event.currentTarget, event.clientX, event.clientY, event.shiftKey).world,
        draggedStation: current.station, draggedControl: current.control })
      return
    }
    if (cancelled || current.kind === 'draw' || current.kind === 'pan' && current.moved || event.button !== 0 ||
        Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 5) return
    const location = coordinates(event.currentTarget, event.clientX, event.clientY, event.shiftKey)
    if (tool !== 'select') setHover(location)
    const { world } = location
    const selection = tool === 'line' && closureId && closureAt(world) ? { type: 'station' as const, id: closureId } : targetAt(world, event.shiftKey)
    const hits = tool === 'station' && selection?.type !== 'station' ? insertionHits(world) : []
    const turnout = pickingTurnout ? turnoutAt(world) : undefined
    clickMap({ point: world, selection, shift: event.shiftKey, control: selectableControl(world),
      editTarget: tool === 'modify' || tool === 'demolish' || tool === 'connect' ? editTargetAt(world) : undefined,
      connection: tool === 'line' && connectionAt(world, selection?.type === 'station' ? stations.get(selection.id) : undefined) || undefined,
      turnout: turnout && { lineId: turnout.lineId, location: turnout.location },
      trackPoint: hits[0]?.point, trackLines: hits.map((hit) => hit.lineId), surveyTolerance: Math.min(11, 14 / scale) })
  }

  const hoveredStation = hover && !panning ? stationAt(hover.world, hover.shift) : undefined
  const removal = tool === 'demolish' ? hover && !moving ? editTargetAt(hover.world) ?? demolitionTarget : demolitionTarget : undefined
  const removalPoint = removal?.type === 'station' ? stations.get(removal.id)?.position ?? draft?.proposed[removal.id] :
    removal?.type === 'control' ? handles.find((handle) =>
      handle.key === removal.control.key && handle.index === removal.control.index)?.point : removal?.type === 'builtControl' ? removal.point : undefined
  const removalSections = removal?.type === 'section' ? (() => {
    const line = lineById.get(removal.id)
    if (typeof removal.index === 'string') return [line?.openEnds?.[removal.index]]
    const route = removal.branchId ? line?.branches?.find((branch) => branch.id === removal.branchId)?.track : line?.track
    return [route?.[removal.index]]
  })() : removal?.type === 'connection' ? [mapLines.connections?.[removal.id]] :
    removal?.type === 'draftSection' ? [...draftTracks, ...gapTracks].filter((section) => sectionKey(section.from, section.to) === removal.key) :
    removal?.type === 'station' ? (stationNetwork.get(removal.id)?.services ?? []).flatMap(({ lineId }) => {
      const line = lineById.get(lineId)
      return line ? allTrack(line).filter((section) => section.from === removal.id || section.to === removal.id) : []
    }) : []
  const placingStation = drawing && hongKong && !pickingTurnout && placesHongKongStation(draft, hover?.shift)
  const hoverSiteError = hongKong && hover && (placingStation || tool === 'station' || tool === 'move') ? stationSiteError(city, hover.world) : undefined
  const trackInsertion = hover && tool === 'station' && !hoveredStation && !hoverSiteError ? insertionHits(hover.world) : []
  const previewPoint = insertionPoint ?? trackInsertion[0]?.point ?? (hover && hongKong ? roundPoint(hover.world) : hover?.world)
  const preview = previewPoint && (tool === 'move' || tool === 'station' && !hoveredStation)
    ? stationPreview(city, game, previewPoint, tool === 'move' ? selectedStation?.id : undefined,
      tool === 'move' ? selectedStation?.method : trackInsertion.length ? undefined : stationMethod) : undefined
  const moveQuote = preview && previewPoint && tool === 'move' && selectedStation
    ? relocationQuote(game, selectedStation.id, previewPoint) : undefined
  const stationQuote = trackInsertion[0] && quoteInsertion(game, trackInsertion[0].point, [trackInsertion[0].lineId])
  const previewCost = moveQuote?.cost ?? stationQuote?.cost ?? preview?.cost ?? 0
  const previewError = (insertionPoint ? undefined : hoverSiteError) ?? preview?.error ?? moveQuote?.error ?? stationQuote?.error ??
    (preview && !canAfford(game, previewCost) ? 'funds' : undefined)
  const previewSiteError = previewError === 'outOfBounds' || previewError === 'water' || previewError === 'restrictedStationSite'
  const oldDraftLine = draft && lineById.get(draft.id ?? '')
  const ghostId = 'hover-preview'
  let hoverDraft: LineDraft | undefined
  let branchGuide: { id: string; point: Point } | undefined
  const dragging = gesture.current?.kind === 'edit' && gesture.current.moved ? gesture.current : undefined
  const closing = Boolean(hover && !moving && !dragging && closureAt(hover.world))
  const turnoutHit = pickingTurnout && hover && !moving ? turnoutAt(hover.world) : undefined
  if (drawing && draft?.relocatingTurnout && turnoutHit) hoverDraft = { ...draft, turnout: turnoutHit.location }
  else if (drawing && draft && hover && dragging?.station) hoverDraft = moveDraftStation(draft, dragging.station, hover.world)
  else if (drawing && draft && hover && dragging?.control) hoverDraft = editControl(draft, dragging.control, hover.world)
  else if (drawing && draft?.localSection && hover && !moving && (draft.control || draft.redrawing)) {
    hoverDraft = draft.control ? editControl(draft, draft.control, hover.world) :
      setDraftSectionControls(draft, [...draft.controls[draft.localSection] ?? [], hover.world])
  }
  else if (draft && closing && !oldDraftLine?.branches?.length) hoverDraft = closeDraft(draft, closureId!)
  else if (drawing && draft && !draft.localSection && !draft.localStation && hover && !panning && !pickingTurnout && !closing &&
      (!draft.circular || draft.insertion !== undefined || draft.replacement !== undefined || draft.control) &&
      (draft.stops.length || hongKong && (draft.pending.length || draft.branch))) {
    const last = draft.pending.at(-1) ?? draftPosition(game, draft, draft.stops.at(-1)!)
    if (draft.control) hoverDraft = editControl(draft, draft.control, hover.world)
    else if ((hoveredStation || !last || distance(last, hover.world) > 13 / scale) &&
        (draft.kind === 'draw' || draft.insertion !== undefined || placingStation) &&
        (!hoveredStation || !draft.stops.includes(hoveredStation.id) && (draft.branch || !oldDraftLine?.stops.includes(hoveredStation.id)))) {
      const id = hoveredStation?.id ?? ghostId
      const point = hoveredStation ? undefined : hover.world
      if (!hongKong) hoverDraft = appendDraftStop(draft, id, point)
      else if (!placingStation && draft.branch && (draft.kind === 'draw' || draft.pending.length)) {
        branchGuide = { id: ghostId, point: hover.world }
        hoverDraft = appendDraftStop(draft, ghostId)
      } else if (!placingStation) hoverDraft = { ...draft, pending: [...draft.pending, hover.world] }
      else if (hoveredStation || !hoverSiteError || draft.branch) {
        hoverDraft = draft.replacement !== undefined ? replaceDraftStop(draft, id, point) :
          appendHongKongStop(game, draft, id, point, Math.min(11, 14 / scale))
      }
    }
  }
  const hoverQuote = hoverDraft ? quoteDraft(game, hoverDraft, oldDraftLine, branchGuide) : undefined
  const drawnQuote = hoverQuote ?? draftQuote
  const drawnDraft = hoverDraft ?? draft
  const plannedStations = drawnQuote?.newStations.filter((station) => station.id !== ghostId) ?? emptyStations
  const candidatePosition = drawing && draft && !draft.localSection && !draft.localStation && !draft.connection && hover && (!hongKong || placingStation) && !panning && !draft.control && !hoveredStation && !dragging && !closing &&
    (!draft.circular || draft.insertion !== undefined || draft.replacement !== undefined)
    ? roundPoint(hoverDraft?.proposed[ghostId] ?? hover.world) : undefined
  const candidateSiteError = candidatePosition && (hoverSiteError ?? stationSiteError(city, candidatePosition))
  const matchingStation = hongKong && hover && !hoveredStation && !hoverSiteError && !panning && !dragging && (placingStation || tool === 'station')
    ? existingMtrStationAt(candidatePosition ?? previewPoint ?? hover.world, game.stations.filter((station) => !draft?.stops.includes(station.id))) : undefined
  const plannedStationHit = hongKong ? Math.min(13, 11 / scale) : 11 / scale
  let candidateName: string | undefined
  if (candidatePosition && !candidateSiteError && !plannedStations.some((station) => distance(station.position, candidatePosition) < plannedStationHit)) {
    const candidate = hoverQuote?.newStations.find((station) => station.id === ghostId)
    candidateName = candidate ? stationLabel(game, candidate, t) : stationNameAt(game, candidatePosition, t, game.stations.concat(plannedStations))
  }
  const ghostStation = hongKong ? (candidateName || candidateSiteError ? candidatePosition : undefined) : hoverDraft?.proposed[ghostId]
  const turnoutQuote = (!pickingTurnout || hoverDraft?.relocatingTurnout) && draft?.branch ? drawnQuote : undefined
  const branchStatus = turnoutQuote?.error && turnoutQuote.error !== 'needsStops' ? 'invalid' :
    turnoutQuote?.radius != null && turnoutQuote.radius < ENGINEERING.restrictedRadius ? 'caution' : 'good'
  const branchColor = trackColors[branchStatus]
  const engineeringHit = hover && layer === 'engineering' && tool === 'select'
    ? hitsAt(hover.world, 12 / scale)[0] : undefined
  const inspectionMethod = engineeringHit?.section.method ?? engineeringHit?.section.pieces[0].method
  const roadVisible = scale >= .49 * graphics[quality].streetScale && !moving
  const markerSize = hongKong ? 6.7 / scale : Math.max(6.5, 7.2 / scale)
  const districts = hongKong ? [] : cartography(city).districtDrawings
  const localHour = minuteOfDay(game.minute) / 60
  const night = localHour < 5 || localHour >= 21 ? 0.16 : localHour < 7 || localHour >= 19 ? 0.07 : 0
  const chartColor = layerColors[layer]
  const scaleDistance = scale < .32 ? 200 : scale < 0.65 ? 100 : scale > 2 ? 25 : 50
  const stationLabels: Rect[] = []
  const candidateAnchor = hover && hover.screen.x < 80 ? 'start' : hover && hover.screen.x > size.width - 80 ? 'end' : 'middle'
  const draftLabelPoints = draft ? draft.stops.map((id) => draft.proposed[id]).filter(Boolean) : []
  if (candidateName && candidatePosition) draftLabelPoints.push(candidatePosition)
  const dragStation = dragging?.station
  const dragPosition = dragStation ? hoverDraft?.stationMoves?.[dragStation] : undefined
  const visibleStations = useMemo(() => {
    const padding = 46 / scale
    const bounds = { left: left - padding, right: left + size.width / scale + padding, top: top - padding, bottom: top + size.height / scale + padding }
    const nearby = stationIndex.inView(bounds)
    if (dragStation && dragPosition) {
      const entry = stationIndex.byId.get(dragStation)
      const index = nearby.findIndex(({ station }) => station.id === dragStation)
      if (index >= 0) nearby.splice(index, 1)
      if (entry && dragPosition.x >= bounds.left && dragPosition.x <= bounds.right && dragPosition.y >= bounds.top && dragPosition.y <= bounds.bottom) {
        nearby.push({ ...entry, point: dragPosition })
      }
    }
    return nearby.sort((a, b) => a.order - b.order)
  }, [stationIndex, left, top, scale, size, dragStation, dragPosition])
  useLayoutEffect(() => {
    if (!stats) return
    if (!hongKong) stats.canvas = undefined
    stats.railway = { visible: visibleStations.length + visibleTrack.size + visibleTrains.length,
      total: game.stations.length + drawableSections.length + game.trains.length }
  }, [stats, hongKong, visibleStations, visibleTrack, visibleTrains, game.stations.length, drawableSections, game.trains.length])
  const focusStation = focusedStation ? stations.get(focusedStation) : undefined
  const inspectedStation = !panning && !dragging && (tool === 'select' || tool === 'line') ?
    focusStation ?? hoveredStation ?? selectedStation : undefined
  const inspectedPoint = inspectedStation && (drawnDraft?.stationMoves?.[inspectedStation.id] ?? inspectedStation.position)
  const inspectedNode = inspectedStation && stationNetwork.get(inspectedStation.id)
  const inspectedLines = inspectedNode ? inspectedNode.services.map(({ lineId }) => lineById.get(lineId)!) : []
  const inspectedNames = inspectedStation && (drawnDraft?.stationNames?.[inspectedStation.id] ?? inspectedStation.names)
  const snapId = drawing && !dragging && hoveredStation && !draft?.stops.includes(hoveredStation.id) &&
    !oldDraftLine?.stops.includes(hoveredStation.id) ? hoveredStation.id : undefined
  const moveCurves = moveQuote?.tracks ? [...moveQuote.tracks.values()].flat() : []
  const displayedRails = new Set(drawnQuote?.rows.flatMap(({ section }) => section.rails?.map((rail) => rail.id) ?? []))
  const affectedCurves = drawnQuote?.relocation?.changed && drawnQuote.relocation.game?.infrastructure ?
    [...drawnQuote.relocation.changed].filter((id) => !displayedRails.has(id)).map((id) => drawnQuote.relocation!.game!.infrastructure![id]) : []
  const relocatedTrack = drawnQuote?.relocation?.game?.infrastructure && drawnQuote.relocation.changed ?
    [...drawnQuote.relocation.changed].flatMap((id) => {
      const section = drawnQuote.relocation!.game!.infrastructure![id]
      return section && !displayedRails.has(id) ? [{ id, section, owners: owners.get(id) ?? [] }] : []
    }) : []
  const curveSections = draft ? [...(drawnQuote?.rows.map(({ section }) => section) ?? []), ...affectedCurves] : moveCurves
  function nearestDraftPoint(point: Point) {
    let nearest: Point | undefined
    let closest = 22 / scale
    for (const other of draftLabelPoints) {
      if (other === point) continue
      const gap = distance(point, other)
      if (gap < closest) { nearest = other; closest = gap }
    }
    return nearest
  }

  function draftLabelY(point: Point, name: string, offset: number, anchor = 'middle', reserveOnly = false) {
    if (!hongKong) return point.y + offset
    const nearby = nearestDraftPoint(point)
    const below = markerSize + 17 / scale
    const above = -markerSize - 9 / scale
    const preferred = nearby && nearby.y < point.y ? below : offset
    const width = (mapLabelWidth(name) + 4) / scale
    const left = point.x - (anchor === 'start' ? 0 : anchor === 'end' ? width : width / 2)
    const right = left + width
    for (const dy of [preferred, preferred > 0 ? above : below, above - 20 / scale, below + 20 / scale,
      above - 40 / scale, below + 40 / scale, above - 60 / scale, below + 60 / scale]) {
      const y = point.y + dy
      const top = y - 16 / scale, bottom = y + 5 / scale
      if (stationLabels.some((box) => box.left < right && box.right > left && box.top < bottom && box.bottom > top)) continue
      stationLabels.push({ left, right, top, bottom })
      return y
    }
    return reserveOnly ? undefined : point.y + preferred
  }

  function waterEndMarkers(section: TrackSection) {
    if (!hongKong) return null
    const arm = 4.5 / scale
    return waterTrackEnds(section).map(({ side, point }) => {
      const cross = `M ${-arm} ${-arm} L ${arm} ${arm} M ${-arm} ${arm} L ${arm} ${-arm}`
      return <g key={sectionKey(section.from, section.to) + side} data-testid="water-alignment-end" fill="none"
        transform={`translate(${point.x} ${point.y})`}>
        <path d={cross} stroke="#fffdf6" strokeWidth="5.3" vectorEffect="non-scaling-stroke" />
        <path d={cross} stroke={trackColors.invalid} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </g>
    })
  }

  return <div className={'city-map tool-' + tool + (panning ? ' is-panning' : '')} ref={viewport}>
    {hongKong && <HongKongMap left={left} top={top} scale={scale} width={size.width} height={size.height}
      flat={flat} moving={moving} quality={quality} stats={stats}/>}
    <svg ref={svg} className="city-map-svg" data-testid="city-map" aria-label={t('map.name')} role="group" tabIndex={0}
      viewBox={[left, top, size.width / scale, size.height / scale].join(' ')}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={(event) => pointerUp(event, true)} onPointerLeave={clearHover}
      onContextMenu={(event) => event.preventDefault()}>
      {!hongKong && <BaseMap city={city} development={game.growth} detail={roadVisible} flat={flat}/>}
      {night > 0 && <rect x={left} y={top} width={size.width / scale} height={size.height / scale} fill="#344c6b"
        opacity={night * graphics[quality].night} pointerEvents="none" />}
      {hongKong ? <HongKongAnalysis layer={layer} clock={analysisClock} unmet={layer === 'unmet' ? game.hongKong?.poorlyServed : undefined}
        stations={game.stations} served={reach.served}
        zone={selected?.type === 'district' ? selected.id : undefined} station={selectedStation}
        preview={preview && !previewError ? previewPoint : undefined}/> :
        (layer === 'population' || layer === 'demand' || layer === 'coverage' || layer === 'accessibility') && <g pointerEvents="none">
        {city.districts.map((area, i) => {
          const density = populationOf(area, game) / (area.radius[0] * area.radius[1]) * 0.92
          const values = {
            population: density,
            demand: (game.districtDemand[area.id] ?? 0) / 130,
            coverage: reach.planned[area.id].fraction,
            accessibility: reach.active[area.id].fraction,
          }
          const value = values[layer]
          return value > 0 && <path key={area.id} d={districts[i].land}
            fill={chartColor} fillOpacity={0.09 + 0.53 * clamp(value, 0, 1)}
            stroke={chartColor} strokeWidth="1.3" strokeOpacity="0.35" />
        })}
      </g>}
      {!hongKong && (layer === 'coverage' || selectedStation) && <g pointerEvents="none">
        {(layer === 'coverage' ? game.stations : [selectedStation!]).map((station) => <circle key={station.id}
          cx={station.position.x} cy={station.position.y} r={stationRadius(station.level)}
          className="coverage-ring" vectorEffect="non-scaling-stroke" />)}
      </g>}
      {!hongKong && selected?.type === 'district' && <path pointerEvents="none" d={districts.find((area) => area.id === selected.id)?.land}
        fill="#2c8c76" fillOpacity="0.09" stroke="#2b7c6d" strokeDasharray="6 4" strokeWidth="2" />}
      {borderLayer && <BorderFlowLayer layer={borderLayer} report={borderReport} filter={borderFilter} stations={game.stations}
        access={reach.active} bounds={viewBounds} scale={scale} moving={moving}/>}
      <g className="rail-overlay" pointerEvents="none">
        {builtControls.map(({ point, section, control }) => <rect key={section.id + control.key + control.index}
          x={point.x - 3.5 / scale} y={point.y - 3.5 / scale} width={7 / scale} height={7 / scale}
          transform={`rotate(45 ${point.x} ${point.y})`} fill="#fff8f4" stroke="#93575a" vectorEffect="non-scaling-stroke"/>)}
        {links.filter(([, section]) => visibleTrack.has(section)).map(([id, section]) => <path key={id} d={sectionPath(section)}
          data-testid="physical-connection" stroke="#547671" fill="none" strokeWidth="4" strokeDasharray="8 4 2 4"
          strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
        {visibleAlignments.map(({ line, sections, independent, allIndependent, path }) => {
          const highlight = highlightedLines.has(line.id)
          const dim = drawing && draft ? connectionLine && highlight ? 1 : draft.id === line.id ? draft.branch ? .88 : draft.localSection ? .8 : .24 : .56 :
            selectedStation && highlightedLines.size && !highlight ? .57 : 1
          const activeWidth = highlight ? 7.5 : 5.6
          return <g key={line.id} opacity={dim * (line.suspended ? .58 : 1)} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d={path} stroke="#f9fcf5" strokeWidth={highlight ? 12 : 9.5} vectorEffect="non-scaling-stroke" />
            {layer !== 'engineering' ? <path data-testid="committed-track" data-line={line.id} data-highlighted={highlight} d={path}
              stroke={line.color} strokeWidth={activeWidth} vectorEffect="non-scaling-stroke" strokeDasharray={!line.track.length || line.suspended ? '6 4' : undefined} /> :
              independent.map((section) => {
                const index = allIndependent.indexOf(section)
                const following = allIndependent[index + 1] ?? (line.circular ? allIndependent[0] : undefined)
                const junction = following?.from === section.to && !tangentsAgree(pieceTangent(section.pieces.at(-1)!, true), pieceTangent(following.pieces[0]))
                const legacyCurve = section.legacy && minimumRadius(section.pieces) === 0
                return <g key={sectionKey(section.from, section.to)}>
                  {section.pieces.map((piece, position) => <path key={position} d={trackPath([piece])}
                    stroke={trackColors[radiusStatus(legacyCurve ? 0 : minimumRadius([piece]), hongKong)]}
                    strokeWidth={highlight ? 7.5 : 5.6} vectorEffect="non-scaling-stroke" />)}
                  {junction && <circle cx={section.pieces.at(-1)!.to.x} cy={section.pieces.at(-1)!.to.y}
                    r={11 / scale} stroke={trackColors.invalid} strokeWidth="3.3" vectorEffect="non-scaling-stroke"/>}
                </g>
              })}
            {layer !== 'engineering' && line.track.length > 0 && sections.filter(openEndOf).map((section) =>
              <path key={sectionKey(section.from, section.to)} d={sectionPath(section)} stroke="#fffff3" strokeOpacity=".87"
                strokeDasharray="3 5" strokeWidth="1.45" vectorEffect="non-scaling-stroke"/>)}
            {layer !== 'engineering' && independent.map((section) => {
              const marine = marinePath(section)
              return marine && <path key={sectionKey(section.from, section.to) + '-marine'} d={marine}
                data-testid="marine-track" stroke="#f0fbff" strokeOpacity=".9" strokeDasharray="2 4"
                strokeWidth="1.65" vectorEffect="non-scaling-stroke"/>
            })}
            {draft?.id !== line.id && sections.flatMap(waterEndMarkers)}
            {line.branches?.filter((branch) => visibleTrack.has(branch.track[0])).map((branch) => {
              const at = branch.track[0].pieces[0].from
              return <circle key={branch.id} data-testid="committed-turnout" data-line={line.id} data-branch={branch.id}
                cx={at.x} cy={at.y} r={3.3 / scale} fill="#fffdf5" stroke={line.color} strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>
            })}
          </g>
        })}
        {sharedDisplay.filter(({ section }) => visibleTrack.has(section)).map(({ id, section, lines, lane, bands }) => {
          const highlight = selected?.type === 'track' && selected.id === id || lines.some((line) => highlightedLines.has(line.id))
          return <g key={id} role="button" tabIndex={0} aria-label={t('service.sharedTrack')} data-testid="shared-track"
            data-track={id} onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              clickMap({ point: section.pieces[0].from, selection: { type: 'track', id } })
            }} fill="none" strokeLinecap="round" opacity={draft ? .64 : selectedStation && highlightedLines.size && !highlight ? .57 : 1}>
            <path d={sectionPath(section)} stroke={highlight ? '#daf0dc' : '#fbfcf4'} strokeWidth={lane * lines.length + (highlight ? 8 : 4)} vectorEffect="non-scaling-stroke" />
            {lines.map((line, index) => <path key={line.id} d={bands[index]}
              stroke={line.color} strokeWidth={lane - (highlightedLines.has(line.id) ? 0 : .65)} vectorEffect="non-scaling-stroke"
              data-service={line.id} data-highlighted={highlightedLines.has(line.id)}/>)}
            {marinePath(section) && <path d={marinePath(section)} data-testid="marine-track" stroke="#f0fbff"
              strokeDasharray="2 4" strokeWidth="1.35" vectorEffect="non-scaling-stroke"/>}
          </g>
        })}
        {railSections.filter(([, section]) => visibleTrack.has(section)).map(([id, section]) => {
          const activity = game.hongKong?.segments?.[id]
          if (!activity?.passengers) return null
          const load = activity.seats ? activity.passengers / activity.seats : 0
          return <path key={id} data-testid="section-passenger-flow" d={sectionPath(section)} fill="none" strokeLinecap="round"
            stroke={layer === 'flow' ? layerColors.flow : load > .72 ? '#b3413a' : load > .35 ? '#df9c44' : '#377e62'}
            strokeOpacity=".84" strokeWidth={4 + Math.min(11, Math.sqrt(activity.passengers / 120))} vectorEffect="non-scaling-stroke"/>
        })}
        {throughPreview && <g data-testid="through-map-preview" fill="none" strokeLinecap="round">
          <path d={throughPreview.sections.map(sectionPath).join('')} stroke="#fffef7" strokeWidth="10" opacity=".82" vectorEffect="non-scaling-stroke"/>
          <path d={throughPreview.sections.map(sectionPath).join('')} stroke={throughPreview.color} strokeWidth="5"
            strokeDasharray="7 4" vectorEffect="non-scaling-stroke"/>
        </g>}
        {relocatedTrack.map(({ id, section, owners }) => <g key={id} data-testid="relocated-track-preview">
          <path d={sectionPath(section)} fill="none" stroke="#fffef5" strokeWidth="8" strokeOpacity=".72" vectorEffect="non-scaling-stroke"/>
          {(owners.length ? owners.map((entry) => entry.color) : ['#547671']).map((color, index, colors) =>
            <path key={index} d={colors.length === 1 ? sectionPath(section) :
              offsetTrackPath(section.pieces, (index - (colors.length - 1) / 2) * 2.8 / scale)}
            fill="none" stroke={color} strokeWidth={colors.length === 1 ? 4.6 : 2.8} strokeDasharray="7 4" vectorEffect="non-scaling-stroke"/>)}
        </g>)}
        {draft && <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="5.5">
          {gapTracks.filter((section) => !draft.redrawing || draft.localSection !== sectionKey(section.from, section.to)).map((section) =>
            <path key={sectionKey(section.from, section.to)} data-testid="draft-gap-track" d={sectionPath(section)} stroke={trackColors.invalid}
              opacity=".72" strokeWidth="2.4" strokeDasharray="2 8" vectorEffect="non-scaling-stroke"/>)}
          {drawnQuote?.rows.filter(({ section, added }) => draft.kind !== 'edit' || added ||
            !draft.localSection || sectionKey(section.from, section.to) === draft.localSection).map(({ section, added, reused }) => <g key={sectionKey(section.from, section.to)}>
            {(draft.localSection === sectionKey(section.from, section.to) || drawnQuote.issues.some((issue) =>
              issue.from === section.from && issue.to === section.to)) && <path d={sectionPath(section)}
              stroke={drawnQuote.issues.some((issue) => issue.from === section.from && issue.to === section.to) ? trackColors.invalid : '#f8fff2'}
              opacity=".72" strokeWidth="10" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>}
            {draft.branch && branchStatus !== 'good' && <path d={sectionPath(section)} stroke={branchColor}
              strokeWidth="9.5" strokeOpacity=".55" vectorEffect="non-scaling-stroke"/>}
            <path
            data-testid={added ? 'planned-track' : undefined} d={sectionPath(section)}
            stroke={draft.color}
            strokeDasharray={reused ? '3 4' : added && !draft.branch ? '10 5' : undefined} opacity={draft.branch ? .74 : added || reused ? 1 : 0.65}
            data-reused={reused ? 'true' : undefined} vectorEffect="non-scaling-stroke" />
            {marinePath(section) && <path d={marinePath(section)} data-testid="marine-preview" stroke="#edfbff"
              strokeDasharray="2 4" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>}
          </g>)}
          {draft.connection && selectedLine && <circle cx={draft.connection.point.x} cy={draft.connection.point.y}
            r={10 / scale} stroke={selectedLine.color} strokeWidth="2.4" vectorEffect="non-scaling-stroke"/>}
          {turnoutQuote && <TurnoutPreview quote={turnoutQuote} scale={scale} color={branchColor}/>}
          {turnoutHit && !turnoutQuote && <circle cx={turnoutHit.point.x} cy={turnoutHit.point.y} r={6 / scale}
            fill="#fffef6" stroke={lineById.get(turnoutHit.lineId)?.circular ? trackColors.invalid : trackColors.good}
            strokeWidth="2.5" vectorEffect="non-scaling-stroke" data-testid="turnout-snap"/>}
          {closing && closurePoint && <circle cx={closurePoint.x} cy={closurePoint.y} r={13 / scale}
            stroke={oldDraftLine?.branches?.length || hoverQuote?.error ? trackColors.invalid : trackColors.good}
            strokeWidth="2.6" vectorEffect="non-scaling-stroke" data-testid="loop-snap"/>}
          {hongKong && !drawnQuote?.rows.length && draft.pending.length > 0 && <circle cx={draft.pending[0].x}
            cy={draft.pending[0].y} r={6 / scale} fill="#fffff5" stroke={draft.color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
          {(drawing || tool === 'demolish' || tool === 'modify' ? handles : []).map(({ point, key, index }) => {
            const activeControl = dragging?.control ?? draft.control
            const active = activeControl?.key === key && activeControl.index === index
            const shown = active ? hover?.world ?? point : point
            return <rect key={key + index} data-testid="track-control" x={shown.x - 4.5 / scale} y={shown.y - 4.5 / scale}
              width={9 / scale} height={9 / scale} transform={'rotate(45 ' + shown.x + ' ' + shown.y + ')'}
              fill={active ? draft.color : '#fffef5'} stroke={draft.color} strokeWidth="1.8" vectorEffect="non-scaling-stroke"/>
          })}
          {drawnQuote?.rows.flatMap(({ section }) => waterEndMarkers(section))}
          {draft.stops.map((id, index) => {
            const point = drawnDraft?.proposed[id]
            if (!point) return null
            const station = plannedStations.find((station) => station.id === id)
            const name = station ? stationLabel(game, station, t) : stationNameAt(game, point, t)
            const nearby = hongKong ? nearestDraftPoint(point) : undefined
            const radius = nearby ? clamp((distance(nearby, point) - 2 / scale) / 2, 2 / scale, markerSize) : markerSize
            return <g key={id} data-testid="proposed-station" data-id={id} transform={'translate(' + point.x + ' ' + point.y + ')'}>
              <circle r={radius} fill="#fffff8" stroke={draft.color} strokeWidth={radius === markerSize ? '2.3' : '1.6'} vectorEffect="non-scaling-stroke"/>
              {drawnQuote?.issues.some((issue) => issue.station === id) && <circle r={radius + 3 / scale} stroke={trackColors.invalid}
                strokeWidth="1.6" strokeDasharray="3 2" vectorEffect="non-scaling-stroke"/>}
              {radius * scale >= 4.8 && <text y={0.55 / scale} textAnchor="middle" dominantBaseline="central" fontSize={9.5 / scale}
                fill={draft.color} className="station-order">{index + 1}</text>}
              <text y={draftLabelY(point, name, -markerSize - 9 / scale)! - point.y} textAnchor="middle" className="station-name"
                fontSize={12 / scale} vectorEffect="non-scaling-stroke" data-testid="draft-station-name">{name}</text>
            </g>
          })}
          {ghostStation && <circle cx={ghostStation.x} cy={ghostStation.y}
            r={markerSize} className={candidateSiteError || hoverQuote?.error && hoverQuote.error !== 'needsStops' ? 'ghost-station invalid' : 'ghost-station'}
            style={draft.branch ? { stroke: draft.color } : undefined}
            vectorEffect="non-scaling-stroke" data-testid="draft-station-preview-marker"/>}
        </g>}
        {removal && <g data-testid="demolition-preview" fill="none" stroke={trackColors.invalid} pointerEvents="none">
          {removalSections.flatMap((section, index) => section ? <path key={index} d={sectionPath(section)}
            strokeWidth="9" opacity=".63" vectorEffect="non-scaling-stroke"/> : [])}
          {removalPoint && <circle cx={removalPoint.x} cy={removalPoint.y} r={13 / scale}
            strokeWidth="3" vectorEffect="non-scaling-stroke"/>}
        </g>}
        {hongKong && curveSections.flatMap((section, sectionIndex) => trackCurves(section.pieces).map((curve, index) => {
          const restricted = curve.radius < ENGINEERING.restrictedRadius
          const value = curveRadiusText(curve.radius, ENGINEERING.restrictedRadius, locale)
          const label = t(restricted ? 'service.restrictedCurve' : 'service.curveRadius', { value })
          const text = value + ' m'
          const labelY = draftLabelY(curve.point, text, (index % 2 ? 17 : -12) / scale, 'middle', true)
          return <g key={sectionIndex + ':' + index} data-testid="curve-radius" data-radius={curve.radius} data-restricted={restricted}>
            <title>{label}</title>
            {restricted && !draft?.branch && <path d={trackPath(curve.pieces)} fill="none" stroke={trackColors.restricted} strokeWidth="4.2"
              strokeLinecap="round" vectorEffect="non-scaling-stroke"/>}
            {labelY !== undefined && <text x={curve.point.x} y={labelY} textAnchor="middle"
              fontSize={11 / scale} className={'station-name curve-label' + (restricted ? ' restricted' : '')}>{text}</text>}
          </g>
        }))}
        {visibleTrains.map(({ train, line, station }) =>
          <AnimatedTrain key={train.id} train={train} line={line} station={station} scale={scale}
            emphasized={layer === 'trains'} interpolate={speed > 0 && speed <= 4}/>)}
      </g>
      {previewPoint && preview && <g pointerEvents="none" transform={'translate(' + previewPoint.x + ' ' + previewPoint.y + ')'}>
        {!hongKong && <circle r={preview.radius} className={'coverage-ring ' + (previewError ? 'invalid' : 'preview')} vectorEffect="non-scaling-stroke" />}
        <circle r={markerSize} className={previewError ? 'ghost-station invalid' : 'ghost-station'} vectorEffect="non-scaling-stroke" />
      </g>}
      {hover && candidatePosition && candidateName && <text x={candidatePosition.x}
        y={draftLabelY(candidatePosition, candidateName, (hover.screen.y < 36 ? 27 : -16) / scale, candidateAnchor)}
        textAnchor={candidateAnchor}
        pointerEvents="none" className="station-name" fontSize={12 / scale} vectorEffect="non-scaling-stroke"
        data-testid="draft-station-preview-name">{candidateName}</text>}
      <StationLayer visible={visibleStations} network={stationNetwork} lineById={lineById} game={game}
        draft={draft} interchanges={drawnQuote?.interchanges.length ? drawnQuote.interchanges : undefined}
        selectedId={selectedStation?.id} focusId={focusedStation}
        hoverId={!dragging ? hoveredStation?.id : undefined} snapId={snapId} highlightedIds={highlightedStops}
        view={stationView} night={night > 0} moving={moving} glow={graphics[quality].glow} layer={layer} chartColor={chartColor}
        reserves={stationLabels.length ? stationLabels.map((box) => ({
          left: (box.left - left) * scale, right: (box.right - left) * scale,
          top: (box.top - top) * scale, bottom: (box.bottom - top) * scale,
        })) : undefined} focus={setFocusedStation} activate={activateStation}/>
      {hongKong && pickGateway && <BorderMarks game={gatewayClock} bounds={viewBounds} scale={scale} night={night > 0}
        selected={selected?.type === 'gateway' ? selected.id : undefined} interact={tool === 'select'} pick={pickGateway}/>}
    </svg>

    <div className="map-layer-control">
      <Layers3 size={16} aria-hidden="true" />
      <select aria-label={t('map.layers')} value={layer} onChange={(event) => setLayer(event.target.value as Layer)}>
        {mapLayers.map((item) => <option key={item} value={item}>{t('layer.' + item)}</option>)}
      </select>
      <button type="button" className="view-switch" aria-label={t(flat ? 'map.showCity' : 'map.showPlan')}
        title={t(flat ? 'map.showCity' : 'map.showPlan')} aria-pressed={!flat} onClick={toggleView}>
        {flat ? <MapIcon size={16}/> : <Building2 size={16}/>}<span>{t(flat ? 'map.planView' : 'map.cityView')}</span>
      </button>
    </div>
    {borderLayer && !['borderGateways', 'borderCoverage'].includes(borderLayer) && <label className="map-border-filter">
      <span>{t('border.mapFilter')}</span>
      <select value={borderFilter} onChange={(event) => setBorderFilter?.(event.target.value as BorderFilter)}>
        {borderFilters.map((option) => <option key={option} value={option}>{t('border.filter.' + option)}</option>)}
      </select>
    </label>}
    {hongKong && <div className={'map-sources' + (draft ? ' above-draw' : '')}>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      <a href={import.meta.env.BASE_URL + 'data/hong-kong/attribution.html'} target="_blank" rel="noreferrer">{t('hk.attribution')}</a>
    </div>}
    {hongKong && tool === 'station' && !insertionPoint && <div className="station-method"><MethodSelector value={stationMethod} change={setStationMethod}/></div>}
    <div className="map-mapkey">
      {layer === 'engineering' ? <EngineeringLegend hongKong={hongKong}/> : borderLayer === 'borderGateways' || borderLayer === 'borderCoverage' ||
        layer === 'standard' || layer === 'trains' ? <div className="map-scale" aria-hidden="true">
        <span style={{ width: scaleDistance * scale }}>{t('map.meters', { value: unitsToMeters(scaleDistance) })}</span>
      </div> : <div className="layer-key" style={{ '--layer-color': chartColor } as React.CSSProperties}>
        <span>{t('map.low')}</span><i /><span>{t('map.high')}</span>
      </div>}
      {hongKong && ['population', 'employment', 'activity', 'demand', 'od', 'trains', 'coverage', 'flow'].includes(layer) &&
        <span className="layer-caption">{t('hk.legend.' + layer)}</span>}
      {borderLayer && <span className="layer-caption">{t('border.legend.' + borderLayer)}</span>}
      <span className="pan-tip"><Hand size={13} />{t('map.panTip')}</span>
    </div>
    <div className="map-navigation">
      <button type="button" className="compass-button" title={t('map.reset')} aria-label={t('map.reset')} onClick={reset}>
        <Compass size={21} />
      </button>
      <div className="zoom-stack">
        <button type="button" title={t('map.zoomIn')} aria-label={t('map.zoomIn')} onClick={() => zoomBy(1.25)}><Plus size={18}/></button>
        <button type="button" title={t('map.zoomOut')} aria-label={t('map.zoomOut')} onClick={() => zoomBy(0.8)}><Minus size={18}/></button>
      </div>
    </div>

    {hover && preview && !panning && !insertionPoint && <div className={'map-build-tip' + (previewError ? ' invalid' : '')}
      style={{ left: clamp(hover.screen.x + 20, 8, Math.max(8, size.width - 218)),
        top: clamp(hover.screen.y + 20, 8, Math.max(8, size.height - 126)) }}>
      {!previewSiteError && <strong>{trackInsertion.length ? t('engineering.insertStation') : stationNameAt(game, previewPoint!, t)}</strong>}
      {matchingStation && <span>{t('service.stationExists', { station: stationLabel(game, matchingStation, t) })}</span>}
      {previewError ? <span>{t('error.' + previewError)}</span> : <>
        <span>{t('station.servedEstimate', { population: number(preview.population, locale), jobs: number(preview.jobs, locale) })}</span>
        <b>{gameMoney(game, previewCost, locale)}</b>
      </>}
    </div>}
    {hover && placingStation && candidateSiteError && <div className="map-build-tip invalid"
      style={{ left: clamp(hover.screen.x + 20, 8, Math.max(8, size.width - 218)),
        top: clamp(hover.screen.y + 20, 8, Math.max(8, size.height - 126)) }}>
      <span>{t('error.' + candidateSiteError)}</span>
    </div>}
    {hover && draft && matchingStation && !candidateSiteError && <div className="map-build-tip service-tip"
      style={{ left: clamp(hover.screen.x + 15, 8, Math.max(8, size.width - 220)), top: clamp(hover.screen.y + 15, 8, size.height - 74) }}>
      <strong>{t('service.stationExists', { station: stationLabel(game, matchingStation, t) })}</strong>
    </div>}
    {inspectedStation && inspectedPoint && (inspectedPoint.x - left) * scale >= 0 && (inspectedPoint.x - left) * scale <= size.width &&
      (inspectedPoint.y - top) * scale >= 0 && (inspectedPoint.y - top) * scale <= size.height &&
      <div className="map-build-tip service-tip" role="tooltip" data-testid="station-services"
      style={{ left: clamp((inspectedPoint.x - left) * scale + 19, 8, Math.max(8, size.width - 240)),
        top: clamp((inspectedPoint.y - top) * scale + 18, 8, Math.max(8, size.height - 148)) }}>
      <strong>{stationLabel(game, { ...inspectedStation, names: inspectedNames }, t)}</strong>
      {inspectedNames && <span>{locale === 'zh-HK' ? inspectedNames.en : inspectedNames.zh}</span>}
      {inspectedLines.length ? inspectedLines.map((line) => <span className="station-service" key={line.id}>
        <i style={{ background: line.color }}>{lineCode(line)}</i><span>{lineLabel(line, t, false, game)}</span>
      </span>) : <span>{t('service.unserved')}</span>}
      {tool === 'line' && !draft?.stops.includes(inspectedStation.id) && !oldDraftLine?.stops.includes(inspectedStation.id) &&
        <span data-testid="station-snap-tip">{t(inspectedLines.some((line) => line.id !== draft?.id) ?
          'stationNode.snapTransfer' : 'stationNode.snapConnect')}</span>}
      {tool === 'select' && <span>{t('station.waitingShort', { count: waitingAt(game, inspectedStation.id) })}</span>}
    </div>}
    {hover && engineeringHit && !panning && <div className="map-build-tip engineering-inspection" style={{
      left: clamp(hover.screen.x + 16, 8, Math.max(8, size.width - 224)),
      top: clamp(hover.screen.y + 16, 8, size.height - 125),
    }}>
      <strong>{lineLabel(lineById.get(engineeringHit.lineId)!, t, false, game)}</strong>
      <span>{t('engineering.radius')} {minimumRadius(engineeringHit.section.pieces) === null ? t('engineering.straight') :
        t('map.meters', { value: number(minimumRadius(engineeringHit.section.pieces)!, locale) })}</span>
      <span>{t('engineering.length')} {t('common.metros', { value: number(unitsToMeters(trackLength(engineeringHit.section.pieces)) / 1000, locale) })}</span>
      <span>{t('engineering.design')} {t('train.kmh', { value: ENGINEERING.designSpeedKmh })}</span>
      {inspectionMethod && <span>{t('hk.method.' + inspectionMethod)}</span>}
      <span>{engineeringHit.section.legacy && minimumRadius(engineeringHit.section.pieces) === 0 ? t('engineering.legacy') :
        t('engineering.limit') + ' ' + t('train.kmh', { value: number(Math.min(curveSpeedKmh(minimumRadius(engineeringHit.section.pieces)),
          inspectionMethod ? HKD.methods[inspectionMethod].speedKmh : Infinity), locale) })}</span>
    </div>}
    {tool === 'line' && draft && draftQuote && <DrawControls game={game} draft={draft} quote={draftQuote} preview={hoverQuote} closing={closing}
      choose={chooseDraftLine} changeBuildType={changeBuildType} commit={commitLine} cancel={cancelDraft} smooth={smooth} toggleControl={toggleControl}
      setPlacement={setDraftPlacement} changeMethod={draftMethod} schedule={scheduleDraft} edit={editPlan} discard={discardDraft}
      repair={applySection} resume={resumeDraft}/>}
    {selected?.type === 'train' && trains.filter(({ train }) => train.id === selected.id).map(({ train, point }) =>
      <div key={train.id} className="map-train-label" style={{ left: (point.x - left) * scale, top: (point.y - top) * scale }}>{trainCode(train)}</div>)}
  </div>
}
