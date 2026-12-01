import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DAY } from '../engine/calendar.ts'
import type { CalendarProgress } from '../engine/calendarAdvance.ts'
import { historicEvents } from '../engine/hkHistory.ts'
import { hongKong } from '../engine/hongKong.ts'
import { operatingReport, reportPeriods } from '../engine/reports.ts'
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

function ReportRows({ game, report }: { game: GameState; report: OperatingReport }) {
  const { t, i18n } = useTranslation()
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
  const rows = [
    ['calendar.journeys', people(totals.arrived)],
    ['calendar.averageDaily', people(totals.arrived / days)],
    ['hk.railShare', totals.demand ? percent(totals.arrived / totals.demand, locale) : '—'],
    ['calendar.busiestLine', line ? lineLabel(line, t, false, game) : archived ?
      archived.name || t('line.defaultName', { number: archived.number }) : busyLine?.[0] ?? '—'],
    ['calendar.busiestStation', station ? stationLabel(game, station, t) : busyStation?.[0] ?? '—'],
    ['calendar.crowdedSection', section && crowded ? t('line.corridorName', { from: endName(section.from), to: endName(section.to) }) +
      ' · ' + percent(crowded[1].passengers / crowded[1].seats, locale) : '—'],
    ['hk.averageWait', report.boardings ? minutes(report.waitMinutes / report.boardings) : '—'],
    ['calendar.averageJourney', totals.arrived ? minutes(totals.travelMinutes / totals.arrived) : '—'],
    ['analysis.fares', money(totals.fares)], ['analysis.expenses', money(totals.expenses)],
    ['analysis.capital', money(totals.construction)], ['calendar.operatingBalance', money(totals.fares + totals.subsidy - totals.expenses)],
    ['calendar.capacityUsed', seats ? percent(usage / seats, locale) : '—'],
    ['calendar.poorlyServed', people(report.poorlyServed)],
  ]
  return <div data-testid="operating-report" data-arrivals={totals.arrived} data-expenses={totals.expenses} data-days={days}>
    <p className="small-hint">{dateLabel({ ...game, minute: report.from }, locale)} – {dateLabel({ ...game, minute: report.to }, locale)}</p>
    <dl className="report-rows">{rows.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>
    {report.estimatedDays > 0 && <p className="small-hint">{t('calendar.sampled', { count: report.estimatedDays })}</p>}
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
    <ReportRows game={game} report={operatingReport(game, period)}/>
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
