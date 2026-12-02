import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { borderTotals } from '../engine/borderAccounts.ts'
import { DAY } from '../engine/calendar.ts'
import type { CalendarProgress } from '../engine/calendarAdvance.ts'
import { historicEvents } from '../engine/hkHistory.ts'
import { hongKong } from '../engine/hongKong.ts'
import { operatingReport, previousOperatingReport, reportPeriods } from '../engine/reports.ts'
import { trackLength } from '../engine/track.ts'
import { alternateModes } from '../engine/types.ts'
import type { GameState, OperatingReport, Point, ReportPeriod } from '../engine/types.ts'
import { Dialog } from './Dialogs.tsx'
import { dateLabel, gameMoney, lineLabel, number, percent, stationLabel } from './format.ts'

export function AdvanceDialog({ game, progress, cancel }: { game: GameState; progress: CalendarProgress; cancel: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  return <Dialog title={t('calendar.advanceTitle')} close={cancel}>
    <p className="dialog-copy">{t('calendar.simulatingTo', { date: dateLabel({ ...game, minute: progress.target }, locale) })}</p>
    <progress className="work-progress" value={progress.fraction} max={1} aria-label={t('calendar.progress')}/>
    <p data-testid="calendar-progress" className="dialog-copy">{dateLabel({ ...game, minute: progress.minute }, locale)} · {percent(progress.fraction, locale)}</p>
    <div className="dialog-actions"><button type="button" className="action-button" onClick={cancel}>{t('common.cancel')}</button></div>
  </Dialog>
}

function winner<T>(rows: Record<string, T>, score: (entry: T) => number) {
  return Object.entries(rows).reduce<[string, T] | undefined>((best, entry) =>
    score(entry[1]) > (best ? score(best[1]) : 0) ? entry : best, undefined)
}

function ReportRows({ game, report, previous }: { game: GameState; report: OperatingReport; previous?: OperatingReport }) {
  const { t, i18n } = useTranslation()
  const [filter, setFilter] = useState('')
  const locale = i18n.resolvedLanguage ?? 'en'
  const totals = report.totals
  const busyLine = winner(report.lineBoardings, (value) => value)
  const busyStation = winner(report.stationBoardings, (value) => value)
  const crowded = winner(report.segments, (value) => value.seats ? value.passengers / value.seats : 0)
  const line = busyLine && game.lines.find((entry) => entry.id === busyLine[0])
  const archived = busyLine && game.archivedLines?.find((entry) => entry.line.id === busyLine[0])?.line
  const station = busyStation && game.stations.find((entry) => entry.id === busyStation[0])
  const section = crowded && game.infrastructure?.[crowded[0]]
  const endName = (id: string) => {
    const stop = game.stations.find((entry) => entry.id === id)
    return stop ? stationLabel(game, stop, t) : t('calendar.trackNode')
  }
  const days = Math.max(1, (report.to - report.from) / DAY)
  const money = (amount: number) => gameMoney(game, amount, locale, false)
  const people = (amount: number) => number(Math.round(amount), locale, 0)
  const minutes = (amount: number) => t('common.minutes', { value: number(amount, locale, 1) })
  const distances = Object.entries(report.segments).map(([id, activity]) => {
    const section = game.infrastructure?.[id]
    return { activity, length: section ? trackLength(section.pieces) : 0 }
  })
  const seats = distances.reduce((sum, { activity, length }) => sum + activity.seats * length, 0)
  const usage = distances.reduce((sum, { activity, length }) => sum + activity.passengers * length, 0)
  const extent = report.extent
  const balance = (row: OperatingReport) => row.totals.fares + row.totals.subsidy - row.totals.expenses
  const label = (id: string) => {
    const current = game.lines.find((entry) => entry.id === id)
    const archived = game.archivedLines?.find((entry) => entry.line.id === id)?.line
    return current ? lineLabel(current, t, false, game) : archived ? archived.name ||
      t('line.defaultName', { number: archived.number }) : id
  }
  const lines = Object.entries(report.lines ?? {}).sort(([, a], [, b]) => b.boarded - a.boarded)
  const capital = totals.construction - totals.fleetCapital - totals.trackCapital - totals.stationCapital - totals.demolitionCapital
  const unclassified = totals.expenses - totals.energy - totals.crew - totals.vehicleMaintenance - totals.railMaintenance - totals.stationCosts
  const rows = [
    ['metric.population', extent ? people(extent.population) : '—'],
    ['calendar.journeys', people(totals.arrived)],
    ['calendar.averageDaily', people(totals.arrived / days)],
    ['calendar.peakPopulation', extent ? people(extent.coveredPopulation) : '—'],
    ['calendar.peakJobs', extent ? people(extent.coveredJobs) : '—'],
    ['calendar.peakFleet', extent ? people(extent.fleet) : '—'],
    ['hk.railShare', totals.demand ? percent(totals.arrived / totals.demand, locale) : '—'],
    ['calendar.busiestLine', line ? lineLabel(line, t, false, game) : archived ?
      archived.name || t('line.defaultName', { number: archived.number }) : busyLine?.[0] ?? '—'],
    ['calendar.busiestStation', station ? stationLabel(game, station, t) : busyStation?.[0] ?? '—'],
    ['calendar.crowdedSection', section && crowded ? t('line.corridorName', { from: endName(section.from), to: endName(section.to) }) +
      ' · ' + percent(crowded[1].passengers / crowded[1].seats, locale) : '—'],
    ['hk.averageWait', report.boardings ? minutes(report.waitMinutes / report.boardings) : '—'],
    ['calendar.averageJourney', totals.arrived ? minutes(totals.travelMinutes / totals.arrived) : '—'],
    ['analysis.fares', money(totals.fares)], ['analysis.expenses', money(totals.expenses)],
    ['analysis.capital', money(totals.construction)], ['calendar.operatingBalance', money(balance(report))],
    ['calendar.capacityUsed', seats ? percent(usage / seats, locale) : '—'],
    ['metric.unmet', people(totals.unmet)], ['calendar.poorlyServed', people(report.poorlyServed)],
    ['station.boarded', people(report.boardings)], ['hk.transfers', people(totals.transfers)],
    ['station.entered', report.stationTotals ? people(report.stationTotals.entries) : '—'],
    ['station.exited', report.stationTotals ? people(report.stationTotals.exits) : '—'],
    ['station.boardingDenied', report.stationTotals ? people(report.stationTotals.denials) : '—'],
  ]
  if (report.border) {
    const border = borderTotals(report.border)
    rows.push(['border.clearances', people(border.crossed)], ['border.rail', people(border.rail)],
      ['border.fares', money(border.fares)], ['border.unmet', people(border.lost)])
  }
  const accounts: [string, number][] = [
    ['operations.purchase', totals.fleetCapital], ['calendar.trackCapital', totals.trackCapital],
    ['calendar.stationCapital', totals.stationCapital], ['calendar.demolitionCapital', totals.demolitionCapital],
    ['calendar.energy', totals.energy], ['calendar.crew', totals.crew], ['calendar.vehicleMaintenance', totals.vehicleMaintenance],
    ['calendar.trackMaintenance', totals.railMaintenance], ['calendar.stationCosts', totals.stationCosts],
    ...(capital ? [['calendar.legacyCapital', capital] as [string, number]] : []),
    ...(unclassified ? [['calendar.legacyExpenses', unclassified] as [string, number]] : []),
  ]
  return <div data-testid="operating-report" data-arrivals={totals.arrived} data-expenses={totals.expenses} data-days={days}>
    <p className="small-hint">{dateLabel({ ...game, minute: report.from }, locale)} – {dateLabel({ ...game, minute: report.to }, locale)}</p>
    <dl className="report-rows">{rows.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>
    {report.estimatedDays > 0 && <p className="small-hint">{t('calendar.sampled', { count: report.estimatedDays })}</p>}
    {game.hongKong && <details className="section-methods">
      <summary>{t('calendar.accounts')}</summary>
      <dl className="report-rows">{accounts.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{money(value)}</dd></div>)}</dl>
    </details>}
    {previous && <details className="section-methods">
      <summary>{t('calendar.previous')}</summary>
      <p className="small-hint">{dateLabel({ ...game, minute: previous.from }, locale)} – {dateLabel({ ...game, minute: previous.to }, locale)}</p>
      <dl className="report-rows">
        <div><dt>{t('calendar.averageDaily')}</dt><dd>{people(previous.totals.arrived / Math.max(1, (previous.to - previous.from) / DAY))}</dd></div>
        <div><dt>{t('calendar.journeys')}</dt><dd>{people(previous.totals.arrived)} → {people(totals.arrived)}</dd></div>
        <div><dt>{t('calendar.operatingBalance')}</dt><dd>{money(balance(previous))} → {money(balance(report))}</dd></div>
      </dl>
    </details>}
    {lines.length > 0 && <details className="section-methods">
      <summary>{t('calendar.compareLines')}</summary>
      <label className="select-field">{t('line.title')}<select value={filter} onChange={(event) => setFilter(event.target.value)}>
        <option value="">{t('calendar.allLines')}</option>
        {lines.map(([id]) => <option key={id} value={id}>{label(id)}</option>)}
      </select></label>
      {lines.filter(([id]) => !filter || id === filter).map(([id, row]) => <div className="operation-duty" key={id}>
        <strong>{label(id)}</strong>
        <dl className="report-rows">
          <div><dt>{t('station.boarded')}</dt><dd>{people(row.boarded)}</dd></div>
          <div><dt>{t('calendar.journeys')}</dt><dd>{people(row.arrivals ?? 0)}</dd></div>
          <div><dt>{t('calendar.operatingBalance')}</dt><dd>{money(row.fares - row.expenses)}</dd></div>
          {previous?.lines?.[id] && <div><dt>{t('calendar.previousBoardings')}</dt><dd>{people(previous.lines[id].boarded)}</dd></div>}
        </dl>
      </div>)}
    </details>}
    {game.hongKong && <details className="section-methods">
      <summary>{t('calendar.otherModes')}</summary>
      <dl className="report-rows">{alternateModes.map((mode) => <div key={mode}><dt>{t('calendar.mode.' + mode)}</dt>
        <dd>{people(report.alternatives[mode])}</dd></div>)}</dl>
    </details>}
  </div>
}

export function AdvanceReportDialog({ game, report, close }: { game: GameState; report: OperatingReport; close: () => void }) {
  const { t } = useTranslation()
  return <Dialog title={t('calendar.reportTitle')} close={close}><ReportRows game={game} report={report}/></Dialog>
}

export function CalendarReports({ game, openLast, focus }: { game: GameState; openLast: () => void; focus: (point: Point) => void }) {
  const { t, i18n } = useTranslation()
  const [period, setPeriod] = useState<ReportPeriod>('day')
  const events = game.hongKong ? historicEvents(game).reverse() : []
  return <section className="detail-section">
    <div className="section-heading"><h3>{t('calendar.reportTitle')}</h3></div>
    <label className="select-field">{t('calendar.period')}<select value={period} onChange={(event) =>
      setPeriod(event.target.value as ReportPeriod)}>
      {reportPeriods.map((value) => <option key={value} value={value}>{t('calendar.periods.' + value)}</option>)}
    </select></label>
    <ReportRows game={game} report={operatingReport(game, period)} previous={previousOperatingReport(game, period)}/>
    {game.operatingBook?.lastAdvance && <button type="button" className="action-button" onClick={openLast}>{t('calendar.lastReport')}</button>}
    {events.length > 0 && <details className="section-methods calendar-timeline">
      <summary>{t('calendar.timeline')}</summary>
      <ul>{events.map((event) => {
        const zone = hongKong.zones.find((entry) => entry.id === event.zone)
        const name = zone?.names[i18n.resolvedLanguage === 'zh-HK' ? 'zh' : 'en'] ?? t('calendar.eventTerritory')
        return <li key={event.id}>
          <time dateTime={event.date}>{event.date.slice(0, event.yearOnly ? 4 : event.monthOnly ? 7 : 10)}</time> · {name}
          <strong>{t('calendar.events.' + event.id)}</strong>
          <p>{t('calendar.eventEffects.' + event.id)}</p>
          <div className="detail-actions">
            <a href={event.source} target="_blank" rel="noreferrer">{t('calendar.eventSource')}</a>
            {zone && <button type="button" className="quiet-button" onClick={() => focus(zone.center)}>{t('calendar.eventLocation')}</button>}
          </div>
        </li>
      })}</ul>
      <p className="small-hint">{t('calendar.modernMap')}</p>
    </details>}
  </section>
}
