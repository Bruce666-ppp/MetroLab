import { calendarDate, calendarDayType, dateKey, DAY } from './calendar.ts'
import type { GameState } from './types.ts'

type Clock = Pick<GameState, 'minute' | 'calendarStart'>
export const borderGateways = [
  { id: 'loWu', point: { x: 858, y: 196 }, feeder: { x: 858.4, y: 344.7 }, zone: '271', minutes: 29 },
  { id: 'lokMaChau', point: { x: 501, y: 171 }, feeder: { x: 501, y: 326 }, zone: '260', minutes: 34 },
] as const
export type GatewayId = typeof borderGateways[number]['id']
export type PortId = 'loWuRail' | 'lokMaChauRoad' | 'lokMaChauRail'
export type BorderStatus = 'unopened' | 'suspended' | 'restricted' | 'open'

export interface BorderPort {
  id: PortId
  gateway: GatewayId
  status: BorderStatus
  opens: number
  closes: number
  passengers: number
  hourlyCapacity: number
  inspection: number
}
export const borderDates = {
  roadCargo: '1989-12-29',
  roadPassengers: '1991-08-08',
  roadShuttle: '1997-03-20',
  roadOvernight: '2003-01-27',
  individualVisits: '2003-08-20',
  spur: '2007-08-15',
  closure: '2020-02-04',
  spurReturn: '2023-01-08',
  fullReturn: '2023-02-06',
  multipleEntry: '2024-12-01',
  huanggang: '2026-10-12',
} as const
export const borderSources = {
  loWu: 'https://www.kcrc.com/en/about-kcrc/history.html',
  hours: 'https://www.mtr.com.hk/en/customer/services/to_from_lw_lmc.html',
  road: 'https://pnr.sz.gov.cn/attachment/1/1442/1442495/10537363.pdf#page=86',
  earlyVolumes: 'https://www.yearbook.gov.hk/1998/ewww/14/1406/middle-middle.htm',
  volumes2006: 'https://www.yearbook.gov.hk/2006/PDF/en/E13.pdf#page=20',
  students: 'https://www.immd.gov.hk/eng/press/press-releases/20110113.html',
  visits: 'https://www.hkeconomy.gov.hk/en/pdf/er_03q4_p.pdf#page=10',
  spur: 'https://www.info.gov.hk/gia/general/200708/13/P200708130162.htm',
  closure: 'https://www.immd.gov.hk/publications/a_report_2021/en/appendix9.html',
  spurReturn: 'https://www.info.gov.hk/gia/general/202301/05/P2023010500649.htm',
  fullReturn: 'https://www.info.gov.hk/gia/general/202302/03/P2023020300649.htm',
  volumes2019: 'https://www.immd.gov.hk/publications/a_report_2019/en/appendix7.html',
  volumes2024: 'https://www.immd.gov.hk/publications/a_report_2024/en/appendix7.html',
  population: 'https://www.sz.gov.cn/attachment/0/783/783620/8806513.pdf#page=20',
  population2024: 'https://tjj.sz.gov.cn/zwgk/zfxxgkml/tjsj/tjgb/content/post_12190509.html',
  multipleEntry: 'https://www.immd.gov.hk/publications/a_report_2024/sc/chapter2.html',
  huanggang: 'https://www.info.gov.hk/gia/general/202611/18/P2026111800264.htm',
} as const

// Daily two-way passenger journeys. Unobserved intervals use model interpolation.
type Anchors = readonly (readonly [number, number])[]
const szResidents: Anchors = [[1979, 314100], [1982, 351900], [1990, 1667400], [2000, 7008400],
  [2010, 10423973], [2020, 17560061], [2024, 17989500]]
const east: Anchors = [[1979, 19000], [1983, 37000], [1990, 85000], [1998, 165000], [2006, 254000],
  [2017, 81710000 / 365], [2018, 85120000 / 365], [2019, 78234223 / 365], [2024, 64216170 / 366]]
const road: Anchors = [[1991, 6000], [1998, 20000], [2006, 134300], [2017, 28690000 / 365], [2019, 24801949 / 365], [2024, 12057437 / 366]]
const spur: Anchors = [[2007, 38000], [2008, 51000], [2010, 28800000 / 365], [2017, 59460000 / 365], [2018, 56320000 / 365],
  [2019, 50156435 / 365], [2024, 55052912 / 366]]
const shareOfCorridor = .18
function interpolate(anchors: Anchors, year: number) {
  if (year <= anchors[0][0]) return anchors[0][1]
  const index = anchors.findIndex(([date]) => date >= year)
  if (index < 0) return anchors.at(-1)![1]
  const [start, low] = anchors[index - 1], [end, high] = anchors[index]
  return low * (high / low) ** ((year - start) / (end - start))
}

export const borderMinute = (clock: Clock) => ((clock.minute % DAY) + DAY) % DAY
export const portOpen = (port: BorderPort, minute: number) => port.passengers > 0 && minute >= port.opens && minute < port.closes

function computeProfile(clock: Clock) {
  const date = calendarDate(clock), label = dateKey(date), year = date.getUTCFullYear()
  const dayType = calendarDayType(clock, true)
  const inSars = label >= '2003-03-01' && label < '2003-07-01'
  const closed = label >= borderDates.closure && label < borderDates.fullReturn
  const restricted = label >= borderDates.spurReturn && closed
  const individual = label >= borderDates.individualVisits
  const newPort = label >= borderDates.huanggang
  const residentCount = Math.round(interpolate(szResidents, year))
  const tourism = (individual ? 1 : .31) * (inSars ? .38 : 1) * (label >= borderDates.multipleEntry ? 1.08 : 1)
  const mood = dayType === 'holiday' ? 1.27 : dayType === 'weekend' ? 1.13 : 1
  const baseline = (volumes: Anchors) => interpolate(volumes, closed ? 2019 : year) * shareOfCorridor * (inSars ? .61 : 1)
  const roadStatus: BorderStatus = label < borderDates.roadPassengers ? 'unopened' : closed ? 'suspended' : 'open'
  const spurStatus: BorderStatus = label < borderDates.spur ? 'unopened' : restricted ? 'restricted' : closed ? 'suspended' : 'open'
  const queueLimit = inSars ? .65 : 1
  const port = (id: PortId, gateway: GatewayId, status: BorderStatus, opens: number, closes: number, passengers: number,
    hourly: number, inspection: number): BorderPort => ({
    id, gateway, status, opens, closes, passengers: status === 'open' || status === 'restricted' ? passengers : 0,
    hourlyCapacity: status === 'open' || status === 'restricted' ? Math.round(hourly * queueLimit * shareOfCorridor) : 0, inspection,
  })
  const ports = [
    port('loWuRail', 'loWu', closed ? 'suspended' : 'open', label < '1998-10-15' ? 420 : 390,
      label < '1998-10-15' ? 1380 : label < '2001-12-01' ? 1410 : DAY,
      baseline(east) * mood, interpolate(east, year) / 17 * .73, year >= 2008 ? 8 : 16),
    port('lokMaChauRoad', 'lokMaChau', roadStatus, newPort && label === borderDates.huanggang ? 390 :
      label >= borderDates.roadOvernight ? 0 : 420, label >= borderDates.roadOvernight ? DAY : label < '1998-10-15' ? 1260 : 1320,
      newPort ? (dayType === 'weekday' ? 88000 : 142000) * shareOfCorridor : baseline(road) * (1 + (mood - 1) * .75),
      newPort ? 4700 : interpolate(road, year) / 14 * .84, newPort ? 7 : 14),
    port('lokMaChauRail', 'lokMaChau', spurStatus, label === borderDates.spur ? 960 : 390, 1350,
      baseline(spur) * mood * (restricted ? .26 : 1) * (label === borderDates.spur ? .38 : 1),
      restricted ? 2200 : interpolate(spur, year) / 16 * .76, restricted ? 20 : 9),
  ]
  return { year, label, dayType, ports, residentCount, tourism, individual, inSars, newPort,
    key: [year, Number(individual), tourism, ...ports.map((entry) => [entry.id, entry.status, entry.opens, entry.closes])].join(':') }
}
const profiles = new Map<string, ReturnType<typeof computeProfile>>()
export function borderProfile(clock: Clock) {
  const day = (clock.calendarStart ?? '') + ':' + Math.floor(clock.minute / DAY)
  const prior = profiles.get(day)
  if (prior) return prior
  const profile = computeProfile(clock)
  if (profiles.size >= 128) profiles.delete(profiles.keys().next().value!)
  profiles.set(day, profile)
  return profile
}
