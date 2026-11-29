import { waitingAt } from './network.ts'
import type { GameState, Line, Station } from './types.ts'

export type StationKind = 'standalone' | 'ordinary' | 'terminal' | 'shared' | 'interchange'

interface StationService {
  lineId: string
  previous?: string
  next?: string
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
  for (const line of lines) {
    const { stops } = line
    for (const [index, id] of stops.entries()) {
      const node = nodes.get(id)
      if (!node) continue
      const previous = stops[index - 1] ?? (line.circular ? stops.at(-1) : undefined)
      const next = stops[index + 1] ?? (line.circular ? stops[0] : undefined)
      node.services.push({ lineId: line.id, previous, next, terminal: stops.length > 1 && (!previous || !next) })
      for (const neighbor of previous === next ? [previous] : [previous, next]) {
        if (!neighbor || neighbor === id || !nodes.has(neighbor)) continue
        const services = node.neighbors.get(neighbor) ?? []
        services.push(line.id)
        node.neighbors.set(neighbor, services)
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
    waiting: waitingAt(game, id),
  }
}
