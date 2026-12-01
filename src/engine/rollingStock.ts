import { calendarDate, dateKey } from './calendar.ts'
import { priceScale } from './hkHistory.ts'
import { rollingStockDates } from './hkHistoryData.ts'
import { kmhToUnitsPerMinute } from './track.ts'
import type { GameState, Line, Station, TrackMethod, Train } from './types.ts'

export type ModelId = keyof typeof rollingStockDates
export type Formation = 4 | 6 | 8
export interface StockOrder {
  model: ModelId
  cars: Formation
}
export interface Vehicle extends StockOrder {
  acquired: number
  price: number
}

interface Model {
  name: string
  formations: readonly Formation[]
  capacityPerCar: number
  carMeters: number
  speedKmh: number
  acceleration: number
  braking: number
  capitalPerCar: number
  kWhPerCarKm: number
  maintenancePerCarMinute: number
  lifeYears: number
  track: readonly TrackMethod[]
  supply: '1500V DC'
}

const metroTrack = ['underground', 'elevated', 'atGrade'] as const
// Operational values and compatible platforms are scenario estimates.
export const stock: Record<ModelId, Model> = {
  m: { name: 'M-Train', formations: [4, 6, 8], capacityPerCar: 135, carMeters: 22, speedKmh: 80, acceleration: .76,
    braking: .89, capitalPerCar: 11_200_000, kWhPerCarKm: 3.2, maintenancePerCarMinute: 3, lifeYears: 45,
    track: metroTrack, supply: '1500V DC' },
  a: { name: 'A-Train', formations: [8], capacityPerCar: 147, carMeters: 23, speedKmh: 135, acceleration: .80,
    braking: .95, capitalPerCar: 13_600_000, kWhPerCarKm: 3.1, maintenancePerCarMinute: 2.6, lifeYears: 40,
    track: metroTrack, supply: '1500V DC' },
  k: { name: 'K-Train', formations: [6, 8], capacityPerCar: 155, carMeters: 22.5, speedKmh: 80, acceleration: .88,
    braking: 1, capitalPerCar: 11_900_000, kWhPerCarKm: 2.9, maintenancePerCarMinute: 2.4, lifeYears: 38,
    track: metroTrack, supply: '1500V DC' },
  c: { name: 'C-Train', formations: [4, 6, 8], capacityPerCar: 151, carMeters: 22.5, speedKmh: 80, acceleration: .91,
    braking: 1.03, capitalPerCar: 10_300_000, kWhPerCarKm: 2.7, maintenancePerCarMinute: 2.2, lifeYears: 40,
    track: metroTrack, supply: '1500V DC' },
  q: { name: 'Q-Train', formations: [8], capacityPerCar: 166, carMeters: 22.7, speedKmh: 80, acceleration: 1.02,
    braking: 1.1, capitalPerCar: 8_900_000, kWhPerCarKm: 2.5, maintenancePerCarMinute: 2, lifeYears: 40,
    track: metroTrack, supply: '1500V DC' },
}

type StockClock = Pick<GameState, 'minute' | 'calendarStart'>
export const stockAvailable = (clock: StockClock, id: ModelId) => dateKey(calendarDate(clock)) >= rollingStockDates[id].date
export const vehiclePrice = (clock: StockClock, order: StockOrder) => Math.round(stock[order.model].capitalPerCar * order.cars * priceScale(clock))
export const vehicleCapacity = (order: StockOrder) => order.cars * stock[order.model].capacityPerCar
export const vehicleSpeed = (order: StockOrder) => kmhToUnitsPerMinute(stock[order.model].speedKmh)

const platformMeters = (station: Station) => (station.method === 'atGrade' ? 145 : station.method === 'elevated' ? 170 : 190) +
  (station.level - 1) * 18

export function availableOrders(game: StockClock & Pick<GameState, 'stations'>, line: Line, stationIds: Set<string>) {
  const length = game.stations.reduce((min, station) => stationIds.has(station.id) ? Math.min(min, platformMeters(station)) : min, Infinity)
  const sections = line.track.concat(line.branches?.flatMap((branch) => branch.track) ?? [])
  return (Object.keys(stock) as ModelId[]).flatMap((model) => {
    const type = stock[model]
    if (!stockAvailable(game, model) || sections.some((section) =>
      section.pieces.some((piece) => !type.track.includes(piece.method ?? section.method ?? 'underground')))) return []
    return type.formations.filter((cars) => cars * type.carMeters <= length).map((cars) => ({ model, cars }))
  })
}

export function purchasedVehicle(game: StockClock, order: StockOrder) {
  return { ...order, acquired: game.minute, price: vehiclePrice(game, order) }
}

export function vehicleResale(clock: StockClock, train: Train, legacyPrice: number) {
  if (!train.vehicle) return legacyPrice
  const { acquired, model, price } = train.vehicle
  const fraction = (clock.minute - acquired) / (365.25 * 1440 * stock[model].lifeYears)
  return Math.round(price * Math.max(.08, .36 * (1 - fraction)))
}
