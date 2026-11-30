import { reverseSection } from './track.ts'
import type { Direction, Line, LineBranch, LinePath, TrackSection, Train } from './types.ts'

export interface ServiceRoute extends LinePath {
  id?: string
}

export function lineStationIds(line: Line) {
  return line.branches?.length ? line.stops.concat(line.branches.flatMap((branch) => branch.stops)) : line.stops
}

export function joinSections(first: TrackSection, second: TrackSection): TrackSection {
  return {
    from: first.from, to: second.to,
    pieces: first.pieces.concat(second.pieces),
    controls: first.controls.concat([second.pieces[0].from], second.controls),
    ...(first.rails && second.rails ? { rails: first.rails.concat(second.rails) } : {}),
  }
}

function branchRoute(line: Line, branch: LineBranch): ServiceRoute {
  const upstream = branch.approach?.from ?? branch.junction
  const index = line.stops.indexOf(upstream)
  const forward = branch.direction === 1
  const stops = forward ? line.stops.slice(0, index + 1) : line.stops.slice(index).reverse()
  const track = forward ? line.track.slice(0, index) : line.track.slice(index).reverse().map(reverseSection)
  const sections = branch.approach ? [joinSections(branch.approach, branch.track[0]), ...branch.track.slice(1)] : branch.track
  return { id: branch.id, circular: false, stops: stops.concat(branch.stops), track: track.concat(sections) }
}

const branchRoutes = new WeakMap<LineBranch[], { trunk: TrackSection[]; routes: Map<string, ServiceRoute> }>()
const mainRoutes = new WeakMap<TrackSection[], ServiceRoute>()

export function routeFor(line: Line, id?: string): ServiceRoute | undefined {
  if (!id) {
    const prior = mainRoutes.get(line.track)
    if (prior?.stops === line.stops && prior.circular === line.circular) return prior
    const route = { stops: line.stops, track: line.track, circular: line.circular }
    mainRoutes.set(line.track, route)
    return route
  }
  const branches = line.branches
  if (!branches?.length) return
  let state = branchRoutes.get(branches)
  if (state?.trunk !== line.track) {
    state = { trunk: line.track, routes: new Map() }
    branchRoutes.set(branches, state)
  }
  const available = state.routes.get(id)
  if (available) return available
  const branch = branches.find((entry) => entry.id === id)
  if (!branch) return
  const route = branchRoute(line, branch)
  state.routes.set(id, route)
  return route
}

export function lineRoutes(line: Line) {
  return [routeFor(line)!, ...(line.branches?.map((branch) => routeFor(line, branch.id)!) ?? [])]
}

export const serviceKey = (route: ServiceRoute, direction: Direction) =>
  route.id ?? (route.circular && direction === -1 ? 'reverse' : undefined)

export function trainAssignments(line: Line): Pick<Train, 'routeId' | 'loopDirection'>[] {
  if (line.circular) return [{ loopDirection: 1 }, { loopDirection: -1 }]
  return [{}, ...(line.branches?.map((branch) => ({ routeId: branch.id })) ?? [])]
}

export function clockwise(line: Line, direction: Direction) {
  const area = line.track.reduce((sum, section) => sum + section.pieces.reduce((total, piece) => {
    const { from, to } = piece
    return total + (piece.kind === 'straight' ? from.x * to.y - from.y * to.x :
      piece.center.x * (to.y - from.y) - piece.center.y * (to.x - from.x) + piece.radius ** 2 * piece.sweep)
  }, 0), 0)
  return area * direction > 0
}
