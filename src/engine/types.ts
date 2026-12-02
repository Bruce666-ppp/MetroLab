export type Point = { x: number; y: number }
export type Zone = 'residential' | 'office' | 'commercial' | 'industrial' | 'civic' | 'park' | 'waterfront'
export type Mode = 'career' | 'sandbox'
export type Direction = 1 | -1
export type Speed = 0 | 1 | 2 | 4 | 8 | 12 | 24
export type Layer = 'standard' | 'population' | 'employment' | 'demand' | 'coverage' | 'flow' | 'stationFlow' | 'unmet' |
  'congestion' | 'accessibility' | 'engineering' | 'activity' | 'od' | 'trains' | import('./borderAccounts.ts').BorderLayer
export type StationLevel = 1 | 2 | 3
export type TrackMethod = 'underground' | 'elevated' | 'atGrade'
export type TrackStructure = 'shallow' | 'deep' | 'mountain' | 'subsea' | 'portal'
export type BilingualName = { en: string; zh: string }
export const alternateModes = ['walk', 'bus', 'minibus', 'tram', 'ferry', 'car', 'regionalRail'] as const
export type AlternativeMode = typeof alternateModes[number]

export interface District {
  id: string
  center: Point
  radius: [number, number]
  angle: number
  zone: Zone
  residents: number
  jobs: number
  visitors: number
  opens: number
  label?: Point
  names?: BilingualName
  areaKm2?: number
}

export interface City {
  id: string
  width: number
  height: number
  districts: District[]
  river: (y: number) => { center: number; halfWidth: number }
  bridges: { y: number; tilt: number }[]
  tripSamples: Map<string, Point[]>
  hongKong?: typeof import('./hongKong.ts').hongKong
}

export interface Station {
  id: string
  number: number
  name: string
  names?: BilingualName
  position: Point
  district: string
  level: StationLevel
  interchange: boolean
  builtCost: number
  method?: TrackMethod
  namePinned?: boolean
}

export interface Line {
  id: string
  number: number
  name: string
  color: string
  stops: string[]
  circular: boolean
  headway: number
  releaseAt: number
  track: TrackSection[]
  automaticName?: boolean
  suspended?: boolean
  fare?: number
  builtCost?: number
  openEnds?: Partial<Record<'head' | 'tail', TrackSection>>
  branches?: LineBranch[]
  routeReleases?: Record<string, number>
  works?: ConstructionWorks
  operations?: import('./servicePlan.ts').LineOperations
  splitFrom?: { name: string; automaticName?: boolean; number: number; ordinal?: number; stops?: [string, string] }
}

export interface ArchivedLine {
  line: Pick<Line, 'id' | 'name' | 'number' | 'automaticName' | 'color' | 'splitFrom'>
  mergedAt: number
  into: string
}

export type LinePath = Pick<Line, 'stops' | 'track' | 'circular'>

export interface LineBranch {
  id: string
  junction: string
  direction: Direction
  stops: string[]
  track: TrackSection[]
  /** The existing, oriented trunk between the upstream stop and a non-station junction. */
  approach?: TrackSection
  builtCost: number
  works?: ConstructionWorks
}

export interface ConstructionWorks { start: number; end: number }

export interface TurnoutLocation {
  from: string
  to: string
  offset: number
}

export type TrackPiece = ({ kind: 'straight'; from: Point; to: Point }
  | { kind: 'arc'; from: Point; to: Point; center: Point; radius: number; sweep: number }) &
  { method?: TrackMethod; structure?: TrackStructure }

export interface RailReference {
  id: string
  direction: Direction
}

export interface TrackSection {
  from: string
  to: string
  controls: Point[]
  pieces: TrackPiece[]
  legacy?: true
  method?: TrackMethod
  builtCost?: number
  rails?: RailReference[]
}

export interface Leg {
  board: string
  alight: string
  lineId: string
  direction: Direction
  routeId?: string
}

export interface PassengerGroup {
  count: number
  started: number
  readyAt: number
  egress: number
  legs: Leg[]
  tickets?: { lineId: string; fare: number }[]
  fareMeter?: import('./fares.ts').FareMeter
  rider?: import('./fares.ts').FareRider
  experience?: import('./satisfaction.ts').TripExperience
  borderJourney?: import('./borderAccounts.ts').BorderJourney
  riddenLines?: string[]
  alternative?: AlternativeMode
  origin?: string
  entered?: boolean
  boardingDenied?: boolean
  reconsiderAfter?: number
}

export interface Train {
  id: string
  lineId: string
  number: number
  active: boolean
  capacity: number
  speed: number
  operatingCost: number
  at: number
  direction: Direction
  routeId?: string
  /** A designated direction survives stopping an individual circular service. */
  loopDirection?: Direction
  phase: 'dwell' | 'travel'
  remaining: number
  duration: number
  loads: PassengerGroup[]
  vehicle?: import('./rollingStock.ts').Vehicle
  reserve?: boolean
  parked?: boolean
  retiring?: boolean
  reassign?: { routeId?: string; direction: Direction }
}

export interface Totals {
  demand: number
  unmet: number
  arrived: number
  transfers: number
  travelMinutes: number
  satisfactionPoints: number
  fares: number
  subsidy: number
  rewards: number
  expenses: number
  energy: number
  crew: number
  vehicleMaintenance: number
  railMaintenance: number
  stationCosts: number
  construction: number
  fleetCapital: number
  stationCapital: number
  trackCapital: number
  demolitionCapital: number
  salvage: number
}

export interface HistoryPoint {
  minute: number
  arrivals: number
  coverage: number
  balance: number
}

export interface LineActivity {
  boarded: number
  peak: number
  load: number
  departures: number
  fares: number
  expenses: number
  arrivals?: number
  boardDenied?: number
  intervalMinutes?: number
  countedIntervals?: number
  terminalTimes?: Record<string, number>
  energy?: number
  crew?: number
  vehicleMaintenance?: number
  railMaintenance?: number
  stationCosts?: number
  localArrivals?: number
  crossBorderArrivals?: number
}

export interface HongKongOperations {
  lineActivity: Record<string, LineActivity>
  od: Record<string, number>
  alternatives: Record<AlternativeMode, number>
  segments?: Record<string, SegmentActivity>
  poorlyServed?: Record<string, number>
  waitMinutes?: number
  boardings?: number
  extent?: ServiceExtent
  satisfaction?: import('./satisfaction.ts').SatisfactionBook
  border?: import('./borderAccounts.ts').BorderReport
}

export interface ServiceExtent {
  population: number
  coveredPopulation: number
  coveredJobs: number
  fleet: number
}

export interface SegmentActivity { passengers: number; seats: number; peak: number }

export interface StationActivity {
  requested: number
  boarded: number
  alighted: number
  transferred?: number
  entered?: number
  exited?: number
  boardingDenied?: number
  entryDenied?: number
  peakBoarded?: number
}

export interface GameState {
  fareBook?: import('./fares.ts').FareBook
  projects?: import('./projects.ts').ProjectRecord[]
  borderNetwork?: import('./borderAccounts.ts').BorderNetwork
  borderChallenges?: Partial<Record<import('./borderChallenges.ts').BorderChallengeId, import('./borderChallenges.ts').BorderChallengeProgress>>
  version: number
  cityId: string
  mode: Mode
  minute: number
  calendarStart?: string
  funds: number
  nextId: number
  stations: Station[]
  lines: Line[]
  infrastructure?: Record<string, TrackSection>
  connections?: Record<string, TrackSection>
  archivedLines?: ArchivedLine[]
  trains: Train[]
  blockReleases?: Record<string, number>
  queues: Record<string, PassengerGroup[]>
  egress: PassengerGroup[]
  growth: Record<string, number>
  carry: Record<string, number>
  districtDemand: Record<string, number>
  stationActivity: Record<string, StationActivity>
  today: Totals
  lifetime: Totals
  history: HistoryPoint[]
  hourArrivals: number
  hourBalance: number
  milestones: string[]
  revision: number
  hongKong?: HongKongOperations
  operatingBook?: OperatingBook
}

export type ReportPeriod = 'day' | 'month' | 'quarter' | 'year'
export interface OperatingReport {
  from: number
  to: number
  totals: Totals
  lineBoardings: Record<string, number>
  stationBoardings: Record<string, number>
  segments: Record<string, SegmentActivity>
  alternatives: Record<AlternativeMode, number>
  waitMinutes: number
  boardings: number
  poorlyServed: number
  estimatedDays: number
  extent?: ServiceExtent
  lines?: Record<string, LineReport>
  stationTotals?: { entries: number; exits: number; denials: number }
  satisfaction?: import('./satisfaction.ts').SatisfactionBook
  border?: import('./borderAccounts.ts').BorderReport
}
export type LineReport = Pick<LineActivity, 'boarded' | 'fares' | 'expenses' | 'arrivals' | 'departures' | 'peak' | 'load' |
  'energy' | 'crew' | 'vehicleMaintenance' | 'railMaintenance' | 'stationCosts' | 'localArrivals' | 'crossBorderArrivals'>
export interface OperatingBook {
  periods: Partial<Record<ReportPeriod, OperatingReport>>
  previous?: Partial<Record<ReportPeriod, OperatingReport>>
  lastAdvance?: OperatingReport
  satisfactionDays?: { minute: number; count: number; score: number }[]
}

export interface LineDesign {
  name: string
  color: string
  stops: string[]
  circular: boolean
  scheduled?: boolean
  initialOperations?: 'manual'
  controls?: Record<string, Point[]>
  tangents?: Record<string, { start: Point; end: Point }>
  proposed?: Record<string, Point>
  autoInterchanges?: boolean
  automaticName?: boolean
  method?: TrackMethod
  methods?: Record<string, TrackMethod>
  stationMethods?: Record<string, TrackMethod>
  alignmentEnds?: Partial<Record<'head' | 'tail', Point[]>>
  reuse?: Record<string, RailReference[]>
  stationMoves?: Record<string, Point>
  stationNames?: Record<string, BilingualName>
}
