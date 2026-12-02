import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OperatingForecast } from '../engine/forecast.ts'
import type { SimulationRequest, SimulationResponse } from '../engine/simulationMessages.ts'
import type { GameState } from '../engine/types.ts'
import { Dialog } from './Dialogs.tsx'
import { dateLabel, gameMoney, number, percent } from './format.ts'

export type ForecastRequest = Extract<SimulationRequest, { kind: 'forecastFare' | 'forecastProject' | 'forecastOpening' }>
type ForecastDone = Extract<SimulationResponse, { kind: 'fareForecastDone' | 'forecastProjectDone' | 'forecastOpeningDone' }>
export function useForecast(request: ForecastRequest) {
  const [fraction, setFraction] = useState(0)
  const [data, setData] = useState<ForecastDone>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (typeof Worker !== 'function') { setFailed(true); return }
    const worker = new Worker(new URL('../engine/simulation.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = () => setFailed(true)
    worker.onmessage = ({ data: reply }: MessageEvent<SimulationResponse>) => {
      if (reply === 'ready') worker.postMessage(request)
      else if (reply.kind === 'forecastProgress') setFraction(reply.fraction)
      else if (reply.kind === 'fareForecastDone' || reply.kind === 'forecastProjectDone' || reply.kind === 'forecastOpeningDone') {
        setData(reply); worker.terminate()
      }
      else if (reply.kind === 'forecastError') { setFailed(true); worker.terminate() }
    }
    return () => worker.terminate()
  }, [request])
  return { fraction, data, failed }
}

export function ForecastProgress({ fraction, failed }: { fraction: number; failed: boolean }) {
  const { t, i18n } = useTranslation()
  return failed ? <p className="inline-warning" role="alert">{t('forecast.failed')}</p> : <div className="forecast-progress" role="status">
    <p>{t('forecast.running', { progress: percent(fraction, i18n.resolvedLanguage ?? 'en') })}</p>
    <progress value={fraction} max="1"/>
  </div>
}

export function FareForecastDialog({ request, close, apply }: {
  request: Extract<ForecastRequest, { kind: 'forecastFare' }>; close: () => void; apply: () => boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const { fraction, data: done, failed } = useForecast(request)
  const data = done?.kind === 'fareForecastDone' ? done.comparison : undefined
  const money = (value: number) => gameMoney(request.game, value, locale, false)
  const fare = (report: OperatingForecast) => report.total.trips ?
    t('fare.hkd', { value: number(report.total.fares / report.total.trips, locale, 2) }) : '—'
  const count = (value: number) => number(Math.round(value), locale, 0)
  const rate = (value: number) => percent(value, locale, 2)
  const time = (value?: number) => value === undefined ? '—' : t('common.minutes', { value: number(value, locale) })
  const score = (value?: number) => value === undefined ? t('satisfaction.insufficient') : number(value, locale, 1)
  const avg = (report: OperatingForecast) => report.total.fares / Math.max(1, report.total.trips)
  type Row = [string, (report: OperatingForecast) => string]
  const rows: Row[] = [
    ['mode', (r) => t('fare.mode.' + r.policy)], ['averageFare', fare],
    ['dailyTrips', (r) => count(r.total.trips / r.days)], ['crossBorderTrips', (r) => count(r.total.crossBorderTrips / r.days)],
    ['share', (r) => rate(r.total.trips / Math.max(1, r.demand))], ['satisfaction', (r) => score(r.total.satisfaction)],
    ['revenue', (r) => money(r.total.fares)], ['expenses', (r) => money(r.total.expenses)],
    ['net', (r) => money(r.total.fares - r.total.expenses)], ['utilization', (r) => rate(r.utilization)],
    ['peakLoad', (r) => rate(r.total.peakLoad)], ['fleet', (r) => count(r.fleet)], ['neededFleet', (r) => count(r.requiredFleet)],
    ['peakInterval', (r) => time(r.peakInterval)], ['offPeakInterval', (r) => time(r.offPeakInterval)],
  ]
  return <Dialog title={t('forecast.fareTitle')} close={close} wide>
    {data ? <div data-testid="fare-forecast">
      <ForecastDate from={data.proposed.from} to={data.proposed.to} samples={data.proposed.sampleDays} game={request.game}/>
      <table className="fare-comparison">
        <thead><tr><th scope="col">{t('forecast.measure')}</th><th scope="col">{t('fare.current')}</th><th scope="col">{t('fare.proposed')}</th></tr></thead>
        <tbody>{rows.map(([key, read]) => <tr key={key}><th scope="row">{t('forecast.' + key)}</th>
          <td>{read(data.current)}</td><td>{read(data.proposed)}</td></tr>)}</tbody>
      </table>
      <p className="small-hint">{t('forecast.fareDelta', {
        trips: count(data.proposed.total.trips / data.proposed.days - data.current.total.trips / data.current.days),
        fare: avg(data.current) ? rate(avg(data.proposed) / avg(data.current) - 1) : '—',
      })}</p>
      {data.purchase > 0 && <p className="small-hint">{t('forecast.autoPurchase', { amount: money(data.purchase) })}</p>}
      {request.game.lines.some((line) => line.operations?.mode === 'manual') && <p className="small-hint">{t('forecast.manual')}</p>}
      <button className="action-button primary" type="button" onClick={() => { if (apply()) close() }}>{t('fare.apply')}</button>
    </div> : <ForecastProgress fraction={fraction} failed={failed}/>}
  </Dialog>
}

export function ForecastDate({ from, to, samples, game }: { from: number; to: number; samples: number; game: GameState }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  return <p className="small-hint">{t('forecast.assumptions', {
    from: dateLabel({ ...game, minute: from }, locale), to: dateLabel({ ...game, minute: to }, locale), samples: number(samples, locale, 0),
  })}</p>
}
