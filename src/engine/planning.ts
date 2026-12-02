import { alignThrough, alignTrack, allTrack, headAnchor, legacyRestricted, openEndOf, sectionKey, tailAnchor, trackHits } from './alignment.ts'
import { borderWalk } from './borderDemand.ts'
import { borderGateways } from './borderHistory.ts'
import { getCity } from './city.ts'
import { canAfford, HKD, interchangePrice, measurePieces, trackMethods, trackUpkeepMinute } from './economy.ts'
import { engineerAlignment } from './engineeringSurvey.ts'
import { priceScale } from './hkHistory.ts'
import type { EngineeringError } from './economy.ts'
import { distance } from './geometry.ts'
import { hongKongName, hongKongSiteSurface } from './hongKong.ts'
import { pieceIntersections, simpleLoop } from './loops.ts'
import { DWELL, pairsOf, stationGap, stationPreview, stationSiteError, TRAIN_SPEED } from './network.ts'
import type { StationSiteError } from './network.ts'
import { lineRailPath, railNodeAt, railNodes, railUsers, reconnectBranch, resolveRails } from './rails.ts'
import { lineStationIds } from './services.ts'
import { curveSpeedKmh, ENGINEERING, mainTrack, pieceLength, pieceTangent, radiusStatus, reverseRailPath,
  splitTrack, tangentsAgree, trackCurves, trackFrame, trackLength, trackProfile } from './track.ts'
import type { City, Direction, GameState, Line, LineDesign, Point, Station, TrackMethod, TrackSection, TurnoutLocation } from './types.ts'

export type PlanningError = StationSiteError | 'tooClose' | 'invalidStops' | 'needsStops' |
  'invalidColor' | 'curve' | 'controlPoint' | 'noTrack' | 'differentTrack' | 'funds' | 'invalidMethod' | 'openLoop' | 'waterAlignmentEnd' |
  'invalidReuse' | 'railJunction' | 'loopShape' | 'loopExtension' | 'loopNoBranch' | 'branchedNoLoop' | 'branchCycle' |
  'turnoutGeometry' | 'turnoutMissing' | 'branchAttachment' | EngineeringError

export interface PlanningIssue {
  error: PlanningError
  point: Point
  station?: string
  from?: string
  to?: string
  distance?: number
  radius?: number
}

export const maxNameLength = 36
export const colorPattern = /^#[a-f\d]{6}$/i
export const roundPoint = (point: Point) => ({ x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 })
export const branchStart = '@turnout'

export function openEndPoints(line?: Line) {
  const head = line?.openEnds?.head, tail = line?.openEnds?.tail
  return { head: head ? [head.pieces[0].from, ...head.controls, ...(line?.stops.length ? [] : [head.pieces.at(-1)!.to])] : undefined,
    tail: tail ? [...tail.controls, tail.pieces.at(-1)!.to] : undefined }
}

export function waterTrackEnds(section: TrackSection) {
  const ends: { side: 'head' | 'tail'; point: Point }[] = []
  if (section.from === headAnchor) ends.push({ side: 'head', point: section.pieces[0].from })
  if (section.to === tailAnchor) ends.push({ side: 'tail', point: section.pieces.at(-1)!.to })
  return ends.filter(({ point }) => hongKongSiteSurface(point) === 'water')
}

export function newStation(city: City, game: GameState, point: Point, id: string, number: number, method: TrackMethod = 'underground'): Station | PlanningError {
  if (!trackMethods.includes(method)) return 'invalidMethod'
  const preview = stationPreview(city, game, point, undefined, method)
  if (preview.error) return preview.error
  return { id, number, name: '', position: point, district: preview.district, level: 1, interchange: false, builtCost: preview.cost,
    ...(city.hongKong ? { method, names: hongKongName(point, game.stations) } : {}) }
}

export function selectableInsertions(game: GameState, point: Point, tolerance: number) {
  const primary = trackHits(game.lines, point, tolerance)[0]
  if (!primary) return []
  return trackHits(game.lines, primary.point, 0.012)
}

export function quoteInsertion(game: GameState, point: Point, lineIds: string[]) {
  const city = getCity(game.cityId)
  const siteError = city.hongKong && stationSiteError(city, point)
  if (siteError) return { error: siteError }
  const selected = game.lines.filter((line) => lineIds.includes(line.id))
  const hits = trackHits(selected, point, 0.025)
  if (!hits.length) return { error: 'noTrack' as const }
  if (hits.length !== lineIds.length || hits.some((hit) => distance(hit.point, hits[0].point) > 0.012 ||
      hit.offset < 0.01 || hit.offset > trackLength(hit.section.pieces) - 0.01)) {
    return { error: 'differentTrack' as const }
  }
  const methods = hits.map((hit) => {
    let end = 0
    const piece = hit.section.pieces.find((piece) => {
      end += pieceLength(piece)
      return end >= hit.offset
    })
    return piece?.method ?? hit.section.method ?? 'underground'
  })
  const method = trackMethods.find((method) => methods.includes(method)) ?? 'underground'
  const station = newStation(city, game, hits[0].point, 'station-' + game.nextId, game.nextId, method)
  if (typeof station === 'string') return { error: station }
  const interchange = hits.length > 1
  const cost = station.builtCost + (interchange ? interchangePrice(game) : 0)
  return { station: { ...station, interchange }, hits, cost, error: canAfford(game, cost) ? undefined : 'funds' as const }
}

const railEnds = new WeakMap<Record<string, TrackSection>, Map<string, { id: string; order: number }[]>>()
function incidentRails(infrastructure: Record<string, TrackSection>, stations: IterableIterator<string>) {
  let index = railEnds.get(infrastructure)
  if (!index) {
    index = new Map()
    Object.entries(infrastructure).forEach(([id, { from, to }], order) => {
      for (const endpoint of [from, to]) {
        const entries = index!.get(endpoint) ?? []
        entries.push({ id, order })
        index!.set(endpoint, entries)
      }
    })
    railEnds.set(infrastructure, index)
  }
  const affected = new Map<string, number>()
  for (const station of stations) for (const rail of index.get(station) ?? []) affected.set(rail.id, rail.order)
  return [...affected].sort((a, b) => a[1] - b[1]).map(([id]) => id)
}

export function planStationMoves(game: GameState, moves: Record<string, Point>) {
  const city = getCity(game.cityId)
  const targets = new Map<string, Point>()
  let cost = 0
  for (const [id, target] of Object.entries(moves)) {
    const existing = game.stations.find((station) => station.id === id)
    if (!existing) return { cost, error: 'invalidStops' as PlanningError }
    const siteError = stationSiteError(city, target)
    if (siteError) return { cost, error: siteError }
    const point = roundPoint(target)
    if (distance(existing.position, point) > 1e-6) targets.set(id, point)
  }
  if (!targets.size) return { game, cost, affected: new Set<string>(), changed: new Set<string>(), trackMoveCosts: new Map<string, number>() }
  const stations = game.stations.map((station) => targets.has(station.id) ? { ...station, position: targets.get(station.id)! } : station)
  for (const station of stations) {
    if (!targets.has(station.id)) continue
    const preview = stationPreview(city, { ...game, stations }, station.position, station.id, station.method)
    if (preview.error) return { cost, error: preview.error }
    station.district = preview.district
    cost += Math.round(preview.cost * .25)
  }
  const infrastructure = { ...game.infrastructure }
  const changed = new Set<string>()
  const trackMoveCosts = new Map<string, number>()
  for (const id of game.infrastructure ? incidentRails(game.infrastructure, targets.keys()) : []) {
    const section = infrastructure[id]
    const from = targets.get(section.from), to = targets.get(section.to)
    if (!from && !to) continue
    const start = section.pieces[0], end = section.pieces.at(-1)!
    const points = [from ?? start.from, ...section.controls, to ?? end.to]
    const shaped = alignThrough(points, pieceTangent(start), pieceTangent(end, true))
    if (shaped.invalid) return { cost, error: 'curve' as PlanningError }
    const method = section.method ?? start.method ?? 'underground'
    const pieces = engineerAlignment(shaped.pieces, method)
    const measure = measurePieces(city, pieces, method, game)
    if (measure.error) return { cost, error: measure.error }
    const addition = Math.max(0, measure.price - measurePieces(city, section.pieces, section.method, game).price)
    cost += addition
    trackMoveCosts.set(id, addition)
    infrastructure[id] = { ...section, pieces, method, builtCost: measure.price }
    changed.add(id)
  }
  const affected = new Set<string>()
  let detached = false
  const lines = game.lines.map((line) => {
    if (!allTrack(line).some((section) => section.rails?.some((rail) => changed.has(rail.id)))) return line
    affected.add(line.id)
    const resolve = (section: TrackSection) => section.rails ? resolveRails(infrastructure, section.rails, section.from, section.to) ?? section : section
    const track = line.track.map(resolve)
    const { head, tail } = line.openEnds ?? {}
    const moved = { ...line, track, ...(line.openEnds ? { openEnds: { ...(head ? { head: resolve(head) } : {}), ...(tail ? { tail: resolve(tail) } : {}) } } : {}) }
    if (line.branches) moved.branches = line.branches.map((branch) => {
      const next = reconnectBranch(infrastructure, moved, { ...branch, track: branch.track.map(resolve) })
      if (!next) detached = true
      return next ?? branch
    })
    return moved
  })
  if (detached) return { cost, error: 'branchAttachment' as const }
  if (lines.some((line) => line.circular && affected.has(line.id) && !simpleLoop(line.track))) return { cost, error: 'loopShape' as const }
  return { game: { ...game, stations, lines, infrastructure }, cost, affected, changed, trackMoveCosts }
}

export function quoteLine(game: GameState, design: LineDesign, existing?: Line) {
  const move = game.hongKong && design.stationMoves && Object.keys(design.stationMoves).length ? planStationMoves(game, design.stationMoves) : undefined
  const network = move?.game ?? game
  const current = existing ? network.lines.find((line) => line.id === existing.id) ?? existing : undefined
  const quote = quoteAlignment(network, design, current)
  const previewed = new Set([...quote.rows.map(({ section }) => section), ...(current?.branches?.flatMap((branch) => branch.track) ?? [])]
    .flatMap((section) => section.rails?.map((rail) => rail.id) ?? []))
  const keptByOtherServices = move?.game && railUsers(network.lines.filter((line) => line.id !== existing?.id))
  const replacedMoveCost = move?.trackMoveCosts ? [...move.trackMoveCosts].reduce((sum, [id, amount]) =>
    previewed.has(id) || keptByOtherServices && keptByOtherServices.has(id) ? sum : sum + amount, 0) : 0
  const stationMoveCost = move?.game ? move.cost - replacedMoveCost : 0
  const demolition = existing ? retiredRailCost(game,
    allTrack(existing).filter((section) => existing.branches?.some((branch) => branch.track.includes(section)) !== true),
    quote.rows.map(({ section }) => section), existing.id) : 0
  const cost = quote.cost + stationMoveCost + demolition
  const error = move?.error ?? quote.error ?? (canAfford(game, cost) ? undefined : 'funds' as const)
  const movedCurves = move?.changed && network.infrastructure && keptByOtherServices ? [...move.changed].filter((id) =>
    !previewed.has(id) && keptByOtherServices.has(id)).flatMap((id) => {
    const section = network.infrastructure![id]
    return trackCurves(section.pieces).filter(({ radius }) => radius < ENGINEERING.restrictedRadius)
      .map((curve) => ({ ...curve, from: section.from, to: section.to }))
  }) : []
  return { ...quote, cost, stationMoveCost, demolition, error, remaining: game.funds - cost,
    restrictions: [...quote.restrictions, ...movedCurves], relocation: move?.game ? move : undefined }
}

export type LineQuote = ReturnType<typeof quoteAlignment> & {
  stationMoveCost: number
  demolition: number
  relocation?: ReturnType<typeof planStationMoves>
  turnout?: { point: Point; tangent: Point; direction: Direction; node: string; curvature: number; location: TurnoutLocation }
}

/** Clear only track that no remaining service or standalone link retains. */
export function retiredRailCost(game: GameState, before: TrackSection[], after: TrackSection[], owner: string) {
  if (!game.hongKong || !game.infrastructure) return 0
  const retained = new Set([...after, ...Object.values(game.connections ?? {})].flatMap((section) =>
    section.rails?.map(({ id }) => id) ?? []))
  const owners = surveyRailUsers(game.lines)
  const retired = new Set(before.flatMap((section) => section.rails?.map(({ id }) => id) ?? []))
  return Math.round([...retired].reduce((total, id) => total +
    (!retained.has(id) && !owners.get(id)?.some((line) => line.id !== owner) ?
      (game.infrastructure![id]?.builtCost ?? 0) * .08 : 0), 0))
}

const stationsById = new WeakMap<Station[], Map<string, Station>>()
const quotedRailUsers = new WeakMap<Line[], ReturnType<typeof railUsers>>()

function surveyRailUsers(lines: Line[]) {
  let owners = quotedRailUsers.get(lines)
  if (!owners) {
    owners = railUsers(lines)
    quotedRailUsers.set(lines, owners)
  }
  return owners
}

function gameStation(game: GameState, id: string) {
  let stations = stationsById.get(game.stations)
  if (!stations || stations.size !== game.stations.length) {
    stations = new Map(game.stations.map((station) => [station.id, station]))
    stationsById.set(game.stations, stations)
  }
  return stations.get(id)
}

function quoteAlignment(game: GameState, design: LineDesign, existing?: Line, start?: { point: Point; tangent: Point },
  guide?: { id: string; point: Point }) {
  const city = getCity(game.cityId)
  const newStations: Station[] = []
  const positions = new Map<string, Point>()
  if (start) positions.set(branchStart, start.point)
  if (guide) positions.set(guide.id, guide.point)
  let error: PlanningError | undefined
  const issues: PlanningIssue[] = []
  const invalid = (reason: PlanningError, where?: Omit<PlanningIssue, 'error'>) => {
    error ??= reason
    if (where) issues.push({ ...where, error: reason })
  }
  const seen = new Set<string>()
  for (const stop of design.stops) {
    if (seen.has(stop)) invalid('invalidStops')
    seen.add(stop)
    const existingStation = gameStation(game, stop)
    if (existingStation) positions.set(stop, existingStation.position)
    if (positions.has(stop)) continue
    const proposed = design.proposed?.[stop]
    if (!proposed) {
      invalid('invalidStops')
      continue
    }
    const point = roundPoint(proposed)
    positions.set(stop, point)
    const siteError = city.hongKong && stationSiteError(city, proposed)
    const station = siteError || newStation(city, { ...game, stations: game.stations.concat(newStations) }, point, stop,
      game.nextId + newStations.length, design.stationMethods?.[stop] ?? design.method)
    if (typeof station === 'string') {
      const nearby = station === 'tooClose' ? [...game.stations.map((entry) => entry.position),
        ...[...positions].filter(([id]) => id !== stop && !id.startsWith('@')).map(([, position]) => position)]
        .reduce((best, other) => Math.min(best, distance(point, other)), Infinity) : Infinity
      invalid(station, { point, station: stop, distance: Number.isFinite(nearby) && nearby < stationGap(city) ? nearby : undefined })
    }
    else {
      if (design.stationNames?.[stop] && city.hongKong) {
        const names = design.stationNames[stop]
        station.names = { en: names.en.trim().slice(0, maxNameLength) || station.names!.en, zh: names.zh.trim().slice(0, maxNameLength) || station.names!.zh }
        station.namePinned = true
      }
      newStations.push(station)
    }
  }
  const open = city.hongKong ? design.alignmentEnds ?? openEndPoints(existing) : {}
  const heads = open.head?.map(roundPoint) ?? []
  const tails = open.tail?.map(roundPoint) ?? []
  const hasOpen = heads.length > 0 || tails.length > 0
  const openOnly = !design.stops.length && heads.length >= 2
  if (design.circular && hasOpen) invalid('openLoop')
  if (city.hongKong && existing?.circular && !design.circular) invalid('loopExtension')
  if (design.circular && existing?.branches?.length) invalid('branchedNoLoop')
  if (design.stops.length < (design.circular ? 3 : 2) && !(city.hongKong && (openOnly || design.stops.length === 1 && hasOpen))) invalid('needsStops')
  if (!colorPattern.test(design.color)) invalid('invalidColor')
  const route = design.stops.slice()
  const handles = { ...design.controls }
  if (openOnly) {
    positions.set(headAnchor, heads[0])
    positions.set(tailAnchor, heads.at(-1)!)
    route.push(headAnchor, tailAnchor)
    handles[sectionKey(headAnchor, tailAnchor)] = heads.slice(1, -1)
  } else if (route.length) {
    if (heads.length) {
      positions.set(headAnchor, heads[0])
      handles[sectionKey(headAnchor, route[0])] = heads.slice(1)
      route.unshift(headAnchor)
    }
    if (tails.length) {
      positions.set(tailAnchor, tails.at(-1)!)
      handles[sectionKey(route.at(-1)!, tailAnchor)] = tails.slice(0, -1)
      route.push(tailAnchor)
    }
  }
  if (city.hongKong) {
    for (const anchor of [headAnchor, tailAnchor]) {
      const point = positions.get(anchor)
      if (!point) continue
      const surface = hongKongSiteSurface(point)
      if (surface === 'water') invalid('waterAlignmentEnd', { point, station: anchor })
      if (surface === 'outside') invalid('outsideArea', { point, station: anchor })
    }
  }
  const controls = pairsOf(route, design.circular).flatMap(([from, to]) =>
    handles[sectionKey(from, to)] ?? handles[sectionKey(to, from)] ?? [])
  const pointAllowed = (point: Point) => Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.x <= city.width && point.y >= 0 && point.y <= city.height
  const goodControls = controls.every(pointAllowed)
  if (!goodControls) for (const [from, to] of pairsOf(route, design.circular)) {
    const bad = (handles[sectionKey(from, to)] ?? handles[sectionKey(to, from)] ?? []).find((point) => !pointAllowed(point))
    const point = positions.get(from)
    if (bad && point) invalid('controlPoint', { from, to, point })
  }
  const prior = existing && { ...existing, track: mainTrack(existing) }
  const fixed = new Map<string, TrackSection | undefined>()
  const explicitReuse = new Set<string>()
  if (city.hongKong && game.infrastructure) for (const [from, to] of pairsOf(route, design.circular)) {
    const key = sectionKey(from, to), reverse = sectionKey(to, from)
    const chosen = design.reuse?.[key] ?? (design.reuse?.[reverse] && reverseRailPath(design.reuse[reverse]))
    if (chosen && !chosen.length) { fixed.set(key, undefined); continue }
    const hadSection = prior?.track.some((section) => section.from === from && section.to === to || section.to === from && section.from === to)
    const closing = design.circular && !existing?.circular && from === design.stops.at(-1) && to === design.stops[0]
    const retained = existing && !closing && !hadSection && !handles[key] && !handles[reverse] &&
      (lineRailPath(game, existing, from, to, 1) ?? lineRailPath(game, existing, from, to, -1))
    const references = chosen ?? (retained || undefined)
    if (!references) continue
    const section = resolveRails(game.infrastructure, references, from, to)
    if (!section || !positions.has(from) || !positions.has(to) || distance(section.pieces[0].from, positions.get(from)!) > 0.012 ||
      distance(section.pieces.at(-1)!.to, positions.get(to)!) > 0.012) {
      if (chosen) invalid('invalidReuse')
      continue
    }
    if (chosen) explicitReuse.add(key)
    fixed.set(key, section)
  }
  let users: ReturnType<typeof railUsers> | undefined
  const canAlign = goodControls && route.every((stop) => positions.has(stop) &&
    Number.isFinite(positions.get(stop)!.x) && Number.isFinite(positions.get(stop)!.y))
  const alignment = { ...design, stops: route, controls: handles }
  const junctions = new Set(existing?.branches?.map((branch) => branch.junction) ?? [])
  const protectedJunctions = (old: TrackSection) => {
    if (!junctions.size || !game.infrastructure || !old.rails?.length) return []
    const nodes = railNodes(game.infrastructure, old.rails)
    let offset = 0
    return old.rails.slice(0, -1).flatMap((rail, i) => {
      offset += trackLength(game.infrastructure![rail.id].pieces)
      const id = nodes[i + 1]
      const frame = junctions.has(id) && trackFrame(old.pieces, offset)
      return frame ? [{ id, point: frame.point, tangent: frame.tangent, offset }] : []
    })
  }
  let rows = canAlign ? alignTrack(positions, alignment, prior, fixed, start?.tangent, protectedJunctions) : []
  if (city.hongKong && design.circular && existing && !existing.circular && !error &&
      rows.length >= 3 && !simpleLoop(rows.map(({ section }) => section))) {
    // Keep the approaches if they already support closure. Otherwise shape only the
    // two unshared end sections, with the middle and any shared track fixed in place.
    const flexible = new Map(fixed)
    for (const index of [0, rows.length - 2]) {
      const row = rows[index], { from, to, rails } = row.section
      const key = sectionKey(from, to)
      const shared = rails?.some((rail) => (users ??= surveyRailUsers(game.lines)).get(rail.id)?.some((line) => line.id !== existing.id))
      if (!shared && !explicitReuse.has(key) && !row.added) flexible.set(key, undefined)
    }
    const joined = alignTrack(positions, alignment, prior, flexible)
    if (simpleLoop(joined.map(({ section }) => section))) rows = joined
  }
  let reusedLength = 0
  const infrastructure = { underground: 0, elevated: 0, atGrade: 0, terrain: 0, water: 0, track: 0,
    deep: 0, mountain: 0, portal: 0, turnout: 0 }
  let marineLength = 0
  for (const row of rows) {
    const section = row.section
    const key = sectionKey(section.from, section.to)
    const reverse = sectionKey(section.to, section.from)
    const nextMethod = fixed.get(key) ? undefined : design.methods?.[key] ?? design.methods?.[reverse]
    const previous = prior?.track.find((entry) => (entry.from === section.from && entry.to === section.to) ||
      (entry.to === section.from && entry.from === section.to))
    const method = nextMethod ?? section.method ?? previous?.method ?? design.method ?? 'underground'
    const location = { from: section.from, to: section.to, point: positions.get(section.from)! }
    if (!trackMethods.includes(method)) { invalid('invalidMethod', location); continue }
    if (city.hongKong && (row.added || nextMethod && nextMethod !== section.method)) {
      row.added = true
      row.pins ??= protectedJunctions(section)
      const pieces = engineerAlignment(section.pieces, method)
      row.section = { ...section, method, pieces, rails: undefined }
    }
    if (!row.added) {
      const references = row.section.rails ?? []
      const shared = references.filter((rail) => (users ??= surveyRailUsers(game.lines)).get(rail.id)?.some((line) => line.id !== existing?.id))
      row.reused = explicitReuse.has(key) || shared.length > 0
      reusedLength += shared.reduce((length, rail) => length + trackLength(game.infrastructure![rail.id].pieces), 0)
      if (city.hongKong) marineLength += measurePieces(city, row.section.pieces, method).marineLength
      continue
    }
    const measure = measurePieces(city, row.section.pieces, method, game)
    if (measure.error) invalid(measure.error, location)
    for (const method of trackMethods) infrastructure[method] += measure.methods[method]
    infrastructure.terrain += measure.terrain
    infrastructure.water += measure.waterPremium
    infrastructure.track += measure.price
    infrastructure.deep += measure.deep
    infrastructure.mountain += measure.mountain
    infrastructure.portal += measure.portal
    marineLength += measure.marineLength
    if (city.hongKong) row.section = { ...row.section, builtCost: measure.price }
  }
  for (const [index, row] of rows.entries()) {
    const following = rows[index + 1] ?? (design.circular ? rows[0] : undefined)
    const { from, to } = row.section
    const location = { from, to, point: positions.get(from)!, radius: row.radius ?? undefined }
    if (row.junction && following && [row, following].some(({ section }) => explicitReuse.has(sectionKey(section.from, section.to)))) invalid('railJunction', location)
    if (explicitReuse.has(sectionKey(from, to)) && row.radius === 0) invalid('railJunction', location)
    if (row.added && radiusStatus(row.radius, !!city.hongKong) === 'invalid') invalid('curve', location)
  }
  if (city.hongKong && design.circular && (!existing?.circular || rows.some((row) => row.added)) &&
    rows.length && !simpleLoop(rows.map(({ section }) => section))) invalid('loopShape')
  const interchanges = city.hongKong || design.autoInterchanges ? game.stations.filter((station) =>
    !station.interchange && seen.has(station.id) && !existing?.stops.includes(station.id) &&
    game.lines.some((line) => line.id !== existing?.id && lineStationIds(line).includes(station.id))) : []
  const stationsCost = newStations.reduce((sum, station) => sum + station.builtCost, 0)
  const borderCost = city.hongKong ? newStations.reduce((sum, station) => sum +
    (borderGateways.some(({ id }) => Number.isFinite(borderWalk(station, id))) ? Math.round(station.builtCost * .04) : 0), 0) : 0
  const interchangeCost = city.hongKong ? 0 : interchanges.length * interchangePrice(game)
  const cost = infrastructure.track + stationsCost + interchangeCost
  if (!canAfford(game, cost)) invalid('funds')
  const radii = rows.flatMap((row) => row.added && row.radius !== null ? [row.radius] : [])
  const allRadii = rows.flatMap((row) => row.junction ? [0] : row.radius !== null ? [row.radius] : [])
  const radius = radii.length ? Math.min(...radii) : null
  const length = rows.reduce((total, row) => total + trackLength(row.section.pieces), 0)
  const curvedSpeeds = rows.flatMap((row) => row.radius !== null && row.radius > 0 ? [curveSpeedKmh(row.radius)] : [])
  const methodSpeeds = rows.flatMap(({ section }) => section.pieces.flatMap(({ method }) => method ? [HKD.methods[method].speedKmh] : []))
  const travel = rows.reduce((total, row) => openEndOf(row.section) || row.radius === 0 && row.added ? total :
    total + trackProfile(row.section, TRAIN_SPEED, 1).duration + DWELL, 0)
  const serviceLength = rows.reduce((total, row) => openEndOf(row.section) ? total : total + trackLength(row.section.pieces), 0)
  const newUpkeep = rows.reduce((total, row) => row.added ? total + trackUpkeepMinute(row.section) : total, 0)
  const operatingHourly = Math.round(priceScale(game) * 60 * (newUpkeep + (travel ? HKD.crewMinute + serviceLength / 100 / travel * HKD.travelCostKm : 0) +
    newStations.length * (travel ? HKD.stationMinute : HKD.idleStationMinute) + (travel ? interchanges.length * 36 : 0)))
  const restrictions = rows.flatMap(({ section }) => trackCurves(section.pieces).filter(({ radius }) => radius < ENGINEERING.restrictedRadius)
    .map((curve) => ({ ...curve, from: section.from, to: section.to })))
  return { rows, newStations, interchanges, cost, infrastructure, stationsCost, borderCost, interchangeCost, reusedLength, operatingHourly, restrictions, marineLength, issues,
    remaining: game.funds - cost,
    radius, totalRadius: allRadii.length ? Math.min(...allRadii) : null,
    length, limit: Math.min(ENGINEERING.designSpeedKmh, ...curvedSpeeds, ...methodSpeeds), travel,
    legacy: Boolean(existing && legacyRestricted(existing, !!city.hongKong) && rows.some((row) => row.section.legacy)), error }
}

export function branchLocation(game: GameState, line: Line, junction: string): TurnoutLocation | undefined {
  if (!game.infrastructure) return
  for (const section of line.track) {
    let offset = 0
    for (const ref of section.rails ?? []) {
      const rail = game.infrastructure[ref.id]
      if (!rail) break
      const from = ref.direction === 1 ? rail.from : rail.to, to = ref.direction === 1 ? rail.to : rail.from
      if (from === junction) return { from: section.from, to: section.to, offset }
      offset += trackLength(rail.pieces)
      if (to === junction) return { from: section.from, to: section.to, offset }
    }
  }
}

export function quoteBranch(game: GameState, line: Line | undefined, design: LineDesign, location?: TurnoutLocation,
  branchId?: string, guide?: { id: string; point: Point }): LineQuote {
  const empty = (error: PlanningError): LineQuote => ({
    rows: [], newStations: [], interchanges: [], cost: 0, stationsCost: 0, borderCost: 0, stationMoveCost: 0, interchangeCost: 0, length: 0, demolition: 0, issues: [],
    infrastructure: { underground: 0, elevated: 0, atGrade: 0, terrain: 0, water: 0, track: 0, deep: 0, mountain: 0, portal: 0, turnout: 0 },
    reusedLength: 0, operatingHourly: 0, restrictions: [], marineLength: 0, remaining: game.funds, radius: null, totalRadius: null,
    limit: ENGINEERING.designSpeedKmh, travel: 0, legacy: false, error,
  })
  if (!line || !location || !game.hongKong || !game.infrastructure) return empty(line?.circular ? 'loopNoBranch' : 'turnoutMissing')
  if (line.circular) return empty('loopNoBranch')
  const move = design.stationMoves && Object.keys(design.stationMoves).length ? planStationMoves(game, design.stationMoves) : undefined
  if (move?.error) return empty(move.error)
  const network = move?.game ?? game
  const owner = network.lines.find((entry) => entry.id === line.id) ?? line
  const old = owner.branches?.find((branch) => branch.id === branchId)
  if (branchId && !old) return empty('turnoutMissing')
  const index = owner.track.findIndex((section) => section.from === location.from && section.to === location.to)
  const section = owner.track[index]
  if (!section || section.legacy || !Number.isFinite(location.offset)) return empty('turnoutMissing')
  const length = trackLength(section.pieces)
  const original = line.track[index]
  const originalLength = trackLength(original.pieces)
  if (location.offset < -.001 || location.offset > originalLength + .001) return empty('turnoutMissing')
  const offset = Math.max(0, Math.min(length, location.offset / originalLength * length))
  const node = railNodeAt(network.infrastructure!, section, offset) ?? branchStart
  const point = trackFrame(section.pieces, offset)!.point
  const firstId = design.stops[0]
  const aim = design.controls?.[sectionKey(branchStart, firstId)]?.[0] ??
    (firstId && (design.proposed?.[firstId] ?? gameStation(network, firstId)?.position ?? (guide?.id === firstId ? guide.point : undefined)))
  const incoming = (direction: Direction) => {
    const fromPrevious = direction === 1
    const track = fromPrevious && offset < 1e-6 ? owner.track[index - 1] :
      !fromPrevious && length - offset < 1e-6 ? owner.track[index + 1] : section
    if (!track || track.legacy) return
    const at = track === section ? offset : fromPrevious ? trackLength(track.pieces) : 0
    const frame = trackFrame(track.pieces, at, fromPrevious ? -1 : 1)!
    const tangent = { x: -frame.tangent.x, y: -frame.tangent.y }
    const lead = aim ? (aim.x - point.x) * tangent.x + (aim.y - point.y) * tangent.y : 0
    return { direction, tangent, lead, curvature: -frame.curvature }
  }
  const choices = ([1, -1] as const).flatMap((direction) => incoming(direction) ?? [])
  choices.sort((a, b) => b.lead - a.lead)
  const chosen = choices[0]
  if (!chosen) return empty('turnoutMissing')
  const turnout = { point, node, direction: chosen.direction, tangent: chosen.tangent, curvature: chosen.curvature,
    location: { ...location, offset } }
  if (!aim) return { ...empty('needsStops'), turnout }
  const stops = [branchStart, ...design.stops]
  const prior = { ...owner, circular: false, openEnds: undefined, branches: undefined,
    stops: [branchStart, ...(old?.stops ?? [])], track: old?.track.map((part, i) => i ? part : { ...part, from: branchStart }) ?? [] }
  const quote = quoteAlignment(network, { ...design, stops, color: owner.color, circular: false, alignmentEnds: {} }, prior, turnout, guide)
  const movingCost = move?.cost ?? 0
  const turnoutCost = old && old.junction === node ? 0 : Math.round(HKD.engineering.turnout * priceScale(game))
  const demolition = old ? retiredRailCost(game, old.track,
    [...owner.track, ...Object.values(owner.openEnds ?? {}), ...(owner.branches?.filter((branch) => branch.id !== old.id).flatMap((branch) => branch.track) ?? []),
      ...quote.rows.map(({ section }) => section)], owner.id) : 0
  const cost = quote.cost + movingCost + turnoutCost + demolition
  const occupied = new Set(line.stops.concat(line.branches?.filter((branch) => branch.id !== branchId)
    .flatMap((branch) => branch.stops) ?? []))
  const first = quote.rows[0]?.section
  const firstPiece = first?.pieces[0]
  const min = quote.totalRadius
  const separation = distance(point, aim)
  const angle = Math.cos(ENGINEERING.turnoutMaximumAngle * Math.PI / 180)
  const forward = chosen.direction === 1
  const { head, tail } = splitTrack(section.pieces, offset)
  const continuation = forward ? tail[0] ?? owner.track[index + 1]?.pieces[0] : head.at(-1) ?? owner.track[index - 1]?.pieces.at(-1)
  // Test the exact first curve against the adjacent rail, including coincident track.
  const overlaps = firstPiece && continuation && pieceIntersections(firstPiece, continuation).some((hit) => distance(hit, point) > .012)
  const invalid = !firstPiece || !tangentsAgree(pieceTangent(firstPiece), turnout.tangent) || overlaps ||
    length < 1e-6 || chosen.lead * ENGINEERING.metersPerUnit < ENGINEERING.turnoutMinimumLeadMeters ||
    chosen.lead < separation * angle || min != null && min < ENGINEERING.minimumRadius - ENGINEERING.radiusTolerance
  const error = design.circular || design.stops.some((id) => occupied.has(id)) ? 'branchCycle' :
    quote.error && quote.error !== 'curve' ? quote.error :
      invalid || quote.error === 'curve' ? 'turnoutGeometry' : !canAfford(game, cost) ? 'funds' : undefined
  return { ...quote, infrastructure: { ...quote.infrastructure, turnout: turnoutCost }, cost, turnout, error, demolition,
    radius: quote.totalRadius, stationMoveCost: movingCost, remaining: game.funds - cost,
    relocation: move?.game ? move : undefined }
}
