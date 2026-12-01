import { AlertTriangle, LocateFixed, Route, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { sectionKey } from '../engine/alignment.ts'
import type { Action } from '../engine/actions.ts'
import { connectionNodes, serviceLength } from '../engine/networkEditing.ts'
import type { ConnectionSelection, quoteConnection, quoteThrough } from '../engine/networkEditing.ts'
import { branchStart } from '../engine/planning.ts'
import type { LineQuote } from '../engine/planning.ts'
import { ENGINEERING, unitsToMeters } from '../engine/track.ts'
import type { GameState, Line, Point } from '../engine/types.ts'
import { curveRadiusText, gameMoney, lineLabel, number, stationLabel, stationNameAt } from './format.ts'
import { activeGaps, draftPosition } from './interaction.ts'
import type { EditTarget, LineDraft } from './interaction.ts'

export function DraftIssues({ game, draft, quote, modify }: {
  game: GameState; draft: LineDraft; quote: LineQuote; modify: (target: EditTarget, point?: Point) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const stationName = (id: string) => {
    const station = game.stations.find((stop) => stop.id === id) ?? quote.newStations.find((stop) => stop.id === id)
    const point = draftPosition(game, draft, id)
    if (station) return stationLabel(game, station, t)
    if (point) return stationNameAt(game, point, t)
    return t(id === branchStart ? 'topology.turnout' : 'calendar.trackNode')
  }
  const gaps = activeGaps(game, draft)
  const location = (from: string, to: string) => t('line.corridorName', { from: stationName(from), to: stationName(to) })
  const blockers = quote.issues.filter(({ from, to }) => !gaps.some(([a, b]) => a === from && b === to))
  if (!blockers.length && !gaps.length && !quote.restrictions.length) return null
  return <section className="draft-issues" data-testid="draft-issues">
    <h3>{t('workspace.issues')}</h3>
    {blockers.map(({ error, from, to, point, station, distance, radius }, index) => {
      const section = from && to ? sectionKey(from, to) : undefined
      const title = section ? location(from!, to!) : station ? stationName(station) : t('workspace.section')
      const fix = error === 'tooClose' ? 'fixDistance' : station ? 'fixSite' : 'fixCurve'
      const measured = distance !== undefined ? t('map.meters', { value: number(unitsToMeters(distance), locale, 2) }) :
        radius !== undefined ? t('map.meters', { value: curveRadiusText(radius, ENGINEERING.restrictedRadius, locale) }) : ''
      return <button key={index} type="button" className="draft-issue blocking" data-testid="draft-blocker" data-error={error}
        onClick={() => section ? modify({ type: 'draftSection', key: section }, point) : station && modify({ type: 'station', id: station }, point)}>
        <LocateFixed size={15}/><span><strong>{title}</strong>
          <small>{t('workspace.blocking')} · {t('error.' + error)} {measured}</small><small>{t('workspace.' + fix)}</small></span>
      </button>
    })}
    {gaps.map(([from, to]) => <button key={from + to} type="button" className="draft-issue blocking" data-testid="draft-gap"
      onClick={() => modify({ type: 'draftSection', key: sectionKey(from, to) }, draftPosition(game, draft, from) ?? quote.turnout?.point)}>
      <LocateFixed size={15}/><span><strong>{location(from, to)}</strong>
        <small>{t('workspace.gap')}</small><small>{t('workspace.fixGap')}</small></span>
    </button>)}
    {quote.restrictions.map(({ from, to, point, radius }, index) => <button key={index} type="button" className="draft-issue caution"
      onClick={() => modify({ type: 'draftSection', key: sectionKey(from, to) }, point)}>
      <AlertTriangle size={15}/><span><strong>{location(from, to)}</strong><small>{t('map.meters', {
        value: curveRadiusText(radius, ENGINEERING.restrictedRadius, locale),
      })} · {t('workspace.warning')}</small></span>
    </button>)}
  </section>
}

export function DemolitionPanel({ game, target, run, draft, clearDraftTrack, clearDraftControl, clearBuiltControl, clearDraftStation }: {
  game: GameState; target?: EditTarget; run: (command: Action, title: string) => void; draft?: LineDraft
  clearDraftTrack: (key: string) => void; clearDraftControl: () => void; clearDraftStation: (id: string) => void
  clearBuiltControl: () => void
}) {
  const { t } = useTranslation()
  const line = target?.type === 'section' ? game.lines.find((entry) => entry.id === target.id) : undefined
  const station = target?.type === 'station' ? game.stations.find((entry) => entry.id === target.id) : undefined
  const services = station ? game.lines.filter((entry) => entry.stops.includes(station.id) ||
    entry.branches?.some((branch) => branch.stops.includes(station.id))) : []
  const stationName = (id: string) => {
    const entry = game.stations.find((stop) => stop.id === id)
    return entry ? stationLabel(game, entry, t) : t('calendar.trackNode')
  }
  return <div className="detail-panel workspace-panel">
    <h2><Trash2 size={19}/>{t('workspace.demolition')}</h2>
    {!target && <p className="small-hint">{t('workspace.removeTool')}</p>}
    {line && target?.type === 'section' && <>
      <p>{lineLabel(line, t, false, game)} · {t('line.corridorName', { from: stationName(target.from), to: stationName(target.to) })}</p>
      <button className="action-button danger" onClick={() => run({ type: 'removeSection', id: line.id, branchId: target.branchId, index: target.index },
        t('workspace.removeTrack'))}>{t('workspace.removeTrack')}</button>
      {target.branchId && <button className="action-button danger" onClick={() => run({ type: 'removeBranch', id: line.id, branchId: target.branchId! },
        t('topology.removeBranch'))}>{t('topology.removeBranch')}</button>}
      <button className="action-button danger" onClick={() => run({ type: 'removeLine', id: line.id }, t('workspace.removeService'))}>{t('workspace.removeService')}</button>
    </>}
    {station && <>
      <h3>{stationLabel(game, station, t)}</h3>
      <p>{services.map((entry) => lineLabel(entry, t, false, game)).join(' / ')}</p>
      {services.map((entry) => <button key={entry.id} className="action-button" onClick={() =>
        run({ type: 'skipStop', id: station.id, lineId: entry.id }, t('workspace.stopOnly'))}>
        {t('workspace.stopOnly')} · {lineLabel(entry, t, false, game)}
      </button>)}
      <button className="action-button danger" onClick={() => run({ type: 'removeStation', id: station.id }, t('workspace.keepTrack'))}>
        {t('workspace.keepTrack')}
      </button>
      <button className="action-button danger" onClick={() => run({ type: 'removeStationTracks', id: station.id }, t('workspace.stationAndTracks'))}>
        {t('workspace.stationAndTracks')}
      </button>
    </>}
    {target?.type === 'draftSection' && <button className="action-button danger" onClick={() => clearDraftTrack(target.key)}>{t('workspace.removeDraftSection')}</button>}
    {target?.type === 'control' && <button className="action-button danger" onClick={clearDraftControl}>{t('engineering.removeControl')}</button>}
    {target?.type === 'builtControl' && <button className="action-button danger" onClick={clearBuiltControl}>{t('engineering.removeControl')}</button>}
    {target?.type === 'station' && draft?.proposed[target.id] && <button className="action-button danger" onClick={() => clearDraftStation(target.id)}>
      {t('workspace.removeDraftStation')}
    </button>}
    {target?.type === 'connection' && <button className="action-button danger" onClick={() => run({ type: 'removeConnection', id: target.id },
      t('workspace.removePhysical'))}>{t('workspace.removePhysical')}</button>}
  </div>
}

export function ThroughPanel({ game, value, keep, change, setKeep, quote, physical, submit }: {
  game: GameState; value: ConnectionSelection; keep: string; change: (next: ConnectionSelection) => void; setKeep: (id: string) => void
  quote?: ReturnType<typeof quoteThrough>; physical?: ReturnType<typeof quoteConnection>; submit: (merge: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const first = game.lines.find((line) => line.id === value.first)
  const second = game.lines.find((line) => line.id === value.second)
  const lines = game.lines.filter((line) => line.stops.length >= 2)
  const name = (line: Line) => lineLabel(line, t, false, game)
  const nodeName = (id: string) => {
    const station = game.stations.find((entry) => entry.id === id)
    return station ? stationLabel(game, station, t) : t('workspace.junction', { number: id.split('-').at(-1) })
  }
  const length = (value: number) => t('common.metros', { value: number(unitsToMeters(value) / 1000, locale, 2) })
  const fare = (value: number) => gameMoney(game, value, locale, false)
  const affected = new Set([first?.id, second?.id])
  const passengers = quote?.line ? [...Object.values(game.queues).flat(), ...game.trains.flatMap((train) => train.loads)]
    .reduce((sum, group) => sum + (group.legs.some((leg) => affected.has(leg.lineId)) ? group.count : 0), 0) : 0
  return <div className="detail-panel workspace-panel" data-testid="through-panel">
    <h2><Route size={19}/>{t('workspace.through')}</h2>
    <p className="small-hint">{t('workspace.pickThrough')}</p>
    {([['first', 'from', first, 'firstLine', 'firstNode'], ['second', 'to', second, 'secondLine', 'secondNode']] as const).map(
      ([lineKey, nodeKey, owner, label, nodeLabel]) => <div key={lineKey}>
        <label className="select-field">{t('workspace.' + label)}
          <select data-testid={'through-' + lineKey} value={value[lineKey]} onChange={(event) =>
            change({ ...value, [lineKey]: event.target.value, [nodeKey]: '' })}>
            <option value="">{t('workspace.none')}</option>
            {lines.filter((line) => line.id !== (lineKey === 'first' ? value.second : value.first)).map((line) =>
              <option key={line.id} value={line.id}>{name(line)}</option>)}
          </select>
        </label>
        {owner && <label className="select-field">{t('workspace.' + nodeLabel)}
          <select data-testid={'through-' + nodeKey} value={value[nodeKey]} onChange={(event) => change({ ...value, [nodeKey]: event.target.value })}>
            <option value="">{t('workspace.none')}</option>
            {connectionNodes(game, owner).map((node) => <option key={node} value={node}>{nodeName(node)}</option>)}
          </select>
        </label>}
      </div>)}
    {first && second && <label className="select-field">{t('workspace.keepLine')}
      <select data-testid="through-keep" value={keep || first.id} onChange={(event) => setKeep(event.target.value)}>
        {[first, second].map((line) => <option key={line.id} value={line.id}>{name(line)}</option>)}
      </select>
    </label>}
    {quote?.line ? <>
      <strong data-testid="through-linked">{t('workspace.linked')}</strong>
      <p className="through-proposal"><i style={{ background: quote.line.color }}/>{name(quote.line)}</p>
      <dl className="construction-budget">
        <div><dt>{t('workspace.throughLength')}</dt><dd>{length(serviceLength(quote.line))}</dd></div>
        <div><dt>{t('line.cost')}</dt><dd>{fare(quote.cost)}</dd></div>
        <div><dt>{t('workspace.queuedAffected')}</dt><dd>{number(passengers, locale, 0)}</dd></div>
      </dl>
      <h3>{t('workspace.futureStops')}</h3>
      <p data-testid="through-stops">{quote.line.stops.map(nodeName).join(' → ')}</p>
      <h3>{t('workspace.throughRoutes')}</h3>
      <p>{t(quote.line.circular ? 'line.loop' : 'workspace.directRoute')}</p>
      {quote.line.branches?.map((branch) => <p key={branch.id}>{t('workspace.throughBranch', { station: nodeName(branch.stops.at(-1)!) })}</p>)}
      <button className="action-button primary" onClick={() => submit(true)}>{t('workspace.merge')}</button>
    </> : quote?.error && <p className="inline-warning">{t('workspace.' + quote.error)}</p>}
    {physical?.section && !quote?.line && <>
      <dl className="construction-budget"><div><dt>{t('line.cost')}</dt><dd>{fare(physical.cost)}</dd></div>
        <div><dt>{t('engineering.radius')}</dt><dd>{physical.radius === null ? t('engineering.straight') :
          t('map.meters', { value: curveRadiusText(physical.radius, ENGINEERING.restrictedRadius, locale) })}</dd></div></dl>
      {physical.radius !== null && physical.radius < ENGINEERING.restrictedRadius && <p className="small-hint">{t('workspace.warning')}</p>}
      <button className="action-button" onClick={() => submit(false)}>{t('workspace.connector')}</button>
    </>}
  </div>
}
