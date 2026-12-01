import { waitingAt } from './network.ts'
import type { GameState, Line, Station } from './types.ts'

export type StationKind = 'standalone' | 'ordinary' | 'terminal' | 'shared' | 'interchange'

interface StationService {
  lineId: string
  terminal: boolean
}

export interface StationNode {
  station: Station
  services: StationService[]
  neighbors: Map<string, string[]>
  construction: 'built'
  kind: StationKind
  interchange: boolean
}

export type StationNetwork = ReadonlyMap<string, StationNode>

export function buildStationNetwork(stations: Station[], lines: Line[]): StationNetwork {
  const nodes = new Map<string, StationNode>(stations.map((station) => [station.id, {
    station, services: [], neighbors: new Map(), construction: 'built', kind: 'standalone', interchange: false,
  }]))
  const link = (a: string, b: string, lineId: string) => {
    const add = (from: string, to: string) => {
      const node = nodes.get(from)
      if (!node || !nodes.has(to) || from === to) return
      const services = node.neighbors.get(to) ?? []
      if (!services.includes(lineId)) services.push(lineId)
      node.neighbors.set(to, services)
    }
    add(a, b)
    add(b, a)
  }
  for (const line of lines) {
    const { stops } = line
    for (const [index, id] of stops.entries()) {
      const node = nodes.get(id)
      if (!node) continue
      const next = stops[index + 1] ?? (line.circular ? stops[0] : undefined)
      node.services.push({ lineId: line.id, terminal: !line.circular && stops.length > 1 && (index === 0 || !next) })
      if (next) link(id, next, line.id)
    }
    for (const branch of line.branches ?? []) {
      const origin = branch.approach?.from ?? branch.junction
      for (const [index, id] of branch.stops.entries()) {
        nodes.get(id)?.services.push({ lineId: line.id, terminal: index === branch.stops.length - 1 })
        link(branch.stops[index - 1] ?? origin, id, line.id)
      }
    }
  }
  for (const node of nodes.values()) {
    node.interchange = node.station.interchange && node.services.length > 1
    if (node.interchange) node.kind = 'interchange'
    else if (node.services.length > 1) node.kind = 'shared'
    else if (node.services[0]?.terminal) node.kind = 'terminal'
    else if (node.services.length) node.kind = 'ordinary'
  }
  return nodes
}

export function stationOperatingState(node: StationNode, lines: ReadonlyMap<string, Line>, served: boolean) {
  if (served) return 'operating'
  if (!node.services.length) return 'unconnected'
  if (node.services.every(({ lineId }) => lines.get(lineId)?.suspended)) return 'suspended'
  return 'awaiting'
}

export function stationPassengerCounts(game: GameState, id: string) {
  const activity = game.stationActivity[id]
  return {
    requested: activity?.requested ?? 0,
    boarded: activity?.boarded ?? 0,
    alighted: activity?.alighted ?? 0,
    transferred: activity?.transferred ?? 0,
    entered: activity?.entered ?? 0,
    exited: activity?.exited ?? 0,
    boardingDenied: activity?.boardingDenied ?? 0,
    entryDenied: activity?.entryDenied ?? 0,
    peakBoarded: activity?.peakBoarded ?? 0,
    waiting: waitingAt(game, id),
  }
}
