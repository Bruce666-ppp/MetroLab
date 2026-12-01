import { Check, Diamond, MapPinPlus, Route, WandSparkles, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { branchStart } from '../engine/planning.ts'
import type { LineQuote } from '../engine/planning.ts'
import { HKD, trackMethods } from '../engine/economy.ts'
import { isMarine } from '../engine/engineeringSurvey.ts'
import { TRAIN_SPEED } from '../engine/network.ts'
import { curveSpeedKmh, ENGINEERING, radiusStatus, trackColors, trackLength, trackProfile, unitsToMeters } from '../engine/track.ts'
import type { GameState, TrackMethod } from '../engine/types.ts'
import { curveRadiusText, gameMoney, lineLabel, number, stationLabel } from './format.ts'
import { activeGaps, draftDesign, extensionChoices, isReview, placesHongKongStation } from './interaction.ts'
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

export function ConstructionBudget({ game, quote }: { game: GameState; quote: LineQuote }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const entries = [
    ...trackMethods.filter((method) => quote.infrastructure[method] > 0).map((method): [string, number] => ['hk.method.' + method, quote.infrastructure[method]]),
    ['hk.siteWorks', quote.infrastructure.terrain], ['hk.harbourPremium', quote.infrastructure.water],
    ['hk.stationWorks', quote.stationsCost], ['hk.interchangeWorks', quote.interchangeCost],
    ['service.relocationCost', quote.stationMoveCost], ['workspace.demolitionCost', quote.demolition],
    ['calendar.deepWorks', quote.infrastructure.deep], ['calendar.mountainWorks', quote.infrastructure.mountain],
    ['calendar.portalWorks', quote.infrastructure.portal], ['calendar.turnoutWorks', quote.infrastructure.turnout],
  ] as [string, number][]
  return <dl className="construction-budget" data-testid="construction-budget">
    {entries.filter(([, value]) => value > 0).map(([label, amount]) => <div key={label}>
      <dt>{t(label)}</dt><dd>{gameMoney(game, amount, locale)}</dd>
    </div>)}
    {!!quote.reusedLength && <div><dt>{t('service.reusedLength')}</dt>
      <dd>{t('common.metros', { value: number(unitsToMeters(quote.reusedLength) / 1000, locale) })}</dd></div>}
    {!!quote.operatingHourly && <div><dt>{t('service.operatingHourly')}</dt>
      <dd>{gameMoney(game, quote.operatingHourly, locale, false)}</dd></div>}
    {!!quote.marineLength && <div><dt>{t('calendar.marineLength')}</dt>
      <dd>{t('common.metros', { value: number(unitsToMeters(quote.marineLength) / 1000, locale, 2) })}</dd></div>}
    <div className={quote.remaining < 0 && game.mode !== 'sandbox' ? 'negative' : undefined}>
      <dt>{t('hk.remainingFunds')}</dt><dd>{game.mode === 'sandbox' ? t('common.infinity') : gameMoney(game, quote.remaining, locale)}</dd>
    </div>
  </dl>
}

export function CurveRestrictions({ game, quote }: { game: GameState; quote: LineQuote }) {
  const { t, i18n } = useTranslation()
  if (!quote.restrictions.length) return null
  const stations = (quote.relocation?.game?.stations ?? game.stations).concat(quote.newStations)
  const label = (id: string) => {
    const station = stations.find((entry) => entry.id === id)
    return station ? stationLabel(game, station, t) : t(id === branchStart ? 'topology.turnout' : id === '@head' ? 'hk.startApproach' : 'hk.endApproach')
  }
  return <section className="curve-restrictions" data-testid="curve-restrictions">
    <h3>{t('service.restrictions', { count: quote.restrictions.length })}</h3>
    <ol>{quote.restrictions.map(({ radius, from, to }, index) => <li key={index}>
      <strong>{t('service.restrictedCurve', { value: curveRadiusText(radius, ENGINEERING.restrictedRadius, i18n.resolvedLanguage ?? 'en') })}</strong>
      <small>{t('line.corridorName', { from: label(from), to: label(to) })}</small>
    </li>)}</ol>
  </section>
}

export function DrawControls({ game, draft, quote, preview, choose, changeBuildType, commit, cancel, smooth, toggleControl, setPlacement, changeMethod, schedule,
  closing, edit, discard, repair, resume }: {
  game: GameState; draft: LineDraft; quote: LineQuote; preview?: LineQuote; closing?: boolean
  choose: (id: string) => void; commit: () => void; cancel: () => void; smooth: () => void; toggleControl: () => void
  changeBuildType: (branch: boolean) => void
  setPlacement: (station: boolean) => void
  changeMethod: (method: TrackMethod) => void
  schedule: (value: boolean) => void
  edit: () => void
  discard: () => void
  repair: () => void
  resume: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const existing = game.lines.find((line) => line.id === draft.id)
  const connection = draft.connection
  const linked = connection && game.lines.find((line) => line.id === connection.chosen)
  const location = connection?.candidates.find((entry) => entry.lineId === connection.chosen)?.location
  const choices = extensionChoices(game, draft.anchor)
  const choosingTurnout = draft.branch && (!draft.turnout || draft.relocatingTurnout)
  const placingStation = placesHongKongStation(draft)
  const stopCount = draftDesign(game, draft).stops.length
  const reviewing = isReview(draft)
  const constructionBlocked = Boolean(quote.error || !quote.rows.length || (!game.hongKong || draft.branch) && draft.pending.length ||
    draft.control || choosingTurnout || activeGaps(game, draft).length)
  const value = preview ?? quote
  const section = draft.localSection ? value.rows.find((row) => row.section.from + '|' + row.section.to === draft.localSection) : undefined
  const radius = section ? section.radius : value.radius ?? value.totalRadius
  const length = section ? trackLength(section.section.pieces) : value.length
  const marineLength = section ? trackLength(section.section.pieces.filter(isMarine)) : value.marineLength
  const limit = section ? Math.min(curveSpeedKmh(radius), ...section.section.pieces.map((piece) =>
    piece.method ? HKD.methods[piece.method].speedKmh : ENGINEERING.designSpeedKmh)) : value.limit
  const travel = section && radius !== 0 ? trackProfile(section.section, TRAIN_SPEED, 1).duration : value.travel
  const error = quote.error === 'waterAlignmentEnd' ? quote.error : value.error
  const invalid = value.error === 'curve' || value.error === 'turnoutGeometry' || value.error === 'loopShape'
  const warning = error === 'curve' ? game.hongKong ? t('service.invalidCurve') : t('engineering.invalidRadius', { minimum: ENGINEERING.minimumRadius }) :
    error && error !== 'needsStops' && (error !== 'turnoutMissing' || draft.turnout && !draft.relocatingTurnout) ? t('error.' + error) :
    draft.control ? t('engineering.moveControl') :
    !game.hongKong && draft.pending.length ? t('engineering.finishControl') : undefined
  const label = draft.name || (existing ? lineLabel(existing, t, false, game) : draft.branch ? t('topology.chooseMain') :
    t('line.defaultName', { number: Math.max(0, ...game.lines.map((line) => line.number)) + 1 }))
  const metric = [
    ['length', t('common.metros', { value: number(unitsToMeters(length) / 1000, locale, section ? 2 : 1) })],
    ['radius', radius === null ? t('engineering.straight') : t('map.meters', { value: curveRadiusText(radius, ENGINEERING.restrictedRadius, locale) })],
    ['design', t('train.kmh', { value: number(ENGINEERING.designSpeedKmh, locale) })],
    ['limit', invalid ? '—' : t('train.kmh', { value: number(limit, locale) })],
    ['travel', invalid || !travel ? '—' : t('common.minutes', { value: number(travel, locale) })],
    ['cost', gameMoney(game, value.cost, locale)],
  ]
  const mode = draft.localSection ? t('workspace.editSection') : draft.branch ? t(draft.branchId ? 'topology.editBranch' : 'topology.branch') :
    draft.circular ? t('line.loop') : draft.kind === 'edit' ? t('line.edit') :
      existing ? t('engineering.extend', { line: label }) : t('engineering.create')
  if (!reviewing && connection && linked) return <section className="draw-controls connection-picker" data-testid="construction-connection"
    aria-label={t('calendar.connection')}>
    <div className="draw-title"><Route size={17}/><strong>{t('calendar.connection')}</strong></div>
    <span className="draw-line-name"><i style={{ background: linked.color }}/>{lineLabel(linked, t, false, game)}</span>
    {connection.candidates.length > 1 && <select aria-label={t('calendar.connectionLine')} value={linked.id}
      onChange={(event) => choose(event.target.value)}>
      {connection.candidates.map(({ lineId }) => {
        const line = game.lines.find((entry) => entry.id === lineId)!
        return <option key={lineId} value={lineId}>{lineLabel(line, t, false, game)}</option>
      })}
    </select>}
    <div className="dialog-actions">
      <button type="button" className="action-button primary" onClick={() => changeBuildType(false)}>{t('topology.newLine')}</button>
      <button type="button" className="action-button" disabled={linked.circular || !location}
        onClick={() => changeBuildType(true)}>{t('topology.branch')}</button>
      <button type="button" className="action-button" data-testid="finish-drawing" onClick={commit}>{t('workspace.finish')}</button>
    </div>
    {(linked.circular || !location) && <p className="draw-tip">{t(linked.circular ? 'error.loopNoBranch' : 'error.turnoutMissing')}</p>}
  </section>
  return <section className={'draw-controls' + (invalid || error === 'waterAlignmentEnd' ? ' invalid' : '')} aria-label={t('engineering.planning')} data-testid="draw-controls">
    <div className="draw-controls-heading">
      <div className="draw-title"><Route size={17}/><div><strong>{reviewing ? t(constructionBlocked ? 'workspace.review' : 'workspace.ready') : mode}</strong><span className="draw-line-name">
        <i style={{ background: draft.color }}/>{label}</span></div></div>
      <div className="draw-buttons">
        {!reviewing && game.hongKong && !draft.localStation && <MethodSelector value={draft.localSection ?
          draft.methods?.[draft.localSection] ?? quote.rows.find(({ section }) => section.from + '|' + section.to === draft.localSection)?.section.method ??
          draft.method : draft.method} change={changeMethod}/>}
        {!reviewing && !game.hongKong && draft.stops.length > 0 && !draft.control && <button type="button" className="draw-control"
          onClick={toggleControl} aria-pressed={Boolean(draft.placingControl)}
          aria-label={t(draft.placingControl ? 'engineering.cancelControl' : 'engineering.placeControl')}
          title={t(draft.placingControl ? 'engineering.cancelControl' : 'engineering.placeControl')}><Diamond size={15}/></button>}
        {reviewing ? <>
          {!draft.circular && <button type="button" className="action-button" onClick={resume}>{t('workspace.resume')}</button>}
          <button type="button" className="action-button" onClick={edit}>{t('workspace.edit')}</button>
          <button type="button" className="draw-cancel" title={t('workspace.discard')} onClick={discard}><X size={17}/><span>{t('workspace.discard')}</span></button>
        </> : <button type="button" title={t('common.cancel')} aria-label={t('common.cancel')} className="draw-cancel" onClick={cancel}><X size={17}/><span>{t('common.cancel')}</span></button>}
        {!reviewing && draft.localSection && <button type="button" className="action-button" onClick={repair}>{t('workspace.repair')}</button>}
        <button type="button" className="draw-finish" onClick={commit} data-testid={reviewing ? 'confirm-construction' : 'finish-drawing'}
          disabled={reviewing && constructionBlocked}>
          <Check size={17}/>{t(reviewing ? draft.kind === 'edit' ? 'line.apply' : 'workspace.build' : 'workspace.finish')}</button>
      </div>
    </div>
    {!reviewing && !draft.localStation && !draft.localSection && draft.kind === 'draw' && (game.hongKong || choices.length > 0) && <div className="draw-mode-selectors">
      {game.hongKong && draft.kind === 'draw' && <select data-testid="construction-type" value={draft.branch ? 'branch' : 'line'}
        aria-label={t('topology.buildType')} disabled={Boolean(draft.stops.length || draft.pending.length)}
        onChange={(event) => changeBuildType(event.target.value === 'branch')}>
        <option value="line">{t('topology.newLine')}</option><option value="branch">{t('topology.branch')}</option>
      </select>}
      {draft.branch && draft.kind === 'draw' && <select data-testid="branch-owner" value={draft.id ?? ''}
        aria-label={t('topology.chooseMain')} disabled={Boolean(draft.stops.length || draft.pending.length)} onChange={(event) => choose(event.target.value)}>
        <option value="">{t('topology.chooseMain')}</option>
        {game.lines.filter((line) => line.stops.length > 1).map((line) => <option key={line.id} value={line.id}>
          {lineLabel(line, t, false, game)}{line.circular ? ' · ' + t('line.loop') : ''}</option>)}
      </select>}
      {!draft.branch && draft.kind === 'draw' && choices.length > 0 && <select value={draft.id ?? ''} onChange={(event) => choose(event.target.value)}
        aria-label={t('engineering.mode')}>
        <option value="">{t('engineering.create')}</option>
        {choices.map((line) => <option key={line.id} value={line.id}>{t('engineering.extend', { line: lineLabel(line, t, false, game) })}</option>)}
      </select>}
    </div>}
    {!reviewing && game.hongKong && !choosingTurnout && !draft.localSection && !draft.localStation && <div className="draw-placement">
      <div className="draw-placement-options" role="group" aria-label={t('hk.placementMode')}>
        <button type="button" aria-pressed={placingStation} disabled={Boolean(draft.control)} onClick={() => setPlacement(true)}>
          <MapPinPlus size={15} aria-hidden="true"/>{t('hk.addDraftStation')}
        </button>
        <button type="button" aria-pressed={!placingStation} disabled={Boolean(draft.control)} onClick={() => setPlacement(false)}>
          <Diamond size={15} aria-hidden="true"/>{t('hk.placeTrackControls')}
        </button>
      </div>
      <span className="draw-stop-count" data-testid="draft-stop-count" aria-live="polite">{t('panel.totalStops', { count: stopCount })}</span>
      {draft.kind === 'draw' && (!draft.id || draft.branch) && <label className="draw-schedule">
        <input type="checkbox" checked={Boolean(draft.scheduled)} onChange={(event) => schedule(event.target.checked)}/>
        {t('calendar.scheduleWorks')}
      </label>}
    </div>}
    {value.rows.length > 0 && <dl className="draw-metrics">
      {metric.map(([key, text]) => <div key={key}><dt>{t('engineering.' + key)}</dt>
        <dd style={key === 'radius' && radius !== null ? { color: trackColors[invalid ? 'invalid' : draft.branch && radius < ENGINEERING.restrictedRadius ?
          'caution' : radiusStatus(radius, !!game.hongKong)] } : undefined}>{text}</dd></div>)}
    </dl>}
    {!!marineLength && <p className="draw-tip" data-testid="marine-length">{t('calendar.marinePreview', {
      length: number(unitsToMeters(marineLength) / 1000, locale, 2),
    })}</p>}
    <div className={'draw-tip' + (warning ? ' draw-warning' : '')}>
      <span data-testid={closing ? 'loop-snap-tip' : draft.branch ? 'branch-preview-status' : undefined}>
        {closing && !warning ? t(existing?.branches?.length ? 'error.branchedNoLoop' : 'topology.closeLoop') :
          warning ?? (reviewing ? t(constructionBlocked ? 'workspace.review' : 'workspace.ready') :
          draft.localSection ? t('workspace.localControls') : choosingTurnout ? t(draft.id ? 'topology.pickTurnout' : 'topology.pickMain') :
          draft.branch && value.rows.length > 0 ? t(value.restrictions.length ? 'topology.branchSlow' : 'topology.branchReady') :
          draft.circular ? t('topology.loopClosed') :
          game.hongKong && value.restrictions.length ? t('service.restrictions', { count: value.restrictions.length }) :
        game.hongKong ? t(placingStation ? 'hk.placeDraftStation' : draft.kind === 'edit' ? 'hk.editControls' : 'hk.placeTrackControlHint') :
        draft.stops.length ? t('engineering.nextPoint') : t('engineering.startAtStation'))}</span>
      {quote.error === 'curve' && quote.rows.some((row) => row.added && row.section.controls.length > 0) &&
        <button type="button" className="text-button" onClick={smooth}><WandSparkles size={15}/>{t('engineering.smooth')}</button>}
    </div>
  </section>
}
