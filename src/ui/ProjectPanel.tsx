import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConstructionForecast, ForecastMonths } from '../engine/forecast.ts'
import { workItems } from '../engine/projects.ts'
import type { ProjectPrediction, ProjectRecord } from '../engine/projects.ts'
import { expenseCategories } from '../engine/reports.ts'
import { stock } from '../engine/rollingStock.ts'
import type { GameState } from '../engine/types.ts'
import { Dialog } from './Dialogs.tsx'
import { ForecastDate, ForecastProgress, useForecast } from './ForecastPanel.tsx'
import type { ForecastRequest } from './ForecastPanel.tsx'
import { dateLabel, gameMoney, lineLabel, number, percent } from './format.ts'

type DraftRequest = Extract<ForecastRequest, { kind: 'forecastProject' }>
export type OpeningRequest = Extract<ForecastRequest, { kind: 'forecastOpening' }>
const periods: ForecastMonths[] = [1, 3, 12, 60]

function ProjectRows({ rows }: { rows: [string, string][] }) {
  return <dl className="project-rows">{rows.map(([key, value]) =>
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
}

function ProjectDetails({ game, project, prediction }: { game: GameState; project: ProjectRecord; prediction?: ProjectPrediction }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const money = (value: number) => gameMoney(game, value, locale, false)
  const count = (value: number) => number(value, locale, 0)
  const minutes = (value?: number) => value === undefined ? '—' : t('common.minutes', { value: number(value, locale) })
  const rate = (value: number) => percent(value, locale, 2)
  const date = (minute: number) => dateLabel({ ...game, minute }, locale)
  const { capital, fleet } = project
  const report = prediction?.report
  const baseline = prediction?.baseline
  const service = report?.lines[project.lineId]
  const prior = baseline?.lines[project.lineId]
  const days = report?.days ?? 1
  const net = (service?.fares ?? 0) - (service?.expenses ?? 0)
  const incremental = net - ((prior?.fares ?? 0) - (prior?.expenses ?? 0))
  const averageFare = service?.trips ? service.fares / service.trips : undefined
  const interval = (band: 'morning' | 'midday') => {
    const values = fleet?.duties.flatMap((duty) => duty.bands[band].interval ?? []) ?? []
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined
  }
  const trafficValue = ((report?.total.minutesSaved ?? 0) - (baseline?.total.minutesSaved ?? 0)) / 60 / days
  const share = (data: NonNullable<typeof report>) => data.total.trips / Math.max(1, data.demand)
  const actual = project.actual?.through !== undefined && project.actual.through >= project.ends ? project.actual : undefined
  const periodNet = report && t('project.durationNet', { days: count(days) })
  return <>
    <ProjectRows rows={[
      [t('project.builtAt'), date(project.builtAt)], [t('project.opens'), date(project.opens)],
      [t('project.length'), t('common.metros', { value: number(capital.km, locale, 2) })],
      [t('project.reused'), t('common.metros', { value: number(capital.reusedKm, locale, 2) })],
      [t('project.stations'), count(capital.stations)], [t('project.interchanges'), count(capital.interchanges)],
      [t('project.policy'), t('fare.mode.' + project.policy)],
    ]}/>
    <h3>{t('project.investment')}</h3>
    <ProjectRows rows={[[t('project.construction'), money(capital.construction)],
      [t('project.vehicles'), money(capital.fleet)], [t('project.total'), money(capital.total)]]}/>
    <details className="section-methods"><summary>{t('project.breakdown')}</summary>
      <ProjectRows rows={workItems.map((item) => [t('project.work.' + item), money(capital.covers[item])])}/>
      <p className="small-hint">{t('project.allocation', { length: number(capital.marineKm, locale, 2) })}</p>
    </details>
    <h3>{t('project.openingFleet')}</h3>
    {fleet ? <ProjectRows rows={[
      [t('project.model'), stock[fleet.model].name + ' · ' + t('operations.cars', { count: fleet.cars })],
      [t('forecast.fleet'), count(fleet.fleet)], [t('project.reserves'), count(fleet.reserves)],
      [t('forecast.peakInterval'), minutes(interval('morning'))], [t('forecast.offPeakInterval'), minutes(interval('midday'))],
    ]}/> : <p className="small-hint">{t('project.pendingFleet')}</p>}
    {report ? <>
      <h3>{t('project.outlook')}</h3>
      <ForecastDate from={report.from} to={report.to} samples={report.sampleDays} game={game}/>
      <ProjectRows rows={[
        [t('project.coveredHomes'), count(report.population)], [t('project.coveredJobs'), count(report.jobs)],
        [t('forecast.dailyTrips'), count((service?.trips ?? 0) / days)], [t('project.peak'), count((service?.peak ?? 0) / days)],
        [t('forecast.crossBorderTrips'), count((service?.crossBorderTrips ?? 0) / days)],
        [t('project.localTrips'), count(Math.max(0, (service?.trips ?? 0) - (service?.crossBorderTrips ?? 0)) / days)],
        [t('project.transfers'), count(report.transfers / days)],
        [t('forecast.satisfaction'), service?.satisfaction === undefined ? t('satisfaction.insufficient') :
          t('satisfaction.score', { score: number(service.satisfaction, locale) })],
        [t('forecast.share'), rate(share(report)) + (baseline ? ' (' + rate(share(report) - share(baseline)) + ')' : '')],
        ...(baseline ? [[t('project.minutesSaved'), number(trafficValue, locale, 1)] as [string, string]] : []),
      ]}/>
      {baseline && Object.keys(baseline.lines).length > 0 && <details className="section-methods"><summary>{t('project.otherLines')}</summary>
        <ProjectRows rows={Object.entries(baseline.lines).map(([id, row]) => {
          const line = game.lines.find((entry) => entry.id === id)
          const after = report.lines[id]
          return [line ? lineLabel(line, t, false, game) : id, t('project.lineChange', {
            trips: count(((after?.boardings ?? 0) - row.boardings) / days), load: rate((after?.peakLoad ?? 0) - row.peakLoad),
          })]
        })}/>
      </details>}
      <h3>{t('project.finance')}</h3>
      <ProjectRows rows={[
        [t('forecast.averageFare'), averageFare === undefined ? '—' : t('fare.hkd', { value: number(averageFare, locale, 2) })],
        [t('project.fares'), money(service?.fares ?? 0)], [t('project.opex'), money(service?.expenses ?? 0)],
        ...expenseCategories.map((item): [string, string] => [t('project.expense.' + item), money(service?.breakdown[item] ?? 0)]),
        [periodNet || t('forecast.net'), money(net)], [t('forecast.net'), money(net * 30.4375 / days)],
        [t('project.recovery'), service?.expenses ? rate(service.fares / service.expenses) : '—'],
        [t('project.cashFlow'), money(incremental - capital.total)],
        [t('project.breakEven'), averageFare ? count(Math.ceil((service?.expenses ?? 0) / averageFare / days)) : '—'],
        [t('project.payback'), incremental > 0 ? t('project.years', { value: number(capital.total / incremental * days / 365.25, locale, 1) }) :
          t('project.noPayback')],
      ]}/>
      <p className="small-hint">{t('project.financeNote')}</p>
    </> : <p className="small-hint">{t('project.pending')}</p>}
    {actual && <section data-testid="project-actual">
      <h3>{t('project.actual')}</h3>
      <table className="fare-comparison">
        <thead><tr><th>{t('forecast.measure')}</th><th>{t('project.outlook')}</th><th>{t('project.actualValue')}</th></tr></thead>
        <tbody>{[
          ['project.trips', service && count(service.trips), count(actual.trips)],
          ['project.fares', service && money(service.fares), money(actual.fares)],
          ['project.opex', service && money(service.expenses), money(actual.expenses)],
          ['forecast.net', service && money(net), money(actual.fares - actual.expenses)],
        ].map(([label, forecast, observed]) => <tr key={label}><th scope="row">{t(label!)}</th><td>{forecast ?? '—'}</td><td>{observed}</td></tr>)}</tbody>
      </table>
      {actual.estimatedDays > 0 && <p className="small-hint">{t('project.sampledActual', { days: count(actual.estimatedDays) })}</p>}
    </section>}
  </>
}

function ProjectDraftForecast({ request, finish }: { request: DraftRequest; finish: (result: ConstructionForecast) => void }) {
  const { fraction, data, failed } = useForecast(request)
  const result = data?.kind === 'forecastProjectDone' ? data.forecast : undefined
  useEffect(() => { if (result) finish(result) }, [result, finish])
  return result ? <ProjectDetails game={request.game} {...result}/> : <ForecastProgress fraction={fraction} failed={failed}/>
}

export function ConstructionForecastDialog({ request, close, build, cache }: {
  request: DraftRequest; close: () => void; build: (prediction: ProjectPrediction) => void; cache: (prediction: ProjectPrediction) => void
}) {
  const { t } = useTranslation()
  const [months, setMonths] = useState<ForecastMonths>(1)
  const [results, setResults] = useState<Partial<Record<ForecastMonths, ConstructionForecast>>>({})
  const selected = useMemo(() => ({ ...request, months }), [request, months])
  const result = results[months]
  return <Dialog title={t('project.preview')} close={close} wide>
    <div data-testid="construction-forecast">
      <label className="select-field">{t('project.horizon')}
        <select value={months} onChange={(event) => setMonths(Number(event.target.value) as ForecastMonths)}>
          {periods.map((value) => <option key={value} value={value}>{t('project.months.' + value)}</option>)}
        </select>
      </label>
      {result ? <ProjectDetails game={request.game} {...result}/> :
        <ProjectDraftForecast key={months} request={selected} finish={(next) => {
          if (months === 1) cache(next.prediction)
          setResults((state) => state[months] ? state : { ...state, [months]: next })
        }}/>}
      <div className="dialog-actions"><button type="button" className="action-button primary" disabled={!results[1]}
        onClick={() => { if (results[1]) build(results[1].prediction) }}>{t('hk.confirmConstruction')}</button></div>
    </div>
  </Dialog>
}

export function OpeningForecast({ request, complete }: {
  request: OpeningRequest; complete: (prediction?: ProjectPrediction) => void
}) {
  const { data, failed } = useForecast(request)
  useEffect(() => {
    if (failed || data?.kind === 'forecastOpeningDone') complete(data?.kind === 'forecastOpeningDone' ? data.prediction : undefined)
  }, [data, failed, complete])
  return null
}

export function ProjectReportDialog({ project, game, close }: { project: ProjectRecord; game: GameState; close: () => void }) {
  const { t } = useTranslation()
  return <Dialog title={t('project.title')} close={close} wide>
    <div data-testid="project-report"><ProjectDetails game={game} project={project} prediction={project.forecast}/></div>
  </Dialog>
}

export function ProjectHistory({ game, lineId, open }: { game: GameState; lineId?: string; open: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const entries = (game.projects ?? []).filter((project) => !lineId || project.lineId === lineId).slice().reverse()
  if (!entries.length && lineId) return null
  return <details className="section-methods project-history" open={lineId ? true : undefined}>
    <summary>{t('project.history')}</summary>
    {entries.length ? entries.map((project) => {
      const line = game.lines.find((entry) => entry.id === project.lineId)
      const label = line ? lineLabel(line, t, false, game) : project.lineId
      const service = project.forecast?.report.lines[project.lineId]
      return <button key={project.id} type="button" className="entity-row" onClick={() => open(project.id)}>
        <span><strong>{label}</strong><small>{dateLabel({ ...game, minute: project.builtAt }, locale)} · {gameMoney(game, project.capital.total, locale)}</small>
          {service && <small>{t('forecast.net')} {gameMoney(game, service.fares - service.expenses, locale)}</small>}</span>
      </button>
    }) : <p className="small-hint">{t('project.empty')}</p>}
  </details>
}
