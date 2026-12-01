import { calendarDate, calendarYear, dateKey, DAY } from './calendar.ts'
import { hongKong } from './hongKong.ts'
import { ageShares, census, councils, cpiB, events, external2021, industryShare, priceAnchors, territorialPopulation } from './hkHistoryData.ts'
import type { GameState } from './types.ts'

type Clock = Pick<GameState, 'minute' | 'calendarStart'>
type Row = readonly [number, number]
export type DevelopmentStage = 'founding' | 'newTowns' | 'airportEra' | 'regional'
const modernYear = 2021

function series(rows: readonly Row[], year: number, extrapolate = false) {
  let right = rows.findIndex(([at]) => at >= year)
  if (right < 0) return rows.at(-1)![1]
  if (right === 0) {
    if (!extrapolate || rows[0][0] === year) return rows[0][1]
    right = 1
  }
  const [a, av] = rows[right - 1], [b, bv] = rows[right]
  return Math.max(0, av + (bv - av) * (year - a) / (b - a))
}

// Link the published early CPI(B) series to the later CPI series at the join.
const costIndex: Row[] = [[1979, 57 / 1.104 * cpiB[0] / cpiB.at(-1)! * .89],
  ...cpiB.map((number, i): Row => [1980 + i, 57 / 1.104 * number / cpiB.at(-1)!]), ...priceAnchors]
export const priceScale = (clock?: Clock) => clock ? series(costIndex, calendarYear(clock)) / 137.1 : 1

const modernPopulation = new Array<number>(councils.length).fill(0)
const modernJobs = new Array<number>(councils.length).fill(0)
const zoneIndexes = new Map(hongKong.zones.map((zone, index) => [zone.id, index]))
const districtWeight = hongKong.zones.map(() => new Array<number>(9).fill(0))
for (const cell of hongKong.cells) {
  modernPopulation[cell.council] += cell.residents
  modernJobs[cell.council] += cell.jobs
  districtWeight[cell.zone][cell.council] += cell.residents + cell.jobs + 1
}
const zoneDistrict = districtWeight.map((weights) => weights.indexOf(Math.max(...weights)))
external2021.forEach((value, index) => { modernPopulation[9 + index] = value })
// Fixed place-of-work anchors can be compared only at district scale. Early
// distributions are constrained by the territory-wide employment transition.
const job2011 = [76788, 257340, 345307, 225436, 360444, 289093, 169176, 135663, 70540]
const job1981Share = [.74, .57, .61, .81, .72, 1.14, 1.04, .91, .88]
const censusByCouncil = councils.map((_, i) => [...census.map(([year, ...values]): Row => [year, values[i]]),
  [modernYear, modernPopulation[i]] as const])

export const gateways = [
  { id: 'shaTin', proxy: '271', council: 9, extraMinutes: 17, group: 'east' },
  { id: 'tuenMun', proxy: '260', council: 10, extraMinutes: 36, group: 'west' },
  { id: 'taiPo', proxy: '271', council: 11, extraMinutes: 28, group: 'east' },
  { id: 'tseungKwanO', proxy: '297', council: 12, extraMinutes: 19, group: 'east' },
  { id: 'tinShuiWai', proxy: '260', council: 13, extraMinutes: 39, group: 'west' },
  { id: 'airport', proxy: '251S', council: -1, extraMinutes: 30, group: 'west' },
  { id: 'disney', proxy: '251S', council: -1, extraMinutes: 36, group: 'west' },
  { id: 'boundary', proxy: '251S', council: -1, extraMinutes: 25, group: 'west' },
] as const

export interface HistoricalActivity {
  residents: number; jobs: number; students: number; shops: number; health: number; leisure: number; visitors: number
}
export interface HistoricalProfile {
  key: string; year: number; stage: DevelopmentStage; airportWest: boolean; electrified: boolean
  zones: HistoricalActivity[]; gateway: HistoricalActivity[]; population: number; territory: number; prices: number
  age: { child: number; workingAge: number; senior: number }
  eastRoad: boolean; westRoad: boolean; expressBoundary: boolean; activeTravel: number; labour: number
}
const profiles = new Map<string, HistoricalProfile>()
const children: Row[] = ageShares.map(([year, child]) => [year, child])
const seniors: Row[] = ageShares.map(([year, , senior]) => [year, senior])
const territory2021 = series(territorialPopulation, modernYear)
let lastProfile: { day: number; start: string | undefined; profile: HistoricalProfile } | undefined

export function historicEvents(clock: Clock) {
  const date = dateKey(calendarDate(clock))
  return events.filter((event) => event.date <= date)
}

const development = (year: number, open: number, ramp: number) => Math.max(0, Math.min(1, (year - open) / ramp))

export function historicalProfile(clock: Clock): HistoricalProfile {
  const day = Math.floor(clock.minute / DAY)
  if (lastProfile?.day === day && lastProfile.start === clock.calendarStart) return lastProfile.profile
  const date = calendarDate(clock)
  const year = date.getUTCFullYear(), label = dateKey(date)
  const inSars = label >= '2003-03-01' && label < '2003-07-01'
  const borderClosed = label >= '2020-02-04' && label < '2023-02-06'
  const airportWest = label >= '1998-07-06'
  const electrified = label >= '1983-07-15'
  const eventsSeen = events.reduce((count, event) => count + Number(event.date <= label), 0)
  const key = year + ':' + eventsSeen + ':' + Number(inSars)
  const cached = profiles.get(key)
  if (cached) {
    lastProfile = { day, start: clock.calendarStart, profile: cached }
    return cached
  }
  const territory = series(territorialPopulation, year)
  const child = series(children, year), senior = series(seniors, year)
  const industry = series(industryShare, year)
  const populationTrend = year > modernYear ? territory / territory2021 : 1
  const populations = censusByCouncil.map((row) => series(row, year, true) * populationTrend)
  const labour = year === 2009 ? .973 : 1
  const jobs = modernJobs.map((value, i) => i < 9 ? series([[1981, value * job1981Share[i]], [2011, job2011[i]], [2021, value]], year) : 0)
  const residential = new Array<number>(9).fill(0), employment = new Array<number>(9).fill(0)
  const weights = hongKong.zones.map((zone, index) => {
    const council = zoneDistrict[index]
    const developed = zone.id === '251S' ? .03 + .12 * Number(label >= '2003-06-30') + .85 * development(year, 1997, 22) :
      zone.id === '217' ? .18 + .82 * development(year, 1990, 20) :
      zone.id === '134S' ? .9 + .1 * Number(label >= '1997-07-31') :
      zone.id === '121S' ? .9 + .1 * Number(label >= '1998-06-30') :
      zone.id === '286' ? .03 + .06 * Number(label >= '2013-06-01') + .91 * development(year, 2012, 9) : 1
    const industryBias = council === 5 || council === 6 ? 1 + (industry - .055) * .85 :
      council === 2 || council === 1 ? 1 - (industry - .055) * .42 : 1
    const homes = zone.residents * developed
    const work = zone.jobs * (zone.id === '286' && !airportWest ? .38 : developed) *
      (zone.jobs > zone.residents ? industryBias : 1)
    residential[council] += homes
    employment[council] += work
    return { council, homes, work, developed }
  })
  const zones = hongKong.zones.map((zone, index): HistoricalActivity => {
    const { council, homes, work, developed } = weights[index]
    const residents = homes * populations[council] / (residential[council] || 1)
    const localJobs = work * jobs[council] * labour / (employment[council] || 1)
    return { residents, jobs: localJobs, students: zone.students * (.5 + .5 * (residents / Math.max(1, zone.residents))) * developed,
      shops: zone.shops * developed, health: zone.health * developed, leisure: zone.leisure * developed,
      visitors: zone.leisure * developed + (zone.id === '286' ? !airportWest ? 26000 : label >= '2013-06-01' ? 2800 : 0 : 0) }
  })
  const expressBoundary = label >= '2018-09-23'
  const disney = label >= '2005-09-12' ? 1 : 0
  const boundary = borderClosed ? .035 : expressBoundary ? 1 : .44
  const gateway = gateways.map(({ id, council }): HistoricalActivity => {
    if (id === 'airport') return { residents: 0, jobs: airportWest ? 16000 : 0,
      students: 0, shops: 0, health: 0, leisure: 0, visitors: airportWest ? 36000 : 0 }
    if (id === 'disney') return { residents: 0, jobs: 4500 * disney,
      students: 0, shops: 2400 * disney, health: 0, leisure: 13000 * disney, visitors: 13000 * disney }
    if (id === 'boundary') return { residents: 33000 * boundary, jobs: 16000 * boundary,
      students: 3800 * boundary, shops: 12000 * boundary, health: 0, leisure: 9000 * boundary, visitors: 58000 * boundary }
    const residents = populations[council] * (id === 'tseungKwanO' ? .88 * development(year, 1988, 21) :
      id === 'tinShuiWai' ? .46 * development(year, 1992, 15) : 1)
    const hospital = id === 'shaTin' && label >= '1984-04-30'
    const university = id === 'tseungKwanO' && label >= '1991-10-10'
    return { residents, jobs: residents * .22 * labour + (hospital ? 2600 : 0) + (university ? 1700 : 0),
      students: residents * .13 + (university ? 6200 : 0), shops: residents * .2,
      health: residents * .05 + (hospital ? 3900 : 0), leisure: residents * .12, visitors: residents * .08 }
  })
  const stage = year < 1988 ? 'founding' : !airportWest ? 'newTowns' : year < 2013 ? 'airportEra' : 'regional'
  const profile: HistoricalProfile = { key, year, stage, airportWest, electrified, zones, gateway,
    population: populations.slice(0, 9).reduce((sum, residents) => sum + residents, 0), territory, prices: priceScale(clock),
    age: { child, senior, workingAge: 1 - child - senior }, labour, activeTravel: inSars ? .9 : 1,
    eastRoad: label >= '1989-09-21', westRoad: label >= '1997-04-30', expressBoundary }
  if (profiles.size >= 8) profiles.delete(profiles.keys().next().value!)
  profiles.set(key, profile)
  lastProfile = { day, start: clock.calendarStart, profile }
  return profile
}

export function historicalZone(profile: HistoricalProfile, id: string) {
  const index = zoneIndexes.get(id)
  return index === undefined ? undefined : profile.zones[index]
}
