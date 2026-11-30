import { headAnchor, openEndOf, sectionKey } from '../engine/alignment.ts'
import { distance, interpolate } from '../engine/geometry.ts'
import { LINE_COLORS } from '../engine/network.ts'
import { branchLocation, branchStart, openEndPoints, quoteBranch, quoteLine } from '../engine/planning.ts'
import type { LineQuote } from '../engine/planning.ts'
import { nearestOnTrack, trackStraight } from '../engine/track.ts'
import type { GameState, Line, LineBranch, LineDesign, Point, TrackMethod, TurnoutLocation } from '../engine/types.ts'

export type Tool = 'select' | 'station' | 'line' | 'move'
export type Selection = { type: 'station' | 'line' | 'train' | 'district' | 'track'; id: string } | undefined
export interface ControlSelection { key: string; index: number }

export interface LineDraft extends LineDesign {
  kind: 'draw' | 'edit'
  id?: string
  branch?: true
  branchId?: string
  turnout?: TurnoutLocation
  relocatingTurnout?: boolean
  anchor?: string
  insertion?: number
  replacement?: number
  pending: Point[]
  placingControl?: boolean
  placingStation?: boolean
  controls: Record<string, Point[]>
  proposed: Record<string, Point>
  control?: ControlSelection
  method?: TrackMethod
}

export type MapTarget = {
  point: Point
  selection?: Selection
  shift?: boolean
  control?: ControlSelection
  trackPoint?: Point
  trackLines?: string[]
  surveyTolerance?: number
  draggedStation?: string
  draggedControl?: ControlSelection
  skipStationOffer?: boolean
  turnout?: { lineId: string; location: TurnoutLocation }
}

export function availableLineColor(game: GameState) {
  return LINE_COLORS.find((color) => !game.lines.some((line) => line.color === color)) ?? LINE_COLORS[game.lines.length % LINE_COLORS.length]
}

export function extensionChoices(game: GameState, station: string | undefined) {
  return station ? game.lines.filter((line) => !line.circular &&
    (line.stops[0] === station && !line.openEnds?.head || line.stops.at(-1) === station && !line.openEnds?.tail)) : []
}

export function draftDesign(game: GameState, draft: LineDraft): LineDesign {
  if (draft.branch) return draft
  const existing = game.lines.find((line) => line.id === draft.id)
  if (!existing || draft.kind === 'edit') {
    if (!game.hongKong || !draft.pending.length) return draft
    const side = draft.stops.length ? 'tail' : 'head'
    const old = draft.alignmentEnds?.[side] ?? []
    return { ...draft, alignmentEnds: { ...draft.alignmentEnds, [side]: [...old, ...draft.pending] } }
  }
  const extra = draft.stops.slice(1)
  const prepend = existing.stops[0] === draft.anchor
  const stops = prepend ? [...extra.reverse(), ...existing.stops] : [...existing.stops, ...extra]
  const alignmentEnds = game.hongKong ? { ...openEndPoints(existing), ...(draft.pending.length ? {
    [prepend ? 'head' : 'tail']: prepend ? draft.pending.slice().reverse() : draft.pending,
  } : {}), ...draft.alignmentEnds } : undefined
  return { ...draft, stops, alignmentEnds }
}

export function quoteDraft(game: GameState, draft: LineDraft, line = game.lines.find((entry) => entry.id === draft.id),
  guide?: { id: string; point: Point }): LineQuote {
  return draft.branch ? quoteBranch(game, line, draft, draft.turnout, draft.branchId, guide) :
    quoteLine(game, draftDesign(game, draft), line)
}

export function loopTarget(game: GameState, draft: LineDraft) {
  if (draft.branch || draft.circular || draft.insertion !== undefined || draft.replacement !== undefined) return
  const old = game.lines.find((line) => line.id === draft.id)
  if (old?.circular || draftDesign(game, draft).stops.length < 3) return
  if (old && draft.kind === 'draw') return draft.anchor === old.stops[0] ? old.stops.at(-1) : old.stops[0]
  return draft.stops[0]
}

export function closeDraft(draft: LineDraft, target: string) {
  const key = sectionKey(draft.stops.at(-1)!, target)
  return { ...draft, circular: true, pending: [], controls: draft.pending.length ?
    { ...draft.controls, [key]: draft.pending } : draft.controls }
}

export function appendDraftStop(draft: LineDraft, id: string, position?: Point): LineDraft {
  if (draft.stops.includes(id)) return draft
  const stops = [...draft.stops]
  const at = draft.insertion === undefined ? stops.length : draft.insertion + 1
  const previous = stops[at - 1] ?? (draft.branch ? branchStart : undefined)
  const controls = { ...draft.controls }
  if (previous && draft.pending.length) controls[sectionKey(previous, id)] = draft.pending
  stops.splice(at, 0, id)
  return { ...draft, stops, controls, pending: [], insertion: undefined,
    proposed: position ? { ...draft.proposed, [id]: position } : draft.proposed }
}

export function replaceDraftStop(draft: LineDraft, id: string, position?: Point): LineDraft {
  const old = draft.stops[draft.replacement!]
  const controls = Object.fromEntries(Object.entries(draft.controls).map(([key, points]) =>
    [key.split('|').map((stop) => stop === old ? id : stop).join('|'), points]))
  return { ...draft, controls, stops: draft.stops.map((stop) => stop === old ? id : stop), replacement: undefined,
    proposed: position ? { ...draft.proposed, [id]: position } : draft.proposed }
}

export function placesHongKongStation(draft?: LineDraft, shift = false) {
  return Boolean(draft && (draft.placingStation || draft.insertion !== undefined || draft.replacement !== undefined || shift))
}

export function appendHongKongStop(game: GameState, draft: LineDraft, id: string, position?: Point, tolerance = 0) {
  const onMap = position ?? game.stations.find((station) => station.id === id)?.position
  if (!onMap) return draft
  const last = draft.insertion === undefined ? draft.stops.at(-1) : draft.stops[draft.insertion]
  const start = last ? draftPosition(game, draft, last) : undefined
  const points = start ? [start, ...draft.pending] : draft.pending
  let point = onMap
  let before = draft.pending.slice()
  let after: Point[] = []
  if (points.length && draft.pending.length) {
    const exact = points.findIndex((entry) => distance(onMap, entry) <= tolerance)
    if (exact >= Number(Boolean(start))) {
      point = position ? points[exact] : onMap
      before = points.slice(start ? 1 : 0, exact)
      after = points.slice(exact + 1)
    } else if (position && points.length > 1 && tolerance) {
      const pieces = points.slice(1).map((entry, index) => trackStraight(points[index], entry))
      const hit = nearestOnTrack(pieces, onMap)
      if (hit && hit.distance <= tolerance) {
        const i = pieces.findIndex((piece) => nearestOnTrack([piece], hit.point)!.distance < .0001)
        if (i >= 0) {
          point = hit.point
          before = points.slice(start ? 1 : 0, i + 1)
          after = points.slice(i + 1)
        }
      }
    }
  }
  const placed = appendDraftStop({ ...draft, pending: before }, id, position ? point : undefined)
  const method = draft.method ?? 'underground'
  const previous = placed.stops[placed.stops.indexOf(id) - 1] ?? (draft.branch ? branchStart : undefined)
  return { ...placed, pending: after,
    alignmentEnds: !previous && before.length ? { ...draft.alignmentEnds, head: before } : draft.alignmentEnds,
    methods: previous ? { ...draft.methods, [sectionKey(previous, id)]: method } : draft.methods,
    stationMethods: position ? { ...draft.stationMethods, [id]: method } : draft.stationMethods }
}

export const draftPosition = (game: GameState, draft: LineDraft, id: string) =>
  draft.proposed[id] ?? draft.stationMoves?.[id] ?? game.stations.find((station) => station.id === id)?.position

export function moveDraftStation(draft: LineDraft, id: string, point: Point): LineDraft {
  return draft.proposed[id] ? { ...draft, proposed: { ...draft.proposed, [id]: point } } :
    { ...draft, stationMoves: { ...draft.stationMoves, [id]: point } }
}

export function editControl(draft: LineDraft, selection: ControlSelection, point?: Point) {
  if (selection.key === 'pending') {
    const pending = draft.pending.slice()
    pending.splice(selection.index, 1, ...(point ? [point] : []))
    return { ...draft, pending, control: undefined }
  }
  if (draft.alignmentEnds && (selection.key.startsWith('@head|') || selection.key.endsWith('|@tail'))) {
    const side = selection.key.startsWith(headAnchor + '|') ? 'head' : 'tail'
    const controls = [...(draft.alignmentEnds[side] ?? [])]
    controls.splice(selection.index + (side === 'head' ? 1 : 0), 1, ...(point ? [point] : []))
    return { ...draft, alignmentEnds: { ...draft.alignmentEnds, [side]: controls }, control: undefined }
  }
  const controls = [...(draft.controls[selection.key] ?? [])]
  controls.splice(selection.index, 1, ...(point ? [point] : []))
  const reuse = { ...draft.reuse }
  delete reuse[selection.key]
  delete reuse[selection.key.split('|').reverse().join('|')]
  return { ...draft, reuse, controls: { ...draft.controls, [selection.key]: controls }, control: undefined }
}

export function addGeometryControl(game: GameState, draft: LineDraft, point: Point) {
  const existing = game.lines.find((line) => line.id === draft.id)
  const quote = quoteDraft(game, draft, existing)
  let closest: { gap: number; controls: Point[]; key: string } | undefined
  for (const { section } of quote.rows) {
    if (openEndOf(section)) continue
    const hit = nearestOnTrack(section.pieces, point)
    if (!hit || (closest && closest.gap <= hit.distance)) continue
    const controls = section.controls.slice()
    const next = controls.findIndex((entry) => (nearestOnTrack(section.pieces, entry)?.offset ?? 0) > hit.offset)
    controls.splice(next < 0 ? controls.length : next, 0, point)
    closest = { gap: hit.distance, controls, key: sectionKey(section.from, section.to) }
  }
  if (!closest) return draft
  const reuse = { ...draft.reuse }
  delete reuse[closest.key]
  delete reuse[closest.key.split('|').reverse().join('|')]
  return { ...draft, reuse, controls: { ...draft.controls, [closest.key]: closest.controls } }
}

export function smoothDraft(game: GameState, draft: LineDraft) {
  const existing = game.lines.find((line) => line.id === draft.id)
  const quote = quoteDraft(game, draft, existing)
  const candidates = quote.rows.filter((row) => row.added && row.section.controls.length && !openEndOf(row.section))
  if (!candidates.length) return undefined
  for (const amount of [0.35, 0.6, 0.85]) {
    const controls = { ...draft.controls }
    for (const { section } of candidates) {
      const from = section.from === branchStart ? quote.turnout!.point : draftPosition(game, draft, section.from)!
      const to = draftPosition(game, draft, section.to)!
      controls[sectionKey(section.from, section.to)] = section.controls.map((point, index) =>
        interpolate(point, interpolate(from, to, (index + 1) / (section.controls.length + 1)), amount))
    }
    const next = { ...draft, controls }
    const result = quoteDraft(game, next, existing)
    if (result.error !== 'curve' && result.error !== 'turnoutGeometry' && result.error !== 'controlPoint') return next
  }
  return undefined
}

export function makeDraft(game: GameState, existing?: Line): LineDraft {
  return {
    kind: existing ? 'edit' : 'draw', id: existing?.id, name: existing?.name ?? '',
    color: existing?.color ?? availableLineColor(game), circular: existing?.circular ?? false,
    stops: existing?.stops.slice() ?? [], proposed: {}, pending: [],
    controls: Object.fromEntries(existing?.track.map((section) => [sectionKey(section.from, section.to), section.controls]) ?? []),
    autoInterchanges: true, automaticName: existing ? existing.automaticName : true,
    ...(game.hongKong ? { method: 'underground' as const, placingStation: !existing,
      alignmentEnds: existing ? openEndPoints(existing) : undefined } : {}),
  }
}

export function makeBranchDraft(game: GameState, line?: Line, branch?: LineBranch): LineDraft {
  const draft = makeDraft(game)
  return { ...draft, kind: branch ? 'edit' : 'draw', branch: true, branchId: branch?.id, id: line?.id,
    color: line?.color ?? draft.color, name: line?.name ?? '', placingStation: !branch,
    turnout: line && branch ? branchLocation(game, line, branch.junction) : undefined,
    stops: branch?.stops.slice() ?? [], controls: Object.fromEntries(branch?.track.map((section, i) =>
      [sectionKey(i ? section.from : branchStart, section.to), section.controls]) ?? []) }
}
