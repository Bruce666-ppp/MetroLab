import { citiesList } from './city.ts'
import { borderDirections, borderFilters, borderLayers, borderPurposes } from './borderAccounts.ts'
import type { BorderFilter } from './borderAccounts.ts'
import { challengeIds } from './borderChallenges.ts'
import { DAY, LEGACY_EPOCH } from './calendar.ts'
import { reviewFleet } from './fleetPlanning.ts'
import { headAnchor, legacyTrack, tailAnchor } from './alignment.ts'
import { blankTotals, HKD, trackMethods } from './economy.ts'
import { validFareBook } from './fares.ts'
import { distance } from './geometry.ts'
import { HONG_KONG } from './hongKong.ts'
import { pairsOf } from './network.ts'
import { workItems } from './projects.ts'
import { refreshBranches, resolveRails, synchronizeRails } from './rails.ts'
import { routeFor } from './services.ts'
import { blankOperations, SAVE_VERSION } from './simulation.ts'
import { emptyModes } from './reports.ts'
import { demandWindows } from './hongKongDemand.ts'
import { stock } from './rollingStock.ts'
import { dutyKey, fleetLimit, validOperatingSettings } from './servicePlan.ts'
import { pieceLength, pointOnPiece } from './track.ts'
import type { ConstructionWorks, GameState, Layer, Line, Point, TrackSection, Train } from './types.ts'

export const SAVE_KEY = 'metrolab.save'
export const SETTINGS_KEY = 'metrolab.settings'
export const layers: Layer[] = ['standard', 'population', 'employment', 'activity', 'demand', 'od', 'coverage', 'stationFlow',
  'flow', 'congestion', 'unmet', 'accessibility', 'trains', 'engineering', ...borderLayers]
export type Locale = 'en' | 'zh-HK'
export const graphicsQualities = ['low', 'medium', 'high', 'ultra'] as const
export type GraphicsQuality = typeof graphicsQualities[number]
export interface Settings {
  language: Locale
  layer: Layer
  guides: boolean
  view?: 'city' | 'plan'
  graphics?: GraphicsQuality
  monitor?: boolean
  borderFilter?: BorderFilter
}
export interface SaveSlot { savedAt: string; game: GameState; planning?: unknown }

type StorageIO = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function detectLanguage(browserLanguage?: string): Locale {
  return browserLanguage?.toLowerCase().split('-')[0] === 'zh' ? 'zh-HK' : 'en'
}

export function getSettings(storage: StorageIO, browserLanguage?: string): Settings {
  const defaults: Settings = { language: detectLanguage(browserLanguage), layer: 'standard', guides: true }
  try {
    const value = JSON.parse(storage.getItem(SETTINGS_KEY) ?? 'null')
    if (!value) return defaults
    return {
      language: value.language === 'en' ? 'en' : value.language === 'zh-HK' || value.language === 'zh-CN' ? 'zh-HK' : defaults.language,
      layer: layers.includes(value.layer) ? value.layer : defaults.layer,
      guides: typeof value.guides === 'boolean' ? value.guides : defaults.guides,
      ...(value.view === 'city' || value.view === 'plan' ? { view: value.view } : {}),
      ...(graphicsQualities.includes(value.graphics) ? { graphics: value.graphics as GraphicsQuality } : {}),
      ...(typeof value.monitor === 'boolean' ? { monitor: value.monitor } : {}),
      ...(borderFilters.includes(value.borderFilter) ? { borderFilter: value.borderFilter as BorderFilter } : {}),
    }
  } catch {
    return defaults
  }
}

export function saveSettings(storage: StorageIO, settings: Settings) {
  return write(storage, SETTINGS_KEY, settings)
}

function write(storage: StorageIO, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function saveGame(storage: StorageIO, game: GameState, at = new Date(), planning?: unknown) {
  const slot: SaveSlot = { savedAt: at.toISOString(), game, ...(planning === undefined ? {} : { planning }) }
  return write(storage, SAVE_KEY, slot) ? slot : undefined
}

const validPoint = (point: Point) => Number.isFinite(point?.x) && Number.isFinite(point?.y)
const validWorks = (works?: ConstructionWorks) => !works || Number.isFinite(works.start) && Number.isFinite(works.end) &&
  works.start >= 0 && works.end > works.start
const nonnegative = (value: number) => Number.isFinite(value) && value >= 0

function validReportState(game: GameState) {
  if (game.projects !== undefined && (!Array.isArray(game.projects) ||
      new Set(game.projects.map((record) => record?.id)).size !== game.projects.length ||
      !game.projects.every((record) => record && typeof record.id === 'string' && /^line-\d+$/.test(record.lineId) &&
        nonnegative(record.builtAt) && record.builtAt <= game.minute && record.opens >= record.builtAt &&
        Number.isFinite(record.ends) && record.ends > record.opens && record.capital &&
        nonnegative(record.capital.construction) && nonnegative(record.capital.fleet) &&
        workItems.every((item) => Number.isFinite(record.capital.covers?.[item])) &&
        (!record.forecastBasis || record.forecastBasis.cityId === game.cityId && record.forecastBasis.minute === record.builtAt &&
          Array.isArray(record.forecastBasis.lines) && Array.isArray(record.forecastBasis.stations) &&
          Array.isArray(record.forecastBasis.trains))))) return false
  if (game.borderNetwork !== undefined && (!game.borderNetwork || !Array.isArray(game.borderNetwork.waiting) ||
      !game.borderNetwork.waiting.every((row) => row && Number.isSafeInteger(row.count) && row.count > 0 &&
        ['loWuRail', 'lokMaChauRoad', 'lokMaChauRail'].includes(row.port) && borderDirections.includes(row.direction) &&
        borderPurposes.includes(row.purpose) && typeof row.zone === 'string' && nonnegative(row.requestedAt) &&
        nonnegative(row.readyAt) && row.readyAt >= row.requestedAt))) return false
  return game.borderChallenges === undefined || !!game.borderChallenges && Object.entries(game.borderChallenges).every(([id, row]) =>
    challengeIds.some((entry) => entry === id) && row && nonnegative(row.enrolledAt) &&
    (row.completedAt === undefined || nonnegative(row.completedAt) && row.completedAt >= row.enrolledAt))
}
const countBetween = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

function validOperations(line: Line) {
  if (line.operations === undefined) return true
  const { mode, settings, plan, reviewAt } = line.operations
  if ((mode !== 'auto' && mode !== 'manual') || !settings || Array.isArray(settings) || !validOperatingSettings(settings) ||
    (reviewAt !== undefined && !nonnegative(reviewAt))) return false
  if (!plan) return true
  return Object.hasOwn(stock, plan.model) && stock[plan.model].formations.includes(plan.cars) &&
    countBetween(plan.first, 0, DAY - 1) && countBetween(plan.last, 0, DAY - 1) && plan.first !== plan.last &&
    countBetween(plan.fleet, 0, fleetLimit) && countBetween(plan.reserves, 0, plan.fleet) &&
    [plan.purchase, plan.dailyOperating, plan.dailyRevenue, plan.required].every(nonnegative) &&
    Array.isArray(plan.duties) && new Set(plan.duties.map((duty) => duty.key)).size === plan.duties.length &&
    plan.duties.every((duty) => (duty.direction === 1 || line.circular && duty.direction === -1) &&
      (!duty.routeId || line.branches?.some((branch) => branch.id === duty.routeId)) &&
      duty.key === dutyKey(duty.routeId, duty.direction < 0) && duty.cycle > 0 && Number.isFinite(duty.cycle) &&
      demandWindows.every((period) => {
        const band = duty.bands?.[period]
        return band && countBetween(band.trains, 0, plan.fleet) && (band.interval === null ||
          Number.isFinite(band.interval) && band.interval > 0) &&
          [band.target, band.capacity, band.demand, band.trips].every(nonnegative)
      }))
}

function validVehicle(train: Train, line: Line) {
  const { vehicle, reassign } = train
  return (!vehicle || Object.hasOwn(stock, vehicle.model) && stock[vehicle.model].formations.includes(vehicle.cars) &&
    nonnegative(vehicle.acquired) && Number.isFinite(vehicle.price) && vehicle.price > 0) &&
    (!reassign || (reassign.direction === 1 || line.circular && reassign.direction === -1) &&
      (!reassign.routeId || line.branches?.some((branch) => branch.id === reassign.routeId)))
}

function validSection(section: TrackSection, from: string, to: string, start?: Point, end?: Point) {
  return section.from === from && section.to === to && Array.isArray(section.controls) && section.controls.every(validPoint) &&
    (!section.method || trackMethods.includes(section.method)) && Array.isArray(section.pieces) && section.pieces.length > 0 &&
    section.pieces.every((piece, i) => {
      if (!validPoint(piece?.from) || !validPoint(piece?.to) || (piece.method && !trackMethods.includes(piece.method)) ||
          i > 0 && distance(piece.from, section.pieces[i - 1].to) > 0.012) return false
      if (piece.kind === 'straight') return pieceLength(piece) > 0
      if (piece.kind !== 'arc' || !validPoint(piece.center) || !Number.isFinite(piece.radius) || !Number.isFinite(piece.sweep) ||
          piece.radius <= 0 || Math.abs(piece.sweep) > Math.PI * 2 || piece.sweep === 0) return false
      return Math.abs(distance(piece.from, piece.center) - piece.radius) < 1e-5 && distance(pointOnPiece(piece, 1 - 1e-8), piece.to) < 0.0002
    }) && (!start || distance(section.pieces[0].from, start) <= 0.012) &&
    (!end || distance(section.pieces.at(-1)!.to, end) <= 0.012)
}

function validGame(game: GameState, requireTrack: boolean) {
  if (!citiesList.some((city) => city.id === game.cityId) || !['career', 'sandbox'].includes(game.mode) ||
      !Number.isFinite(game.funds) || !Number.isFinite(game.minute) || game.minute < 0 ||
      !Number.isInteger(game.nextId) || game.nextId < 1 ||
      !Array.isArray(game.stations) || !Array.isArray(game.lines) || !Array.isArray(game.trains) ||
      !Array.isArray(game.egress) || !Array.isArray(game.history) || !Array.isArray(game.milestones) ||
      !game.today || !game.lifetime || !game.queues || !game.growth || !game.carry || !game.districtDemand ||
      !Number.isFinite(game.hourArrivals) || !Number.isFinite(game.hourBalance)) return false
  if (game.blockReleases && (Array.isArray(game.blockReleases) || !Object.entries(game.blockReleases).every(([id, release]) =>
    /^track-\d+:(1|-1)$/.test(id) && nonnegative(release)))) return false
  const stationIds = new Map(game.stations.map((station) => [station.id, station]))
  const knownLines = new Map(game.lines.map((line) => [line.id, line]))
  const hongKong = game.cityId === HONG_KONG
  return stationIds.size === game.stations.length && knownLines.size === game.lines.length &&
    game.stations.every((station) => Number.isFinite(station.position?.x) && Number.isFinite(station.position?.y) &&
      [1, 2, 3].includes(station.level) && typeof station.name === 'string' &&
      (!hongKong || typeof station.names?.en === 'string' && typeof station.names.zh === 'string' && trackMethods.includes(station.method!))) &&
    game.lines.every((line) => Array.isArray(line.stops) && (line.stops.length >= (line.circular ? 3 : 2) ||
      hongKong && !line.circular && Boolean(line.openEnds?.head || line.openEnds?.tail)) &&
      new Set(line.stops).size === line.stops.length && line.stops.every((id) => stationIds.has(id)) &&
      typeof line.name === 'string' && /^#[a-f\d]{6}$/i.test(line.color) && Number.isFinite(line.releaseAt) &&
      Number.isFinite(line.headway) && line.headway > 0 &&
      validWorks(line.works) &&
      validOperations(line) &&
      (!line.routeReleases || Object.values(line.routeReleases).every(Number.isFinite)) &&
      (line.branches === undefined || Array.isArray(line.branches) && (!line.branches.length || hongKong && !line.circular) &&
        new Set(line.branches.map((branch) => branch?.id)).size === line.branches.length && line.branches.every((branch) =>
          branch && /^branch-\d+$/.test(branch.id) && typeof branch.junction === 'string' &&
          validWorks(branch.works) &&
          (branch.direction === 1 || branch.direction === -1) && Number.isFinite(branch.builtCost) && branch.builtCost >= 0 &&
          Array.isArray(branch.stops) && branch.stops.length > 0 && branch.stops.every((id) => stationIds.has(id)))) &&
      (!hongKong || line.fare === undefined || Number.isInteger(line.fare) && line.fare >= HKD.minimumFare && line.fare <= HKD.maximumFare)) &&
    (!requireTrack || game.lines.every((line) => {
      const pairs = pairsOf(line.stops, line.circular)
      const head = line.openEnds?.head, tail = line.openEnds?.tail
      const first = line.stops[0], last = line.stops.at(-1)
      return (!(head || tail) || hongKong && !line.circular) &&
        (!head || validSection(head, headAnchor, first ?? tailAnchor, undefined, first ? stationIds.get(first)!.position : undefined)) &&
        (!tail || Boolean(last && validSection(tail, last, tailAnchor, stationIds.get(last)!.position))) &&
        Array.isArray(line.track) && line.track.length === pairs.length && line.track.every((section, index) => {
        const [from, to] = pairs[index]
        return validSection(section, from, to, stationIds.get(from)!.position, stationIds.get(to)!.position)
      }) && (line.branches?.every((branch) => Array.isArray(branch.track) && branch.track.length === branch.stops.length &&
        branch.track.every((section, index) => {
          const from = branch.stops[index - 1] ?? branch.junction, to = branch.stops[index]
          return validSection(section, from, to, stationIds.get(from)?.position, stationIds.get(to)!.position)
        })) ?? true)
    })) &&
    game.trains.every((train) => {
      const line = knownLines.get(train.lineId)
      const branch = train.routeId && line?.branches?.find((entry) => entry.id === train.routeId)
      return line && (!train.routeId || branch) && Number.isInteger(train.at) && train.at >= 0 &&
        line.stops.length >= 2 && train.at < line.stops.length + (branch ? branch.stops.length : 0) &&
        (train.direction === 1 || train.direction === -1) &&
        (train.loopDirection === undefined || line.circular && (train.loopDirection === 1 || train.loopDirection === -1)) &&
        train.capacity > 0 && Number.isFinite(train.capacity) && train.speed > 0 && Number.isFinite(train.speed) &&
        Array.isArray(train.loads) && Number.isFinite(train.duration) && Number.isFinite(train.remaining) && validVehicle(train, line)
    })
}

function restoreRails(game: GameState) {
  const infrastructure = game.infrastructure
  if (!infrastructure || Array.isArray(infrastructure) || !Object.entries(infrastructure).every(([id, section]) =>
    /^track-\d+$/.test(id) && typeof section?.from === 'string' && typeof section.to === 'string' && !section.rails &&
    validSection(section, section.from, section.to))) return false
  const restore = (section: TrackSection) => Array.isArray(section.rails) && section.rails.every((rail) =>
    typeof rail?.id === 'string' && (rail.direction === 1 || rail.direction === -1))
    ? resolveRails(infrastructure, section.rails, section.from, section.to) : undefined
  if (game.connections !== undefined) {
    if (!game.connections || typeof game.connections !== 'object' || Array.isArray(game.connections)) return false
    for (const [id, section] of Object.entries(game.connections)) {
      if (!section || !Object.hasOwn(infrastructure, id) || !section.rails?.some((rail) => rail?.id === id)) return false
      const link = restore(section)
      if (!link) return false
      game.connections[id] = link
    }
  }
  if (game.archivedLines !== undefined && (!Array.isArray(game.archivedLines) || game.archivedLines.some((entry) =>
    !entry?.line || typeof entry.line.id !== 'string' || typeof entry.line.name !== 'string' ||
    !Number.isFinite(entry.mergedAt) || typeof entry.into !== 'string'))) return false
  for (const line of game.lines) {
    const track = line.track.map(restore)
    if (track.some((section) => !section)) return false
    line.track = track as TrackSection[]
    for (const branch of line.branches ?? []) {
      const sections = branch.track.map(restore)
      if (sections.some((section) => !section)) return false
      branch.track = sections as TrackSection[]
    }
    for (const side of ['head', 'tail'] as const) {
      const section = line.openEnds?.[side]
      if (!section) continue
      const restored = restore(section)
      if (!restored) return false
      line.openEnds![side] = restored
    }
  }
  return refreshBranches(game) && validGame(game, true) && game.trains.every((train) => {
    const line = game.lines.find((entry) => entry.id === train.lineId)!
    return train.at < routeFor(line, train.routeId)!.stops.length
  })
}

export function loadGame(storage: StorageIO): SaveSlot | undefined {
  try {
    const raw = storage.getItem(SAVE_KEY)
    if (!raw) return undefined
    const slot = JSON.parse(raw)
    if (!slot?.game || !Number.isFinite(Date.parse(slot.savedAt))) return undefined
    if (slot.game.version === 1) {
      slot.game = {
        ...slot.game, version: 2, districtDemand: slot.game.districtDemand ?? {},
        hourBalance: slot.game.hourBalance ?? 0, hourArrivals: slot.game.hourArrivals ?? 0,
        today: { ...blankTotals(), ...slot.game.today }, lifetime: { ...blankTotals(), ...slot.game.lifetime },
      }
    }
    if (slot.game.version === 2 && validGame(slot.game, false)) {
      const game = slot.game as GameState
      game.lines = game.lines.map((line) => ({ ...line, track: legacyTrack(game.stations, line) }))
      game.version = 4
    }
    if (slot.game.version === 3) slot.game.version = 4
    if (![4, 5, 6, 7, 8, SAVE_VERSION].includes(slot.game.version) || !validGame(slot.game, true)) return undefined
    if (slot.game.fareBook !== undefined && !validFareBook(slot.game.fareBook, slot.game.minute)) return undefined
    if (!validReportState(slot.game)) return undefined
    if (slot.game.version < 7) slot.game.calendarStart ??= LEGACY_EPOCH
    if (slot.game.calendarStart !== undefined && (typeof slot.game.calendarStart !== 'string' ||
      !/^\d{4}-\d\d-\d\d$/.test(slot.game.calendarStart) || !Number.isFinite(Date.parse(slot.game.calendarStart)))) return undefined
    slot.game.stationActivity ??= {}
    {
      const game = slot.game as GameState
      game.today = { ...blankTotals(), ...game.today }
      game.lifetime = { ...blankTotals(), ...game.lifetime }
      if (game.operatingBook) {
        for (const report of [...Object.values(game.operatingBook.periods), ...Object.values(game.operatingBook.previous ?? {}),
          game.operatingBook.lastAdvance]) {
          if (report) report.totals = { ...blankTotals(), ...report.totals }
        }
      }
    }
    if (slot.game.cityId === HONG_KONG) {
      const game = slot.game as GameState
      game.hongKong ??= blankOperations()
      game.hongKong.alternatives = { ...emptyModes(), ...game.hongKong.alternatives }
      if (game.version === 4) {
        game.infrastructure = {}
        for (const line of game.lines) {
          for (const section of line.track) delete section.rails
          for (const section of Object.values(line.openEnds ?? {})) if (section) delete section.rails
        }
        synchronizeRails(game)
        for (const station of game.stations) if (game.lines.filter((line) => line.stops.includes(station.id)).length > 1) station.interchange = true
      } else if (!restoreRails(game)) return undefined
      if (game.version < 8) {
        const allocated = new Set(game.trains.map((train) => train.lineId))
        for (const line of game.lines) {
          line.operations ??= { mode: allocated.has(line.id) ? 'manual' : 'auto', settings: {} }
          reviewFleet(game, line)
        }
      }
    }
    slot.game.version = SAVE_VERSION
    return slot as SaveSlot
  } catch {
    return undefined
  }
}

export function clearGame(storage: StorageIO) {
  try {
    storage.removeItem(SAVE_KEY)
    return true
  } catch {
    return false
  }
}

export function readBrowserStorage(): StorageIO {
  try {
    return window.localStorage
  } catch {
    return {
      getItem: () => null,
      setItem: () => { throw new Error('Local storage unavailable') },
      removeItem: () => { throw new Error('Local storage unavailable') },
    }
  }
}
