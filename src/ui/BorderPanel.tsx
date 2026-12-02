import { useState } from 'react'
import { Globe2, MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { borderDirections, borderTotals } from '../engine/borderAccounts.ts'
import type { BorderReport } from '../engine/borderAccounts.ts'
import { borderChallenges } from '../engine/borderChallenges.ts'
import type { BorderChallengeId } from '../engine/borderChallenges.ts'
import { borderConnections, borderEstimate } from '../engine/borderDemand.ts'
import { borderGateways, borderMinute, borderProfile, borderSources, portOpen } from '../engine/borderHistory.ts'
import type { GatewayId, PortId } from '../engine/borderHistory.ts'
import { addCalendarMonths, calendarYear } from '../engine/calendar.ts'
import { hongKong } from '../engine/hongKong.ts'
import type { DistrictAccess } from '../engine/network.ts'
import { operatingReport, reportPeriods } from '../engine/reports.ts'
import { satisfactionScore } from '../engine/satisfaction.ts'
import type { GameState, ReportPeriod } from '../engine/types.ts'
import { dateLabel, gameMoney, lineLabel, number, percent, timeLabel } from './format.ts'

const ids = ['loWuRail', 'lokMaChauRoad', 'lokMaChauRail'] as const
const highest = (values: Record<string, number>) => Object.entries(values).filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a)[0]?.[0]
function areaName(id: string, t: TFunction, locale: string) {
  const zone = hongKong.zones.find((entry) => entry.id === id)
  return zone ? zone.names[locale === 'zh-HK' ? 'zh' : 'en'] : t('calendar.gateway.' + id.slice(1), { defaultValue: id })
}
function portName(id: string, game: GameState, t: TFunction) {
  return t('border.port.' + (id === 'lokMaChauRoad' && borderProfile(game).newPort ? 'huanggang' : id))
}
function nameOfLine(game: GameState, id: string, t: TFunction) {
  const line = game.lines.find((entry) => entry.id === id)
  const archived = game.archivedLines?.find((entry) => entry.line.id === id)?.line
  return line ? lineLabel(line, t, false, game) : archived ? archived.name || t('line.defaultName', { number: archived.number }) : id
}
function Rows({ values }: { values: [string, string][] }) {
  return <dl className="project-rows">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
const numberOfOtherModes = (totals: ReturnType<typeof borderTotals>) =>
  Object.entries(totals.modes).reduce((sum, [mode, count]) => mode === 'rail' ? sum : sum + count, 0)

function Destinations({ report, game }: { report?: BorderReport; game: GameState }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  return <details className="section-methods"><summary>{t('border.destinations')}</summary>
    <div className="border-direction-list">{borderDirections.map((direction) => {
      const rows = Object.entries(borderTotals(report, 'all', undefined, direction).zones).filter(([, count]) => count > 0)
        .sort(([, a], [, b]) => b - a).slice(0, 5)
      return <section key={direction}>
        <h4>{t('border.direction.' + direction)}</h4>
        <Rows values={rows.map(([id, count]) => [areaName(id, t, locale), number(count, locale, 0)])}/>
        {!rows.length && <p className="small-hint">{t('border.noJourneys')}</p>}
      </section>
    })}</div>
    {Object.values(borderTotals(report).purposes).some(Boolean) && <>
      <h4>{t('border.groups')}</h4>
      <Rows values={Object.entries(borderTotals(report).purposes).sort(([, a], [, b]) => b - a)
        .map(([id, count]) => [t('border.purpose.' + id), number(count, locale, 0)])}/>
    </>}
    <p className="small-hint">{t('border.era', { year: calendarYear(game) })}</p>
  </details>
}

export function GatewayPanel({ game, id, active, back, focus }: {
  game: GameState; id: GatewayId; active: Record<string, DistrictAccess>; back: () => void; focus: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const people = (count: number) => number(count, locale, 0)
  const profile = borderProfile(game)
  const ports = profile.ports.filter((port) => port.gateway === id)
  const report = Object.fromEntries(ports.map((port) => [port.id, game.hongKong?.border?.[port.id]]))
  const estimates = borderEstimate(game, id)
  const future = borderEstimate({ ...game, minute: addCalendarMonths(game, 12) }, id)
  const totals = borderTotals(report)
  const planned = borderConnections(game.stations, active).get(id) ?? []
  const time = (minute: number) => minute === 1440 ? '24:00' : timeLabel(minute)
  return <section className="detail-panel" data-testid="gateway-panel">
    <button type="button" className="quiet-button" onClick={back}>{t('common.back')}</button>
    <div className="detail-heading"><span className="detail-icon"><Globe2 size={21}/></span><div>
      <p className="section-label">{t('border.title')}</p><h2>{t('border.gateway.' + id)}</h2>
    </div></div>
    <p className="small-hint">{t('border.proxy', { feeder: t('border.feeder.' + id) })}</p>
    <button type="button" className="action-button" onClick={focus}><MapPin size={16}/>{t('border.focusFeeder')}</button>
    <Rows values={[
      [t('border.historyYear'), people(profile.year)],
      [t('border.expectedIn'), people(estimates.inbound)], [t('border.expectedOut'), people(estimates.outbound)],
      [t('border.clearances'), people(totals.crossed)],
      [t('border.rail'), people(totals.rail)], [t('border.otherModes'), people(numberOfOtherModes(totals))],
      [t('border.feederStations'), people(planned.length)],
      [t('border.busyHours'), estimates.inbound ? time(estimates.inboundPeak * 60) + ' / ' + time(estimates.outboundPeak * 60) : '—'],
      [t('border.future'), people(future.inbound + future.outbound)], [t('border.unmet'), people(totals.lost)],
      [t('border.wait'), totals.crossed ? t('common.minutes', { value: number(totals.waitMinutes / totals.crossed, locale) }) : '—'],
    ]}/>
    <h3>{t('border.facilities')}</h3>
    <ul className="border-ports">{ports.map((port) => <li key={port.id} data-testid="gateway-facility" data-status={port.status}>
      <strong>{portName(port.id, game, t)}</strong>
      <span>{t('border.status.' + (port.status === 'open' && !portOpen(port, borderMinute(game)) ? 'offHours' : port.status))}</span>
      {port.hourlyCapacity > 0 && <small>{time(port.opens)}–{time(port.closes)} · {t('border.hourly', { value: people(port.hourlyCapacity) })}</small>}
    </li>)}</ul>
    <Destinations game={game} report={report}/>
    <p className="small-hint"><a href={id === 'loWu' ? borderSources.loWu : borderSources.road} target="_blank" rel="noreferrer">
      {t('calendar.eventSource')}</a></p>
  </section>
}

export function BorderAnalytics({ game, find, track }: {
  game: GameState; find: (id: GatewayId) => void; track: (id: BorderChallengeId, tracking: boolean) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return <details className="section-methods border-analysis" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('border.analytics')}</summary>
    {open && <BorderStatistics game={game} find={find} track={track}/>}
  </details>
}

function BorderStatistics({ game, find, track }: Parameters<typeof BorderAnalytics>[0]) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [period, setPeriod] = useState<ReportPeriod>('day')
  const [scope, setScope] = useState('all')
  const report = operatingReport(game, period)
  const row = borderTotals(report.border)
  const people = (count: number) => number(count, locale, 0)
  const score = satisfactionScore(report.satisfaction?.border)
  const highestPort = highest(Object.fromEntries(ids.map((id) => [id, borderTotals(report.border, 'all', id).crossed])))
  const topLine = highest(row.lines)
  const topZone = highest(row.zones)
  const challenges = borderChallenges(game, period === 'month' ? report : operatingReport(game, 'month'))
  return <div data-testid="border-analytics">
    <div className="operation-inputs">
      <label className="select-field">{t('satisfaction.period')}
        <select value={period} onChange={(event) => setPeriod(event.target.value as ReportPeriod)}>
          {reportPeriods.map((item) => <option key={item} value={item}>{t('calendar.periods.' + item)}</option>)}
        </select>
      </label>
      <label className="select-field">{t('satisfaction.scope')}
        <select value={scope} onChange={(event) => setScope(event.target.value)}>
          {['all', 'local', 'border'].map((key) => <option key={key} value={key}>{t('border.scope.' + key)}</option>)}
        </select>
      </label>
    </div>
    {scope !== 'local' && <>
      <Rows values={[
        [t('border.inbound'), people(borderTotals(report.border, 'all', undefined, 'inbound').requested)],
        [t('border.outbound'), people(borderTotals(report.border, 'all', undefined, 'outbound').requested)],
        [t('border.clearances'), people(row.crossed)], [t('border.rail'), people(row.rail)],
        [t('border.otherModes'), people(numberOfOtherModes(row))],
        [t('border.share'), row.crossed ? percent(Math.min(1, row.rail / row.crossed), locale) : '—'],
        [t('forecast.averageFare'), row.rail ? t('fare.hkd', { value: number(row.fares / row.rail, locale, 2) }) : '—'],
        [t('project.fares'), gameMoney(game, row.fares, locale, false)],
        [t('border.busiestPort'), highestPort ? portName(highestPort as PortId, game, t) : '—'],
        [t('border.busiestLine'), topLine ? nameOfLine(game, topLine, t) : '—'],
        [t('border.topDestination'), topZone ? areaName(topZone, t, locale) : '—'],
        [t('forecast.satisfaction'), score === undefined ? t('satisfaction.insufficient') : t('satisfaction.score', { score: number(score, locale) })],
        [t('border.unmet'), people(row.lost)], [t('border.diverted'), people(row.diverted)],
      ]}/>
      <Destinations game={game} report={report.border}/>
    </>}
    {scope !== 'border' && <Rows values={[
      [t('border.localTrips'), people(Math.max(0, report.totals.arrived - row.rail))],
      [t('border.localFares'), gameMoney(game, Math.max(0, report.totals.fares - row.fares), locale, false)],
      ...(scope === 'all' ? [[t('border.totalTrips'), people(report.totals.arrived)] as [string, string]] : []),
    ]}/>}
    <div className="detail-actions">{borderGateways.map((gate) =>
      <button type="button" key={gate.id} className="quiet-button" onClick={() => find(gate.id)}><MapPin size={14}/>{t('border.gateway.' + gate.id)}</button>)}</div>
    <details className="section-methods"><summary>{t('border.challenges')}</summary>
      {challenges.map(({ id, value, target, unit, progress }) => {
        const display = (amount: number) => !Number.isFinite(amount) ? '—' : unit === 'share' ? percent(amount, locale) :
          unit === 'minutes' ? t('common.minutes', { value: number(amount, locale) }) : t('satisfaction.score', { score: number(amount, locale) })
        return <section key={id} className="border-challenge" data-testid="border-challenge">
          <h4>{t('border.challenge.' + id)}</h4><p className="small-hint">{t('border.goal.' + id)}</p>
          <p>{t('border.target', { current: display(value), target: display(target) })}</p>
          {progress?.completedAt ? <p>{t('border.completed', { date: dateLabel({ ...game, minute: progress.completedAt }, locale) })}</p> :
            <button type="button" className="quiet-button" onClick={() => track(id, !progress)}>{t(progress ? 'border.untrack' : 'border.track')}</button>}
        </section>
      })}
      {!challenges.length && <p className="small-hint">{t('border.noChallenges')}</p>}
    </details>
  </div>
}
