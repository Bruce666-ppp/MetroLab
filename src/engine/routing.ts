import { sectionAt } from './alignment.ts'
import { HKD } from './economy.ts'
import { activeFare, addFareSection, emptyFarePath, fareCents, fareSection } from './fares.ts'
import type { FarePath, FarePolicy, FareRider } from './fares.ts'
import { clamp } from './geometry.ts'
import { priceScale } from './hkHistory.ts'
import { DWELL, nextStop, trainLoad, waitingAt, stationCapacity } from './network.ts'
import type { AccessLink } from './network.ts'
import { lineRoutes } from './services.ts'
import { passengerFleet, plannedBand, terminalRecovery } from './servicePlan.ts'
import { buildStationNetwork } from './stations.ts'
import { serviceProfile } from './trains.ts'
import type { Direction, GameState, Leg } from './types.ts'
import { serviceOpen } from './works.ts'

interface Edge extends Leg {
  minutes: number
  wait: number
  fare: number
  km: number
  harbour: boolean
}

interface Node {
  station: string
  origin: string
  lineId: string
  direction: Direction
  routeId?: string
  cost: number
  elapsed: number
  arrival?: Edge
  previous?: Node
  walk: number
  paidPath?: FarePath
}

interface RoutingNetwork {
  outgoing: Map<string, Edge[]>
  transfers: Set<string>
  fareWeight: number
  policy?: FarePolicy
}

export interface Journey {
  legs: Leg[]
  minutes: number
  access: number
  egress: number
  cost: number
  tickets: { lineId: string; fare: number }[]
  farePath?: FarePath
}

export function makeRoutingNetwork(game: GameState): RoutingNetwork {
  const outgoing = new Map<string, Edge[]>()
  const nodes = buildStationNetwork(game.stations, game.lines)
  const fleetByLine = new Map<string, GameState['trains']>()
  for (const train of game.trains) if (passengerFleet(train)) {
    const fleet = fleetByLine.get(train.lineId) ?? []
    fleet.push(train)
    fleetByLine.set(train.lineId, fleet)
  }
  for (const line of game.lines) {
    const fleet = fleetByLine.get(line.id)
    if (!fleet?.length || line.suspended) continue
    for (const route of lineRoutes(line)) {
      if (!serviceOpen(line, game.minute, route.id)) continue
      const assigned = line.branches?.length ? fleet.filter((train) => train.routeId === route.id) : fleet
      for (const directions of route.circular ? [[1], [-1]] as const : [[1, -1]] as const) {
        const band = plannedBand(game, line, route.id, directions[0])
        if (line.operations?.plan && !band?.trains) continue
        const available = route.circular ? assigned.filter((train) => (train.loopDirection ?? train.direction) === directions[0]) : assigned
        const service = band ? available.slice(0, band.trains) : available
        if (!service.length) continue
        const load = service.reduce((total, train) => total + trainLoad(train) / train.capacity, 0) / service.length
        const segments: Edge[] = []
        for (let i = 0; i < route.stops.length; i++) {
          const from = route.stops[i]
          for (const direction of directions) {
            const next = nextStop(route, i, direction)
            if (next < 0 || next >= route.stops.length) continue
            const to = route.stops[next]
            const section = sectionAt(route, i, direction)!
            const minutes = service.reduce((total, train) => total + serviceProfile(section, train, direction).duration, 0) / service.length + DWELL
            segments.push({ lineId: line.id, ...(route.id ? { routeId: route.id } : {}), board: from, alight: to, direction, minutes, wait: 0,
              fare: game.hongKong ? line.fare ?? HKD.fare : 0, ...fareSection(section) })
          }
        }
        const cycle = segments.reduce((sum, segment) => sum + segment.minutes, 0) + (band && !route.circular ? terminalRecovery * 2 : 0)
        for (const edge of segments) {
          const crowd = waitingAt(game, edge.board) / stationCapacity(nodes.get(edge.board)!.station)
          edge.wait = 0.5 * Math.max(band?.interval ?? line.headway, cycle / service.length) * (1 + 0.5 * clamp(crowd + load, 0, 2))
          const neighbors = outgoing.get(edge.board) ?? []
          neighbors.push(edge)
          outgoing.set(edge.board, neighbors)
        }
      }
    }
  }
  const transfers = new Set([...nodes].filter(([, node]) => node.interchange).map(([id]) => id))
  return { outgoing, transfers, fareWeight: 0.52 / (game.hongKong ? priceScale(game) : 1), policy: activeFare(game) }
}

class Frontier {
  private nodes: Node[] = []

  push(node: Node) {
    const entries = this.nodes
    let i = entries.length
    entries.push(node)
    while (i > 0) {
      const parent = (i - 1) >>> 1
      if (entries[parent].cost <= node.cost) break
      entries[i] = entries[parent]
      i = parent
    }
    entries[i] = node
  }

  take() {
    if (this.nodes.length === 0) return undefined
    const first = this.nodes[0]
    const tail = this.nodes.pop()!
    if (!this.nodes.length) return first
    let parent = 0
    while (2 * parent + 1 < this.nodes.length) {
      let child = 2 * parent + 1
      if (child + 1 < this.nodes.length && this.nodes[child + 1].cost < this.nodes[child].cost) child++
      if (tail.cost <= this.nodes[child].cost) break
      this.nodes[parent] = this.nodes[child]
      parent = child
    }
    this.nodes[parent] = tail
    return first
  }
}

export function routesFrom(network: RoutingNetwork, origins: AccessLink[], rider?: FareRider) {
  const bestByStation = new Map<string, Node>()
  const frontier = new Frontier()
  const best = new Map<string, number>()
  const policy = network.policy
  const initialFare = policy?.mode === 'flat' ? fareCents(policy, emptyFarePath(), rider) / 100 : 0
  const key = (node: Node) => node.station + '|' + node.lineId + '|' + (node.routeId ?? '') + '|' + node.direction + '|' + node.origin
  const add = (node: Node) => {
    const nodeKey = key(node)
    if ((best.get(nodeKey) ?? Infinity) <= node.cost) return
    best.set(nodeKey, node.cost)
    frontier.push(node)
  }
  for (const access of origins) {
    add({ station: access.stationId, origin: access.stationId, lineId: '', direction: 1,
      walk: access.minutes, cost: access.minutes, elapsed: access.minutes })
  }
  for (let node = frontier.take(); node; node = frontier.take()) {
    if (node.cost !== best.get(key(node))) continue
    if (node.arrival && node.cost < (bestByStation.get(node.station)?.cost ?? Infinity)) {
      bestByStation.set(node.station, node)
    }
    for (const edge of network.outgoing.get(node.station) ?? []) {
      if (edge.alight === node.origin) continue
      const sameLine = node.lineId === edge.lineId
      const sameRoute = sameLine && node.routeId === edge.routeId
      if (sameRoute && node.direction !== edge.direction) continue
      const transfer = Boolean(node.lineId && !sameLine)
      if (transfer && !network.transfers.has(node.station)) continue
      const routeChange = sameLine && !sameRoute
      const elapsed = node.elapsed + edge.minutes + (sameRoute ? 0 : edge.wait) + (transfer ? 4 : routeChange ? 2.5 : 0)
      const paidPath = policy && policy.mode !== 'flat' ?
        addFareSection(node.paidPath ?? emptyFarePath(), edge.lineId, edge.km, edge.harbour) : undefined
      const cost = policy ? elapsed + network.fareWeight * (paidPath ? fareCents(policy, paidPath, rider) / 100 : initialFare) :
        node.cost + elapsed - node.elapsed + (sameLine ? 0 : edge.fare * network.fareWeight)
      if (cost <= 145) {
        add({ station: edge.alight, origin: node.origin, lineId: edge.lineId, routeId: edge.routeId, direction: edge.direction, cost, elapsed,
          arrival: edge, previous: node, walk: node.walk, paidPath })
      }
    }
  }

  return (targets: AccessLink[]): Journey | undefined => {
    let destination: Node | undefined
    let egress = 0
    let minutes = 148
    for (const target of targets) {
      const node = bestByStation.get(target.stationId)
      if (!node || node.cost + target.minutes >= minutes) continue
      destination = node
      egress = target.minutes
      minutes = node.cost + egress
    }
    if (!destination) return undefined
    const edges: Edge[] = []
    for (let node: Node | undefined = destination; node?.arrival; node = node.previous) edges.push(node.arrival)
    edges.reverse()
    const legs: Leg[] = []
    const tickets: Journey['tickets'] = []
    let farePath = policy ? emptyFarePath() : undefined
    for (const edge of edges) {
      if (farePath) farePath = addFareSection(farePath, edge.lineId, edge.km, edge.harbour)
      const last = legs.at(-1)
      if (last?.lineId === edge.lineId && last.routeId === edge.routeId && last.direction === edge.direction) {
        last.alight = edge.alight
      } else {
        legs.push({ board: edge.board, alight: edge.alight, lineId: edge.lineId, direction: edge.direction,
          ...(edge.routeId ? { routeId: edge.routeId } : {}) })
        if (!policy && last?.lineId !== edge.lineId) tickets.push({ lineId: edge.lineId, fare: edge.fare })
      }
    }
    return { legs, minutes: destination.elapsed + egress, access: destination.walk, egress, cost: minutes, tickets,
      ...(farePath ? { farePath } : {}) }
  }
}
