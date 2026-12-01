import { alignThrough, headAnchor, tailAnchor } from './alignment.ts'
import { getCity } from './city.ts'
import { measurePieces } from './economy.ts'
import { engineerAlignment } from './engineeringSurvey.ts'
import { distance } from './geometry.ts'
import { priceScale } from './hkHistory.ts'
import { simpleLoop } from './loops.ts'
import { railNodes, reconnectBranch, resolveRails } from './rails.ts'
import { joinSections, lineStationIds } from './services.ts'
import { allTrack, ENGINEERING, minimumRadius, pieceTangent, reverseSection, tangentsAgree, trackLength } from './track.ts'
import type { Direction, GameState, Line, LineBranch, TrackSection } from './types.ts'

export interface ConnectionSelection { first: string; second: string; from: string; to: string }
export type ConnectionError = 'missingConnection' | 'throughGeometry' | 'throughTopology' | 'holdWorks'
type PhysicalQuote = { cost: number; section: TrackSection; radius: number | null; error?: never } |
  { error: ConnectionError; section?: never }
type ThroughQuote = { cost: number; connector?: TrackSection; line: Line; branchId?: string; trunk: string; error?: never } |
  { error: ConnectionError; line?: never }

function runs<T>(entries: T[], cut: (entry: T) => boolean) {
  const parts: T[][] = []
  let part: T[] = []
  for (const entry of entries) {
    if (cut(entry)) {
      if (part.length) parts.push(part)
      part = []
    } else part.push(entry)
  }
  if (part.length) parts.push(part)
  return parts
}

/** Keep surviving stops and their existing physical references in travel order. */
export function splitService(game: GameState, line: Line, cuts: Set<TrackSection>) {
  const trunk = line.track
  const firstCut = trunk.findIndex((section) => cuts.has(section))
  const circular = line.circular && firstCut < 0
  const ordered = line.circular && firstCut >= 0 ? [...trunk.slice(firstCut + 1), ...trunk.slice(0, firstCut)] : trunk
  const parts: Line[] = runs(ordered, (section) => cuts.has(section)).map((track) => ({
    ...line, circular, track, stops: [track[0].from, ...track.slice(0, circular ? -1 : undefined).map((section) => section.to)],
    openEnds: undefined, branches: [],
  }))
  for (const [side, end] of Object.entries(line.openEnds ?? {})) {
    if (!end || cuts.has(end)) continue
    const id = side === 'head' ? end.to : end.from
    const component = parts.find((part) => part.stops.includes(id))
    if (component) component.openEnds = { ...component.openEnds, [side]: end }
    else parts.push({ ...line, circular: false, stops: id === tailAnchor ? [] : [id], track: [],
      openEnds: { [side]: end }, branches: [] })
  }
  for (const branch of line.branches ?? []) {
    for (const track of runs(branch.track, (section) => cuts.has(section))) {
      const fromTurnout = track[0] === branch.track[0]
      const reduced = { ...branch, track, stops: track.map((section) => section.to),
        builtCost: track.reduce((sum, section) => sum + (section.builtCost ?? 0), 0) }
      const hosts = fromTurnout ? parts.filter((part) => reconnectBranch(game.infrastructure ?? {}, part, reduced)) : []
      if (hosts.length === 1) hosts[0].branches!.push(reduced)
      else if (fromTurnout) {
        // If its turnout lost the service approach, retain the branch rail as
        // an independent line with a non-station open end.
        parts.push({ ...line, circular: false, stops: reduced.stops, track: track.slice(1), branches: [],
          openEnds: { head: { ...track[0], from: headAnchor } }, works: branch.works ?? line.works })
      } else {
        parts.push({ ...line, circular: false, stops: [track[0].from, ...reduced.stops], track, branches: [],
          openEnds: undefined, works: branch.works ?? line.works })
      }
    }
  }
  const origin = parts.findIndex((part) => lineStationIds(part).includes(line.stops[0]))
  if (origin > 0) parts.unshift(parts.splice(origin, 1)[0])
  return parts
}

export function connectionNodes(game: GameState, line: Line) {
  const locations = new Set(line.stops)
  const path = line.track.flatMap((section) => section.rails ?? [])
  for (const node of railNodes(game.infrastructure ?? {}, path)) {
    if (node !== headAnchor && node !== tailAnchor) locations.add(node)
  }
  return [...locations]
}

function endpoints(line: Line, node: string, arriving: boolean) {
  if (line.circular || !line.track.length) return
  const reverse = node === line.stops[arriving ? 0 : line.stops.length - 1]
  if (!reverse && node !== line.stops[arriving ? line.stops.length - 1 : 0]) return
  const side = reverse === arriving ? 'head' : 'tail'
  if (line.openEnds?.[side]) return
  const swapped = { head: line.openEnds?.tail && { ...reverseSection(line.openEnds.tail), from: headAnchor },
    tail: line.openEnds?.head && { ...reverseSection(line.openEnds.head), to: tailAnchor } }
  return reverse ? {
    track: line.track.slice().reverse().map(reverseSection), stops: line.stops.slice().reverse(),
    openEnds: swapped,
    branches: line.branches?.map((branch) => ({ ...branch, direction: -branch.direction as Direction })) ?? [],
  } : { track: line.track, stops: line.stops, openEnds: line.openEnds ?? {}, branches: line.branches ?? [] }
}

function incomingAt(game: GameState, line: Line, node: string) {
  const incoming: { section: TrackSection; direction: Direction }[] = []
  for (const section of line.track) {
    if (section.to === node) incoming.push({ section, direction: 1 })
    if (section.from === node) incoming.push({ section: reverseSection(section), direction: -1 })
    const refs = section.rails ?? []
    const index = railNodes(game.infrastructure ?? {}, refs).indexOf(node)
    if (!game.infrastructure || index <= 0 || index >= refs.length) continue
    const left = resolveRails(game.infrastructure, refs.slice(0, index), section.from, node)
    const right = resolveRails(game.infrastructure, refs.slice(index), node, section.to)
    if (left) incoming.push({ section: left, direction: 1 })
    if (right) incoming.push({ section: reverseSection(right), direction: -1 })
  }
  return incoming
}

function continuous(before: TrackSection, after: TrackSection) {
  const last = before.pieces.at(-1)!
  const first = after.pieces[0]
  return before.to === after.from && distance(last.to, first.from) <= .012 &&
    tangentsAgree(pieceTangent(last, true), pieceTangent(first))
}

function connectionPath(game: GameState, approach: TrackSection, departure: TrackSection, exclude: Set<string>) {
  if (continuous(approach, departure)) return { path: [] as TrackSection[] }
  if (approach.to === departure.from) return { error: 'throughGeometry' as const }
  const outgoing = new Map<string, TrackSection[]>()
  for (const [id, physical] of Object.entries(game.infrastructure ?? {})) {
    if (exclude.has(id) || physical.legacy) continue
    const section = { ...physical, rails: [{ id, direction: 1 as const }] }
    for (const directed of [section, reverseSection(section)]) {
      const list = outgoing.get(directed.from) ?? []
      list.push(directed)
      outgoing.set(directed.from, list)
    }
  }
  const visited = new Set<string>()
  const queue = [{ track: approach, path: [] as TrackSection[], nodes: new Set([approach.to]) }]
  for (let i = 0; i < queue.length; i++) {
    const { track, path, nodes } = queue[i]
    if (continuous(track, departure)) return { path }
    for (const next of outgoing.get(track.to) ?? []) {
      const key = next.rails![0].id + ':' + next.rails![0].direction
      if (nodes.has(next.to) || visited.has(key) || !continuous(track, next)) continue
      visited.add(key)
      queue.push({ track: next, path: [...path, next], nodes: new Set([...nodes, next.to]) })
    }
  }
  return { error: 'missingConnection' as const }
}

function pair(game: GameState, selection: ConnectionSelection) {
  const first = game.lines.find((line) => line.id === selection.first)
  const second = game.lines.find((line) => line.id === selection.second)
  if (!first || !second || first === second || !game.hongKong || first.circular || second.circular ||
      !connectionNodes(game, first).includes(selection.from) || !connectionNodes(game, second).includes(selection.to)) return
  return { first, second }
}

function combine(path: TrackSection[]) {
  return path.reduce<TrackSection | undefined>((before, section) => before ? joinSections(before, section) : section, undefined)
}

function shapes(first: Line, second: Line, game: GameState, selection: ConnectionSelection) {
  const main = endpoints(first, selection.from, true)
  const other = endpoints(second, selection.to, false)
  if (!other) return
  const incoming = main ? [{ section: main.track.at(-1)!, direction: 1 as const }] : incomingAt(game, first, selection.from)
  if (!incoming.length || !main && (second.branches?.length || other.openEnds.tail)) return
  return { main, other, incoming }
}

const open = (game: GameState, line: Line) => (!line.works || line.works.end <= game.minute) &&
  (line.branches ?? []).every((branch) => !branch.works || branch.works.end <= game.minute)

export function quoteConnection(game: GameState, selection: ConnectionSelection): PhysicalQuote {
  const lines = pair(game, selection)
  if (!lines || selection.from === selection.to) return { error: 'throughTopology' as const }
  const { first, second } = lines
  if (!open(game, first) || !open(game, second)) return { error: 'holdWorks' as const }
  const options = shapes(first, second, game, selection)
  if (!options) return { error: 'throughTopology' as const }
  const departure = options.other.track[0]
  let best: { cost: number; section: TrackSection; radius: number | null } | undefined
  for (const { section: approach } of options.incoming) {
    const last = approach.pieces.at(-1)!, start = departure.pieces[0]
    const alignment = alignThrough([last.to, start.from], pieceTangent(last, true), pieceTangent(start))
    const radius = minimumRadius(alignment.pieces)
    if (alignment.invalid || radius !== null && radius < ENGINEERING.minimumRadius - ENGINEERING.radiusTolerance) continue
    const pieces = engineerAlignment(alignment.pieces, 'underground')
    const measure = measurePieces(getCity(game.cityId), pieces, 'underground', game)
    if (measure.error || best && best.cost <= measure.price) continue
    best = { cost: measure.price, radius, section: { from: selection.from, to: selection.to, controls: [], pieces,
      method: 'underground', builtCost: measure.price } }
  }
  return best ?? { error: 'throughGeometry' as const }
}

export function quoteThrough(game: GameState, selection: ConnectionSelection, keep: string): ThroughQuote {
  const fail = (error: ConnectionError) => ({ error })
  const lines = pair(game, selection)
  if (!lines || ![selection.first, selection.second].includes(keep)) return fail('throughTopology')
  const { first, second } = lines
  if (!open(game, first) || !open(game, second)) return fail('holdWorks')
  const options = shapes(first, second, game, selection)
  if (!options) return fail('throughTopology')
  const { main, other, incoming } = options
  const existing = [...allTrack(first), ...allTrack(second)]
  const exclude = new Set(existing.flatMap((section) => section.rails?.map(({ id }) => id) ?? []))
  const departure = other.track[0]
  const identity = keep === first.id ? first : second
  let error: ConnectionError = 'missingConnection'
  for (const { section: approach, direction } of incoming) {
    const result = connectionPath(game, approach, departure, exclude)
    if (!result.path) { error = result.error; continue }
    const connector = combine(result.path)
    const same = selection.from === selection.to
    const added = (connector?.builtCost ?? 0) * .03
    const cost = Math.round(added + 900_000 * priceScale(game))
    if (!main) {
      const branch: LineBranch = { id: 'branch-' + game.nextId, junction: selection.from, direction,
        track: connector ? [connector, ...other.track] : other.track,
        stops: same ? other.stops.slice(1) : other.stops, builtCost: second.builtCost ?? 0 }
      if (branch.stops.some((id) => lineStationIds(first).includes(id)) ||
          !reconnectBranch(game.infrastructure ?? {}, first, branch)) return fail('throughTopology')
      return { cost, connector, line: { ...identity, stops: first.stops, track: first.track, openEnds: first.openEnds,
        branches: [...first.branches ?? [], branch], circular: false }, branchId: branch.id, trunk: first.id }
    }
    const stops = [...main.stops, ...(same ? other.stops.slice(1) : other.stops)]
    const track = [...main.track, ...(connector ? [connector] : []), ...other.track]
    const branches = [...main.branches, ...other.branches]
    const closing = !main.openEnds.head && !other.openEnds.tail ?
      connectionPath(game, track.at(-1)!, track[0], new Set([...exclude, ...result.path.flatMap((section) =>
        section.rails?.map(({ id }) => id) ?? [])])) : undefined
    const repeatedEnd = stops[0] === stops.at(-1)
    const circular = Boolean(closing?.path && !branches.length)
    if (repeatedEnd && !circular) return fail(closing?.error === 'throughGeometry' ? 'throughGeometry' : 'throughTopology')
    if (circular) {
      if (repeatedEnd) stops.pop()
      const closingTrack = combine(closing!.path!)
      if (closingTrack) track.push(closingTrack)
      if (stops.length < 3 || !simpleLoop(track)) return fail('throughTopology')
    }
    const allStops = [...stops, ...branches.flatMap((branch) => branch.stops)]
    if (new Set(allStops).size !== allStops.length) return fail('throughTopology')
    return { cost, connector, line: { ...identity, stops, track, circular, branches,
      openEnds: circular ? undefined : { head: main.openEnds.head, tail: other.openEnds.tail } }, trunk: first.id }
  }
  return fail(error)
}

export function demolitionCost(before: GameState, after: GameState, stationCost = 0) {
  if (!before.hongKong) return 0
  const amount = Object.entries(before.infrastructure ?? {}).reduce((total, [id, section]) =>
    total + (after.infrastructure?.[id] ? 0 : section.builtCost ?? 0), 0)
  return Math.round(amount * .08 + stationCost * .06)
}

export function serviceLength(line: Line) {
  return allTrack(line).reduce((length, section) => length + trackLength(section.pieces), 0)
}
