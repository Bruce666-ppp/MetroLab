import { headAnchor, openEndOf, sectionKey } from '../engine/alignment.ts'
import { distance, interpolate } from '../engine/geometry.ts'
import { LINE_COLORS, pairKey, pairsOf } from '../engine/network.ts'
import { branchLocation, branchStart, openEndPoints, quoteBranch, quoteLine } from '../engine/planning.ts'
import type { LineQuote } from '../engine/planning.ts'
import { nearestOnTrack, pieceTangent, trackLength, trackStraight } from '../engine/track.ts'
import type { GameState, Line, LineBranch, LineDesign, Point, TrackMethod, TurnoutLocation } from '../engine/types.ts'

export type Tool = 'select' | 'station' | 'line' | 'move' | 'modify' | 'demolish' | 'connect'
export type Selection = { type: 'station' | 'line' | 'train' | 'district' | 'track' | 'gateway'; id: string } | undefined
export interface ControlSelection { key: string; index: number }
export interface ConstructionConnection {
  point: Point
  stationId?: string
  candidates: { lineId: string; location?: TurnoutLocation }[]
  chosen: string
}

export interface LineDraft extends LineDesign {
  kind: 'draw' | 'edit'
  phase?: 'drawing' | 'review' | 'modifying'
  gaps?: string[]
  localSection?: string
  localStation?: string
  redrawing?: boolean
  id?: string
  branch?: true
  branchId?: string
  turnout?: TurnoutLocation
  relocatingTurnout?: boolean
  connection?: ConstructionConnection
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
  connection?: ConstructionConnection
  editTarget?: EditTarget
}

type SectionTarget = { type: 'section'; id: string; index: number | 'head' | 'tail'; branchId?: string; from: string; to: string }
export type EditTarget = { type: 'station'; id: string } | { type: 'draftSection'; key: string } | SectionTarget |
  { type: 'control'; control: ControlSelection } | { type: 'builtControl'; section: SectionTarget; control: ControlSelection; point: Point } |
  { type: 'connection'; id: string }

export const canDraw = (draft?: LineDraft) => Boolean(draft && draft.phase !== 'review')
export const isReview = (draft: LineDraft) => draft.phase === 'review'

export function activeGaps(game: GameState, draft: LineDraft) {
  if (!draft.gaps?.length) return []
  const stops = draftDesign(game, draft).stops
  const chain = draft.branch ? [branchStart, ...stops] : stops
  return pairsOf(chain, draft.circular).filter(([from, to]) => draft.gaps!.includes(pairKey(from, to)))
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
  const quote = draft.branch ? quoteBranch(game, line, draft, draft.turnout, draft.branchId, guide) :
    quoteLine(game, draftDesign(game, draft), line)
  const gaps = activeGaps(game, draft)
  const visible = gaps.filter(([from, to]) => !draft.redrawing || draft.localSection !== sectionKey(from, to))
  if (!visible.length) return quote
  const missing = new Set(visible.map(([from, to]) => pairKey(from, to)))
  const rows = quote.rows.filter(({ section }) => !missing.has(pairKey(section.from, section.to)))
  return { ...quote, rows, length: rows.reduce((sum, row) => sum + trackLength(row.section.pieces), 0),
    restrictions: quote.restrictions.filter(({ from, to }) => !missing.has(pairKey(from, to))) }
}

export function resumeDraft(draft: LineDraft, reverse = false): LineDraft {
  if (reverse && !draft.branch && !draft.id && !draft.circular && !draft.pending.length &&
      !draft.alignmentEnds?.head?.length && !draft.alignmentEnds?.tail?.length) {
    return { ...draft, stops: draft.stops.slice().reverse(), phase: 'drawing', localSection: undefined, localStation: undefined, redrawing: false }
  }
  return { ...draft, phase: 'drawing', localSection: undefined, localStation: undefined, redrawing: false }
}

export function editDraftSection(game: GameState, draft: LineDraft, key: string, redraw = false): LineDraft {
  const full = quoteDraft(game, { ...draft, gaps: [] })
  const tangents = { ...draft.tangents }
  for (const { section } of full.rows) {
    if (!section.pieces.length) continue
    tangents[sectionKey(section.from, section.to)] ??= {
      start: pieceTangent(section.pieces[0]), end: pieceTangent(section.pieces.at(-1)!, true),
    }
  }
  const next: LineDraft = { ...draft, phase: 'modifying', localSection: key, localStation: undefined, redrawing: redraw,
    placingStation: false, placingControl: false, insertion: undefined, replacement: undefined, control: undefined, tangents }
  return redraw ? setDraftSectionControls(next, []) : next
}

export function setDraftSectionControls(draft: LineDraft, points: Point[]) {
  const key = draft.localSection!
  const reuse = { ...draft.reuse }
  delete reuse[key]
  delete reuse[key.split('|').reverse().join('|')]
  return { ...draft, reuse, controls: { ...draft.controls, [key]: points } }
}

export function finishDraftSection(draft: LineDraft): LineDraft {
  const [from, to] = draft.localSection?.split('|') ?? []
  return { ...draft, phase: 'review', localSection: undefined, localStation: undefined, control: undefined, redrawing: false,
    gaps: from && to ? draft.gaps?.filter((key) => key !== pairKey(from, to)) : draft.gaps }
}

export function restoreDraft(game: GameState, stored: unknown): LineDraft | undefined {
  if (!stored || typeof stored !== 'object') return
  const plan = stored as LineDraft
  const name = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z\d@-]+$/.test(id)
  const point = (value: Point) => Number.isFinite(value?.x) && Number.isFinite(value?.y)
  const table = <T,>(record: Record<string, T> | undefined, test: (value: T) => boolean) =>
    record === undefined || record !== null && typeof record === 'object' && !Array.isArray(record) && Object.values(record).every(test)
  const points = (value: Point[]) => Array.isArray(value) && value.every(point)
  if (!['draw', 'edit'].includes(plan.kind) || typeof plan.name !== 'string' || !/^#[a-f\d]{6}$/i.test(plan.color) ||
      typeof plan.circular !== 'boolean' || !Array.isArray(plan.stops) || !plan.stops.every(name) || !points(plan.pending) ||
      !plan.controls || !table(plan.controls, points) || !plan.proposed || !table(plan.proposed, point) ||
      !table(plan.stationMoves, point) || !table(plan.stationNames, (value) => Boolean(value && typeof value.en === 'string' && typeof value.zh === 'string')) ||
      !table(plan.reuse, (value) => Array.isArray(value) && value.every((ref) => name(ref?.id) && [1, -1].includes(ref.direction))) ||
      !table(plan.tangents, (value) => Boolean(value && point(value.start) && point(value.end))) || !table(plan.alignmentEnds, points) ||
      plan.gaps !== undefined && (!Array.isArray(plan.gaps) || !plan.gaps.every((key) => typeof key === 'string' && key.split('|').length === 2)) ||
      plan.id && !game.lines.some((line) => line.id === plan.id) ||
      plan.stops.some((id) => !Object.hasOwn(plan.proposed, id) && !game.stations.some((station) => station.id === id))) return
  return { ...plan, phase: 'review', connection: undefined, control: undefined, placingControl: false, relocatingTurnout: false }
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
    if (draft.localSection && draft.localSection !== sectionKey(section.from, section.to)) continue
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
