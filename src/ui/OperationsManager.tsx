import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HKD } from '../engine/economy.ts'
import type { Action } from '../engine/actions.ts'
import { compatibleOrders, previewFleet } from '../engine/fleetPlanning.ts'
import { demandWindows } from '../engine/hongKongDemand.ts'
import { stock, vehicleCapacity } from '../engine/rollingStock.ts'
import type { Formation, ModelId } from '../engine/rollingStock.ts'
import { clockwise, lineRoutes } from '../engine/services.ts'
import { dutyKey, fleetLimit, headwayLimits, validOperatingSettings } from '../engine/servicePlan.ts'
import type { LineOperations, OperatingSettings } from '../engine/servicePlan.ts'
import type { GameState, Line } from '../engine/types.ts'
import { gameMoney, number, percent, stationLabel, timeLabel } from './format.ts'

type Props = { game: GameState; line: Line; act: (action: Action) => boolean }
const numberOrEmpty = (text: string) => text === '' ? undefined : Number(text)
const timeOrEmpty = (text: string) => {
  if (!text) return
  const [hours, minutes] = text.split(':').map(Number)
  return hours * 60 + minutes
}

export function OperationsManager(props: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { line, game } = props
  return <div className="operations-manager">
    {!line.operations?.plan?.fleet && line.operations?.mode === 'auto' && !line.suspended && (!line.works || line.works.end <= game.minute) &&
      <p className="inline-warning">{t('operations.unfunded')}</p>}
    <details className="section-methods" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('operations.title')} · {t('operations.' + (line.operations?.mode ?? 'manual'))}</summary>
      {open && <OperationsForm {...props} key={line.id}/>}
    </details>
  </div>
}

function OperationsForm({ game, line, act }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const initial = line.operations?.settings ?? {}
  const [activeMode, setMode] = useState<LineOperations['mode']>(line.operations?.mode ?? 'manual')
  const [settings, setSettings] = useState<OperatingSettings>(initial)
  const [fare, setFare] = useState(String(line.fare ?? HKD.fare))
  const [band, setBand] = useState<(typeof demandWindows)[number]>('morning')
  const validFare = fare !== '' && Number.isInteger(+fare) && +fare >= HKD.minimumFare && +fare <= HKD.maximumFare
  const valid = validFare && validOperatingSettings(settings)
  const replace = activeMode === 'manual' || settings.model !== undefined || settings.cars !== undefined
  const orders = useMemo(() => compatibleOrders(game, line), [game.stations, game.calendarStart, Math.floor(game.minute / 1440), line.track, line.branches])
  const plan = useMemo(() => valid ? previewFleet(game, { ...line, fare: Number(fare), suspended: false }, settings, replace) : undefined,
    [game.funds, game.stations, game.revision, Math.floor(game.minute / 1440), game.trains.length, line.operations, line.track, line.branches,
      line.suspended, valid, fare, settings, replace])
  const feasible = !!plan?.fleet && (settings.fleet === undefined || plan.fleet >= settings.fleet)
  const availableModels = Array.from(new Set(orders.map((order) => order.model)))
  const availableLengths = Array.from(new Set(orders.filter((order) => !settings.model || order.model === settings.model).map((order) => order.cars))).sort()
  const update = (patch: Partial<OperatingSettings>) => setSettings((prior) => ({ ...prior, ...patch }))
  const dutyName = (key: string, id?: string) => {
    if (line.circular) return t(clockwise(line, key === 'reverse' ? -1 : 1) ? 'topology.clockwise' : 'topology.counterclockwise')
    const branch = line.branches?.find((entry) => entry.id === id)
    const station = branch && game.stations.find((stop) => stop.id === branch.stops.at(-1))
    return station ? t('topology.branchDestination', { station: stationLabel(game, station, t) }) : t('topology.mainService')
  }
  const numeric = (label: string, value: number | undefined, setter: (value: number | undefined) => void, min: number, max: number, step = 1) =>
    <label className="input-field">{label}<input type="number" value={value ?? ''} min={min} max={max} step={step}
      placeholder={t('operations.auto')} onChange={(event) => setter(numberOrEmpty(event.target.value))}/></label>
  const money = (value: number) => gameMoney(game, value, locale, false)
  const minute = (value: number) => t('common.minutes', { value: number(value, locale, 1) })
  return <form className="operations-form" onSubmit={(event) => {
    event.preventDefault()
    if (feasible) act({ type: 'configureOperations', id: line.id, mode: activeMode, settings, fare: Number(fare) })
  }}>
    <label className="select-field">{t('operations.mode')}<select value={activeMode}
      onChange={(event) => setMode(event.target.value as LineOperations['mode'])}>
      <option value="auto">{t('operations.auto')}</option><option value="manual">{t('operations.manual')}</option>
    </select></label>
    <p className="small-hint">{t(activeMode === 'auto' ? 'operations.lockHint' : 'operations.manualHint')}</p>
    <div className="operation-inputs">
      <label className="select-field">{t('operations.model')}<select value={settings.model ?? ''} onChange={(event) => {
        const model = event.target.value as ModelId | ''
        update({ model: model || undefined, cars: model && settings.cars && !stock[model].formations.includes(settings.cars) ? undefined : settings.cars })
      }}><option value="">{t('operations.auto')}</option>
        {availableModels.map((model) => <option value={model} key={model}>{stock[model].name}</option>)}
      </select></label>
      <label className="select-field">{t('operations.formation')}<select value={settings.cars ?? ''}
        onChange={(event) => update({ cars: numberOrEmpty(event.target.value) as Formation | undefined })}>
        <option value="">{t('operations.auto')}</option>
        {availableLengths.map((cars) => <option value={cars} key={cars}>{t('operations.cars', { count: cars })}</option>)}
      </select></label>
      {numeric(t('operations.fleet'), settings.fleet, (fleet) => update({ fleet }), 1, fleetLimit)}
      {numeric(t('operations.reserve'), settings.reserve, (reserve) => update({ reserve }), 0, fleetLimit - 1)}
      <label className="input-field">{t('operations.first')}<input type="time" value={settings.first === undefined ? '' : timeLabel(settings.first)}
        onChange={(event) => update({ first: timeOrEmpty(event.target.value) })}/></label>
      <label className="input-field">{t('operations.last')}<input type="time" value={settings.last === undefined ? '' : timeLabel(settings.last)}
        onChange={(event) => update({ last: timeOrEmpty(event.target.value) })}/></label>
      {demandWindows.map((period) => <div key={period}>{numeric(t('operations.period.' + period), settings.headways?.[period],
        (value) => update({ headways: { ...settings.headways, [period]: value } }), headwayLimits.min, headwayLimits.max, .5)}</div>)}
      {!game.fareBook && <label className="input-field">{t('hk.baseFare')}<input type="number" value={fare} min={HKD.minimumFare} max={HKD.maximumFare}
        required onChange={(event) => setFare(event.target.value)}/></label>}
    </div>
    {(line.circular || !!line.branches?.length) && <fieldset>
      <legend>{t('operations.routeWeights')}</legend>
      <p className="small-hint">{t('operations.weightHint')}</p>
      <div className="operation-inputs">{lineRoutes(line).flatMap((route) => (route.circular ? [false, true] : [false]).map((reverse) => {
        const key = dutyKey(route.id, reverse)
        return <div key={key}>{numeric(dutyName(key, route.id), settings.routeWeights?.[key], (value) => {
          const routeWeights = { ...settings.routeWeights }
          if (value === undefined) delete routeWeights[key]
          else routeWeights[key] = value
          update({ routeWeights })
        }, 0, 100)}</div>
      }))}</div>
    </fieldset>}
    {plan && <div className="operation-preview" data-testid="operation-preview" data-fleet={plan.fleet} data-purchase={plan.purchase}>
      <strong>{stock[plan.model].name} · {t('operations.cars', { count: plan.cars })} · {t('operations.seats', { count: vehicleCapacity(plan) })}</strong>
      <dl className="report-rows">
        <div><dt>{t('operations.required')}</dt><dd>{plan.required}</dd></div>
        <div><dt>{t('operations.fleet')}</dt><dd>{plan.fleet} · {t('operations.reserves', { count: plan.reserves })}</dd></div>
        <div><dt>{t('operations.first')} / {t('operations.last')}</dt><dd>{timeLabel(plan.first)} / {timeLabel(plan.last)}</dd></div>
        <div><dt>{t('operations.purchase')}</dt><dd>{money(plan.purchase)}</dd></div>
        <div><dt>{t('operations.runningCost')}</dt><dd>{money(plan.dailyOperating)}</dd></div>
        <div><dt>{t('operations.fareRevenue')}</dt><dd>{money(plan.dailyRevenue)}</dd></div>
      </dl>
      <label className="select-field">{t('operations.previewPeriod')}<select value={band}
        onChange={(event) => setBand(event.target.value as typeof band)}>
        {demandWindows.map((item) => <option key={item} value={item}>{t('operations.period.' + item)}</option>)}
      </select></label>
      {plan.duties.map((duty) => {
        const service = duty.bands[band]
        return <div className="operation-duty" key={duty.key}>
          <strong>{dutyName(duty.key, duty.routeId)}</strong>
          <small>{t('operations.forecast', { count: service.demand, capacity: number(service.capacity, locale) })}
            {service.capacity > 0 && ' · ' + percent(service.demand / service.capacity, locale)}</small>
          <small>{service.interval === null ? t('operations.noDeparture') : t('operations.interval', {
            interval: minute(service.interval), wait: minute(service.interval / 2), cycle: minute(duty.cycle),
          })}</small>
        </div>
      })}
      {plan.constrained && <p className="inline-warning">{t('operations.constrained')}</p>}
    </div>}
    {!plan && <p className="inline-warning">{t('error.invalidOperations')}</p>}
    <div className="detail-actions">
      <button type="submit" className="action-button primary" disabled={!feasible}>{t('operations.apply')}</button>
      <button type="button" className="action-button" onClick={() => { setMode('auto'); setSettings({}) }}>{t('operations.restore')}</button>
    </div>
  </form>
}
