import { calendarDayType, DAY } from './calendar.ts'
import type { DayType } from './calendar.ts'
import type { DemandWindow } from './hongKongDemand.ts'
import { stock } from './rollingStock.ts'
import type { Formation, ModelId, StockOrder } from './rollingStock.ts'
import type { Direction, GameState, Line, Train } from './types.ts'
import { serviceOpen } from './works.ts'

export interface OperatingSettings {
  model?: ModelId
  cars?: Formation
  fleet?: number
  reserve?: number
  headways?: Partial<Record<DemandWindow, number>>
  first?: number
  last?: number
  routeWeights?: Record<string, number>
}

export interface ServiceBand {
  target: number
  trains: number
  interval: number | null
  capacity: number
  demand: number
  trips: number
}

export interface DutyPlan {
  key: string
  routeId?: string
  direction: Direction
  cycle: number
  bands: Record<DemandWindow, ServiceBand>
}

export interface OperatingPlan extends StockOrder {
  duties: DutyPlan[]
  first: number
  last: number
  fleet: number
  reserves: number
  required: number
  purchase: number
  dailyOperating: number
  dailyRevenue: number
  constrained: boolean
}

export interface LineOperations {
  mode: 'auto' | 'manual'
  settings: OperatingSettings
  plan?: OperatingPlan
  reviewAt?: number
  reviewProfile?: string
  peakObserved?: number
}

export const firstService = 345
export const lastService = 30
export const terminalRecovery = 1.5
export const fleetLimit = 40
export const headwayLimits = { min: 1.5, max: 30 }
export const reviewDays = 28
export const dutyKey = (routeId?: string, reverse = false) => routeId ?? (reverse ? 'reverse' : 'main')
export const trainDutyKey = (line: Line, train: Train) => dutyKey(train.routeId, line.circular && (train.loopDirection ?? train.direction) === -1)
export const movingService = (line: Line, train: Train, minute: number) =>
  train.active && !train.parked && !train.reserve && serviceOpen(line, minute, train.routeId)
export const passengerFleet = (train: Train) => train.active && !train.reserve && !train.retiring && !train.reassign

const validNumber = (value: number | undefined, min: number, max: number, integer = true) =>
  value === undefined || Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value))

export function validOperatingSettings(settings: OperatingSettings) {
  const { model, cars, fleet, reserve, headways, first, last, routeWeights } = settings
  return (!model || Object.hasOwn(stock, model)) && (cars === undefined || [4, 6, 8].includes(cars)) &&
    validNumber(fleet, 1, fleetLimit) && validNumber(reserve, 0, fleetLimit - 1) &&
    (fleet === undefined || reserve === undefined || reserve < fleet) &&
    validNumber(first, 0, DAY - 1) && validNumber(last, 0, DAY - 1) && (first ?? firstService) !== (last ?? lastService) &&
    (!headways || Object.values(headways).every((interval) => validNumber(interval, headwayLimits.min, headwayLimits.max, false))) &&
    (!routeWeights || Object.values(routeWeights).every((weight) => validNumber(weight, 0, 100)))
}

type Clock = Pick<GameState, 'minute' | 'calendarStart'>
const serviceDays = new Map<string, DayType>()
function operatingDay(clock: Clock, prior: boolean) {
  const minute = prior ? clock.minute - DAY : clock.minute
  const key = (clock.calendarStart ?? '') + ':' + Math.floor(minute / DAY)
  const existing = serviceDays.get(key)
  if (existing) return existing
  const value = calendarDayType({ calendarStart: clock.calendarStart, minute }, true)
  if (serviceDays.size >= 64) serviceDays.delete(serviceDays.keys().next().value!)
  serviceDays.set(key, value)
  return value
}
export function runningBand(clock: Clock, plan: Pick<OperatingPlan, 'first' | 'last'>): DemandWindow | undefined {
  const minute = clock.minute % DAY
  if (plan.first < plan.last ? minute < plan.first || minute > plan.last : minute < plan.first && minute > plan.last) return
  if (minute < 360 || minute >= 1260) return 'night'
  if (operatingDay(clock, minute < plan.first && plan.last < plan.first) !== 'weekday') return 'weekend'
  if (minute >= 420 && minute < 600) return 'morning'
  if (minute >= 1020 && minute < 1200) return 'evening'
  return 'midday'
}

export function plannedBand(clock: Clock, line: Line, routeId?: string, direction: Direction = 1) {
  const plan = line.operations?.plan
  if (!plan) return
  const period = runningBand(clock, plan)
  return period ? plan.duties.find((duty) => duty.key === dutyKey(routeId, line.circular && direction < 0))?.bands[period] : undefined
}

export function servicePeriodKey(game: Clock & Pick<GameState, 'lines'>) {
  return game.lines.map(({ operations }) => operations?.plan ? runningBand(game, operations.plan) ?? 'closed' : '-').join('|')
}
