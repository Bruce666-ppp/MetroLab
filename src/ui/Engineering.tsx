import { Check, Diamond, MapPinPlus, Route, WandSparkles, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { quoteLine } from '../engine/planning.ts'
import { trackMethods } from '../engine/economy.ts'
import { ENGINEERING, radiusStatus, trackColors, unitsToMeters } from '../engine/track.ts'
import type { GameState, TrackMethod } from '../engine/types.ts'
import { curveRadiusText, gameMoney, lineLabel, number, stationLabel } from './format.ts'
import { draftDesign, extensionChoices, placesHongKongStation } from './interaction.ts'
import type { LineDraft } from './interaction.ts'

export function EngineeringLegend({ hongKong = false }: { hongKong?: boolean }) {
  const { t } = useTranslation()
  return <div className="engineering-legend">
    {(['good', 'caution', 'restricted', 'invalid'] as const).map((grade) =>
      <span key={grade}><i style={{ background: trackColors[grade] }}/>{t(hongKong && grade === 'restricted' ? 'service.legendRestriction' :
        hongKong && grade === 'invalid' ? 'service.legendJunction' : 'engineering.' + grade, {
        min: ENGINEERING.minimumRadius, mid: ENGINEERING.restrictedRadius, high: ENGINEERING.preferredRadius,
      })}</span>)}
  </div>
}

export function MethodSelector({ value, change, accessible, unselected }: {
  value?: TrackMethod; change: (method: TrackMethod) => void; accessible?: string; unselected?: string
}) {
  const { t } = useTranslation()
  return <label className="method-selector"><span>{accessible ?? t('hk.buildMethod')}</span>
    <select aria-label={accessible ?? t('hk.buildMethod')} value={value ?? ''} onChange={(event) => change(event.target.value as TrackMethod)}>
      {unselected && <option value="" disabled>{unselected}</option>}
      {trackMethods.map((method) => <option key={method} value={method}>{t('hk.method.' + method)}</option>)}
    </select>
  </label>
}

export function ConstructionBudget({ game, quote }: { game: GameState; quote: ReturnType<typeof quoteLine> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const entries = [
    ...trackMethods.filter((method) => quote.infrastructure[method] > 0).map((method): [string, number] => ['hk.method.' + method, quote.infrastructure[method]]),
    ['hk.siteWorks', quote.infrastructure.terrain], ['hk.harbourPremium', quote.infrastructure.water],
    ['hk.stationWorks', quote.stationsCost], ['hk.interchangeWorks', quote.interchangeCost],
    ['service.relocationCost', quote.stationMoveCost],
  ] as [string, number][]
  return <dl className="construction-budget" data-testid="construction-budget">
    {entries.filter(([, value]) => value > 0).map(([label, amount]) => <div key={label}>
      <dt>{t(label)}</dt><dd>{gameMoney(game, amount, locale)}</dd>
    </div>)}
    {!!quote.reusedLength && <div><dt>{t('service.reusedLength')}</dt>
      <dd>{t('common.metros', { value: number(unitsToMeters(quote.reusedLength) / 1000, locale) })}</dd></div>}
    {!!quote.operatingHourly && <div><dt>{t('service.operatingHourly')}</dt>
      <dd>{gameMoney(game, quote.operatingHourly, locale, false)}</dd></div>}
    <div className={quote.remaining < 0 && game.mode !== 'sandbox' ? 'negative' : undefined}>
      <dt>{t('hk.remainingFunds')}</dt><dd>{game.mode === 'sandbox' ? t('common.infinity') : gameMoney(game, quote.remaining, locale)}</dd>
    </div>
  </dl>
}

export function CurveRestrictions({ game, quote }: { game: GameState; quote: ReturnType<typeof quoteLine> }) {
  const { t, i18n } = useTranslation()
  if (!quote.restrictions.length) return null
  const stations = (quote.relocation?.game?.stations ?? game.stations).concat(quote.newStations)
  const label = (id: string) => {
    const station = stations.find((entry) => entry.id === id)
    return station ? stationLabel(game, station, t) : t(id === '@head' ? 'hk.startApproach' : 'hk.endApproach')
  }
  return <section className="curve-restrictions" data-testid="curve-restrictions">
    <h3>{t('service.restrictions', { count: quote.restrictions.length })}</h3>
    <ol>{quote.restrictions.map(({ radius, from, to }, index) => <li key={index}>
      <strong>{t('service.restrictedCurve', { value: curveRadiusText(radius, ENGINEERING.restrictedRadius, i18n.resolvedLanguage ?? 'en') })}</strong>
      <small>{t('line.corridorName', { from: label(from), to: label(to) })}</small>
    </li>)}</ol>
  </section>
}

export function DrawControls({ game, draft, quote, preview, choose, commit, cancel, smooth, toggleControl, setPlacement, changeMethod }: {
  game: GameState; draft: LineDraft; quote: ReturnType<typeof quoteLine>; preview?: ReturnType<typeof quoteLine>
  choose: (id: string) => void; commit: () => void; cancel: () => void; smooth: () => void; toggleControl: () => void
  setPlacement: (station: boolean) => void
  changeMethod: (method: TrackMethod) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const existing = game.lines.find((line) => line.id === draft.id)
  const choices = extensionChoices(game, draft.anchor)
  const placingStation = placesHongKongStation(draft)
  const stopCount = draftDesign(game, draft).stops.length
  const value = preview ?? quote
  const radius = value.radius ?? value.totalRadius
  const error = quote.error === 'waterAlignmentEnd' ? quote.error : value.error
  const invalid = value.error === 'curve'
  const warning = error === 'curve' ? game.hongKong ? t('service.invalidCurve') : t('engineering.invalidRadius', { minimum: ENGINEERING.minimumRadius }) :
    error && error !== 'needsStops' ? t('error.' + error) :
    draft.control ? t('engineering.moveControl') :
    !game.hongKong && draft.pending.length ? t('engineering.finishControl') : undefined
  const label = draft.name || (existing ? lineLabel(existing, t, false, game) :
    t('line.defaultName', { number: Math.max(0, ...game.lines.map((line) => line.number)) + 1 }))
  const metric = [
    ['length', t('common.metros', { value: number(unitsToMeters(value.length) / 1000, locale) })],
    ['radius', radius === null ? t('engineering.straight') : t('map.meters', { value: curveRadiusText(radius, ENGINEERING.restrictedRadius, locale) })],
    ['design', t('train.kmh', { value: number(ENGINEERING.designSpeedKmh, locale) })],
    ['limit', invalid ? '—' : t('train.kmh', { value: number(value.limit, locale) })],
    ['travel', invalid || !value.travel ? '—' : t('common.minutes', { value: number(value.travel, locale) })],
    ['cost', gameMoney(game, value.cost, locale)],
  ]
  const mode = draft.kind === 'edit' ? t('line.edit') : existing ? t('engineering.extend', { line: label }) : t('engineering.create')
  return <section className={'draw-controls' + (invalid || error === 'waterAlignmentEnd' ? ' invalid' : '')} aria-label={t('engineering.planning')} data-testid="draw-controls">
    <div className="draw-controls-heading">
      <div className="draw-title"><Route size={17}/><div><strong>{mode}</strong><span className="draw-line-name">
        <i style={{ background: draft.color }}/>{label}</span></div></div>
      {draft.kind === 'draw' && choices.length > 0 && <select value={draft.id ?? ''} onChange={(event) => choose(event.target.value)}
        aria-label={t('engineering.mode')}>
        <option value="">{t('engineering.create')}</option>
        {choices.map((line) => <option key={line.id} value={line.id}>{t('engineering.extend', { line: lineLabel(line, t, false, game) })}</option>)}
      </select>}
      <div className="draw-buttons">
        {game.hongKong && <MethodSelector value={draft.method} change={changeMethod}/>}
        {!game.hongKong && draft.stops.length > 0 && !draft.control && <button type="button" className="draw-control"
          onClick={toggleControl} aria-pressed={Boolean(draft.placingControl)}
          aria-label={t(draft.placingControl ? 'engineering.cancelControl' : 'engineering.placeControl')}
          title={t(draft.placingControl ? 'engineering.cancelControl' : 'engineering.placeControl')}><Diamond size={15}/></button>}
        <button type="button" title={t('common.cancel')} aria-label={t('common.cancel')} className="draw-cancel" onClick={cancel}><X size={17}/><span>{t('common.cancel')}</span></button>
        <button type="button" className="draw-finish" onClick={commit}
          disabled={Boolean(quote.error || !quote.rows.length || !game.hongKong && draft.pending.length || draft.control)}>
          <Check size={17}/>{t(game.hongKong && draft.kind === 'draw' && !stopCount ? 'hk.buildTrackOnly' : 'engineering.finish')}</button>
      </div>
    </div>
    {game.hongKong && <div className="draw-placement">
      <div className="draw-placement-options" role="group" aria-label={t('hk.placementMode')}>
        <button type="button" aria-pressed={placingStation} disabled={Boolean(draft.control)} onClick={() => setPlacement(true)}>
          <MapPinPlus size={15} aria-hidden="true"/>{t('hk.addDraftStation')}
        </button>
        <button type="button" aria-pressed={!placingStation} disabled={Boolean(draft.control)} onClick={() => setPlacement(false)}>
          <Diamond size={15} aria-hidden="true"/>{t('hk.placeTrackControls')}
        </button>
      </div>
      <span className="draw-stop-count" data-testid="draft-stop-count" aria-live="polite">{t('panel.totalStops', { count: stopCount })}</span>
    </div>}
    {value.rows.length > 0 && <dl className="draw-metrics">
      {metric.map(([key, text]) => <div key={key}><dt>{t('engineering.' + key)}</dt>
        <dd style={key === 'radius' && radius !== null ? { color: trackColors[radiusStatus(radius, !!game.hongKong)] } : undefined}>{text}</dd></div>)}
    </dl>}
    <div className={'draw-tip' + (warning ? ' draw-warning' : '')}>
      <span>{warning ?? (game.hongKong && value.restrictions.length ? t('service.restrictions', { count: value.restrictions.length }) :
        game.hongKong ? t(placingStation ? 'hk.placeDraftStation' : draft.kind === 'edit' ? 'hk.editControls' : 'hk.placeTrackControlHint') :
        draft.stops.length ? t('engineering.nextPoint') : t('engineering.startAtStation'))}</span>
      {quote.error === 'curve' && quote.rows.some((row) => row.added && row.section.controls.length > 0) &&
        <button type="button" className="text-button" onClick={smooth}><WandSparkles size={15}/>{t('engineering.smooth')}</button>}
    </div>
  </section>
}
