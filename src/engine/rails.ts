import { distance } from './geometry.ts'
import { lineRoutes } from './services.ts'
import { allTrack, ENGINEERING, minimumRadius, nearestOnTrack, pieceTangent, reverseRailPath, reverseSection, splitTrack, tangentsAgree, trackLength } from './track.ts'
import type { Direction, GameState, Line, LineBranch, LinePath, Point, RailReference, TrackSection } from './types.ts'

export const railPathKey = (path: RailReference[]) => path.map(({ id, direction }) => id + ':' + direction).join(',')

export function resolveRails(infrastructure: NonNullable<GameState['infrastructure']>, rails: RailReference[], from: string, to: string): TrackSection | undefined {
  const parts = rails.map(({ id, direction }) => {
    const section = Object.hasOwn(infrastructure, id) ? infrastructure[id] : undefined
    return section && (direction === 1 ? section : direction === -1 ? reverseSection(section) : undefined)
  })
  if (!parts.length || parts.some((part) => !part) || (from !== '@head' && parts[0]?.from !== from) ||
    (to !== '@tail' && parts.at(-1)?.to !== to)) return
  const sections = parts as TrackSection[]
  if (sections.some((section, index) => index && (sections[index - 1].to !== section.from ||
    distance(sections[index - 1].pieces.at(-1)!.to, section.pieces[0].from) > 0.012))) return
  if (sections.length === 1) return { ...sections[0], from, to, rails }
  return {
    from, to, rails,
    pieces: sections.flatMap((section) => section.pieces),
    controls: sections.flatMap((section, i) => i ? [section.pieces[0].from, ...section.controls] : section.controls),
    builtCost: sections.reduce((cost, section) => cost + (section.builtCost ?? 0), 0),
    ...(sections.some((section) => section.legacy) ? { legacy: true } : {}),
    ...(sections[0].method && sections.every((section) => section.method === sections[0].method) ? { method: sections[0].method } : {}),
  }
}

export function registerRail(game: GameState, section: TrackSection): RailReference {
  const id = 'track-' + game.nextId++
  const { rails: _references, ...physical } = section
  const infrastructure = game.infrastructure ??= {}
  infrastructure[id] = physical
  return { id, direction: 1 }
}

export function synchronizeRails(game: GameState) {
  const infrastructure = game.infrastructure ??= {}
  const inUse = new Set<string>()
  const synchronize = (section: TrackSection) => {
    section.rails ??= [registerRail(game, section)]
    for (const rail of section.rails) inUse.add(rail.id)
    return resolveRails(infrastructure, section.rails, section.from, section.to) ?? section
  }
  for (const [id, section] of Object.entries(game.connections ?? {})) game.connections![id] = synchronize(section)
  for (const line of game.lines) {
    line.track = line.track.map(synchronize)
    if (line.branches) line.branches = line.branches.map((branch) => ({ ...branch, track: branch.track.map(synchronize) }))
    for (const side of ['head', 'tail'] as const) {
      const section = line.openEnds?.[side]
      if (section) line.openEnds![side] = synchronize(section)
    }
  }
  for (const id of Object.keys(infrastructure)) if (!inUse.has(id)) delete infrastructure[id]
}

export function railNodes(infrastructure: Record<string, TrackSection>, path: RailReference[]) {
  const nodes: string[] = []
  for (const rail of path) {
    const section = infrastructure[rail.id]
    if (!section) return []
    const [from, to] = rail.direction === 1 ? [section.from, section.to] : [section.to, section.from]
    if (!nodes.length) nodes.push(from)
    if (nodes.at(-1) !== from) return []
    nodes.push(to)
  }
  return nodes
}

export function railNodeAt(infrastructure: Record<string, TrackSection>, section: TrackSection, offset: number) {
  for (const ref of section.rails ?? []) {
    const rail = infrastructure[ref.id]
    if (!rail) return
    const length = trackLength(rail.pieces)
    if (Math.abs(offset) < 1e-6) return ref.direction === 1 ? rail.from : rail.to
    if (Math.abs(offset - length) < 1e-6) return ref.direction === 1 ? rail.to : rail.from
    offset -= length
    if (offset < 0) return
  }
}

/** Resolves the allowable approach from the trunk and validates it against the first branch piece. */
export function reconnectBranch(infrastructure: Record<string, TrackSection>, line: Line, branch: LineBranch) {
  const forward = branch.direction === 1
  const index = line.stops.indexOf(branch.junction)
  const beginning = branch.track[0]?.pieces[0]
  if (!beginning || line.circular) return
  const radius = minimumRadius(branch.track.flatMap((section) => section.pieces))
  if (radius !== null && radius < ENGINEERING.minimumRadius - ENGINEERING.radiusTolerance) return
  let incoming: TrackSection | undefined
  let approach: TrackSection | undefined
  if (index >= 0) {
    const section = line.track[forward ? index - 1 : index]
    incoming = section && (forward ? section : reverseSection(section))
  } else {
    for (const section of line.track) {
      const path = section.rails ?? []
      const at = railNodes(infrastructure, path).indexOf(branch.junction)
      if (at <= 0 || at >= path.length) continue
      const refs = forward ? path.slice(0, at) : reverseRailPath(path.slice(at))
      incoming = approach = resolveRails(infrastructure, refs, forward ? section.from : section.to, branch.junction)
      break
    }
  }
  const end = incoming?.pieces.at(-1)
  if (!end || distance(end.to, beginning.from) > 0.012 || !tangentsAgree(pieceTangent(end, true), pieceTangent(beginning))) return
  return { ...branch, approach }
}

export function refreshBranches(game: GameState) {
  const infrastructure = game.infrastructure ?? {}
  for (const line of game.lines) {
    if (!line.branches?.length) continue
    const occupied = new Set(line.stops)
    const trackNodes = new Set(railNodes(infrastructure, line.track.flatMap((section) => section.rails ?? [])))
    const branches: LineBranch[] = []
    for (const branch of line.branches) {
      if (!branch.stops.length || branch.stops.some((id) => occupied.has(id)) || new Set(branch.stops).size !== branch.stops.length) return false
      const connected = reconnectBranch(infrastructure, line, branch)
      if (!connected) return false
      const nodes = railNodes(infrastructure, branch.track.flatMap((section) => section.rails ?? []))
      if (nodes[0] !== branch.junction || new Set(nodes).size !== nodes.length || nodes.slice(1).some((id) => trackNodes.has(id))) return false
      branch.stops.forEach((id) => occupied.add(id))
      nodes.slice(1).forEach((id) => trackNodes.add(id))
      branches.push(connected)
    }
    line.branches = branches
  }
  return true
}

export function splitSectionAt(section: TrackSection, offset: number, node: string) {
  const { head, tail } = splitTrack(section.pieces, offset)
  const before: Point[] = [], after: Point[] = []
  for (const point of section.controls) {
    const at = nearestOnTrack(section.pieces, point)!.offset
    if (at < offset - .01) before.push(point)
    if (at > offset + .01) after.push(point)
  }
  const cost = section.builtCost
  const headCost = cost === undefined ? undefined : Math.round(cost * offset / trackLength(section.pieces))
  const { rails: _references, ...base } = section
  return {
    first: { ...base, to: node, pieces: head, controls: before, ...(headCost === undefined ? {} : { builtCost: headCost }) } as TrackSection,
    second: { ...base, from: node, pieces: tail, controls: after, ...(cost === undefined ? {} : { builtCost: cost - headCost! }) } as TrackSection,
  }
}

export function splitRailPathAt(game: GameState, section: TrackSection, offset: number, node: string) {
  const path = section.rails
  const infrastructure = game.infrastructure
  if (!path || !infrastructure) return
  let remaining = offset
  for (const [index, rail] of path.entries()) {
    const physical = infrastructure[rail.id]
    const length = trackLength(physical.pieces)
    if (remaining > length + 1e-6) { remaining -= length; continue }
    if (Math.abs(remaining - length) <= 1e-6) {
      const junction = rail.direction === 1 ? physical.to : physical.from
      for (const link of Object.values(infrastructure)) {
        if (link.from === junction && junction !== '@head' && junction !== '@tail') link.from = node
        if (link.to === junction && junction !== '@head' && junction !== '@tail') link.to = node
      }
      for (const line of game.lines) for (const branch of line.branches ?? []) {
        if (branch.junction !== junction) continue
        branch.junction = node
        branch.track[0] = { ...branch.track[0], from: node }
      }
      return { head: path.slice(0, index + 1), tail: path.slice(index + 1) }
    }
    const oriented = rail.direction === 1 ? physical : reverseSection(physical)
    const { first, second } = splitSectionAt(oriented, remaining, node)
    const head = registerRail(game, first), tail = registerRail(game, second)
    for (const line of game.lines) for (const part of allTrack(line)) {
      if (!part.rails?.some((ref) => ref.id === rail.id)) continue
      part.rails = part.rails.flatMap((ref) => ref.id !== rail.id ? [ref] :
        ref.direction === rail.direction ? [head, tail] : reverseRailPath([head, tail]))
    }
    return { head: [...path.slice(0, index), head], tail: [tail, ...path.slice(index + 1)] }
  }
}

export function railUsers(lines: Line[]) {
  const uses = new Map<string, Line[]>()
  for (const line of lines) {
    const ids = new Set(allTrack(line).flatMap((section) => section.rails?.map((rail) => rail.id) ?? []))
    for (const id of ids) {
      const entries = uses.get(id) ?? []
      entries.push(line)
      uses.set(id, entries)
    }
  }
  return uses
}

export function lineRailPath(game: GameState, line: LinePath, from: string, to: string, direction: Direction) {
  if (from === to || !game.infrastructure) return
  const forward = line.track.flatMap((section) => section.rails ?? [])
  const ordered = direction === 1 ? forward : reverseRailPath(forward)
  const ends = ordered.map((rail) => {
    const section = game.infrastructure![rail.id]
    return rail.direction === 1 ? [section.from, section.to] : [section.to, section.from]
  })
  const first = ends.findIndex(([node]) => node === from)
  if (first < 0) return
  const path: RailReference[] = []
  let node = from
  const length = line.circular ? ordered.length : ordered.length - first
  for (let offset = 0; offset < length; offset++) {
    const index = (first + offset) % ordered.length
    if (ends[index][0] !== node) return
    path.push(ordered[index])
    node = ends[index][1]
    if (node === to) return path
  }
}

export function railReuseOptions(game: GameState, from: string, to: string, exclude?: string) {
  if (!game.infrastructure) return []
  const options = new Map<string, { key: string; path: RailReference[]; lines: Line[]; length: number }>()
  for (const line of game.lines) {
    if (line.id === exclude) continue
    for (const route of lineRoutes(line)) for (const direction of [1, -1] as const) {
      const path = lineRailPath(game, route, from, to, direction)
      if (!path) continue
      const key = railPathKey(path)
      const other = options.get(key)
      if (other) { if (!other.lines.includes(line)) other.lines.push(line); continue }
      const section = resolveRails(game.infrastructure, path, from, to)
      if (section) options.set(key, { key, path, lines: [line], length: trackLength(section.pieces) })
    }
  }
  return [...options.values()]
}
