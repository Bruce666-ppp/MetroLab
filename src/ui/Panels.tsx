import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, Check, ChevronRight, CirclePlus, Flag, MapPin, MapPinPlus, Pencil,
  Play, Plus, Route, TrainFront, Trash2, X } from 'lucide-react'
import { HEADWAYS, maxNameLength } from '../engine/actions.ts'
import type { Action } from '../engine/actions.ts'
import { districtDetails, gameMetrics, lineDetails, networkReach } from '../engine/analytics.ts'
import { allTrack, sectionKey } from '../engine/alignment.ts'
import { getCity } from '../engine/city.ts'
import { canAfford, HKD, interchangePrice, milestoneValue, milestones, trainPrice, trainRefund, upgradePrice } from '../engine/economy.ts'
import { calendarDayType } from '../engine/calendar.ts'
import { historicalProfile, historicalZone } from '../engine/hkHistory.ts'
import { activityPopulation, demandDirections, tripPurposes } from '../engine/hongKongDemand.ts'
import type { TripPurpose } from '../engine/hongKongDemand.ts'
import { LINE_COLORS, nextStop, stationCapacity, stationPreview, trainLoad } from '../engine/network.ts'
import { branchStart, waterTrackEnds } from '../engine/planning.ts'
import type { LineQuote, quoteInsertion } from '../engine/planning.ts'
import { railPathKey, railReuseOptions, railUsers } from '../engine/rails.ts'
import { stock, vehiclePrice } from '../engine/rollingStock.ts'
import { clockwise, lineStationIds, routeFor } from '../engine/services.ts'
import { movingService, runningBand } from '../engine/servicePlan.ts'
import { stationOperatingState, stationPassengerCounts } from '../engine/stations.ts'
import type { StationNetwork, StationNode } from '../engine/stations.ts'
import { ENGINEERING, pointOnTrack, trackLength, unitsPerMinuteToKmh, unitsToMeters } from '../engine/track.ts'
import { trainJourneyInfo, trainPosition } from '../engine/trains.ts'
import { serviceOpen } from '../engine/works.ts'
import type { GameState, Line, LineBranch, Point, Train } from '../engine/types.ts'
import { LineBadge } from './Chrome.tsx'
import { ConstructionBudget, CurveRestrictions, MethodSelector } from './Engineering.tsx'
import { dateLabel, districtLabel, gameMoney, lineLabel, number, percent, stationLabel, stationNameAt, timeLabel, trainCode } from './format.ts'
import { activeGaps, editControl, isReview, placesHongKongStation } from './interaction.ts'
import type { EditTarget, LineDraft } from './interaction.ts'
import { DraftIssues } from './WorkspacePanel.tsx'
import { OperationsManager } from './OperationsManager.tsx'

export function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return <button type="button" className="back-button" onClick={onClick}><ArrowLeft size={15}/>{t('common.back')}</button>
}

function DataGrid({ values }: { values: [string, ReactNode][] }) {
  return <dl className="data-grid">{values.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

function ActionButton({ children, onClick, disabled, kind }: {
  children: ReactNode; onClick: () => void; disabled?: boolean; kind?: 'primary' | 'danger'
}) {
  return <button type="button" className={'action-button' + (kind ? ' ' + kind : '')} onClick={onClick} disabled={disabled}>{children}</button>
}

export function Rows({ entries }: { entries: [ReactNode, ReactNode][] }) {
  return <dl className="data-rows">{entries.map(([label, value], i) =>
    <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

const stationListPage = 48

export function NetworkOverview({ game, network, metrics, guidance, create, pickLine, pickStation, start }: {
  game: GameState; network: StationNetwork; metrics: ReturnType<typeof gameMetrics>; guidance: boolean
  create: () => void; pickLine: (id: string) => void; pickStation: (id: string) => void; start: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [stationLimit, setStationLimit] = useState(stationListPage)
  const step = game.stations.length < 2 ? 0 : !game.lines.length ? 1 : !metrics.fleet ? 2 : game.lifetime.arrived === 0 ? 3 : 4
  const guide = [
    { key: 'station', action: create, icon: MapPinPlus },
    { key: 'line', action: create, icon: Route },
    { key: 'fleet', action: () => pickLine(game.lines[0].id), icon: TrainFront },
    { key: 'run', action: start, icon: Play },
  ][step]
  return <div className="network-panel">
    <div className="panel-heading">
      <h2>{t('panel.networkTitle')}</h2>
      <div className="network-totals">
        <span>{t('panel.totalStops', { count: game.stations.length })}</span>
        <span>{t('panel.totalLines', { count: game.lines.length })}</span>
        <span>{t('panel.totalTrains', { count: metrics.fleet })}</span>
      </div>
    </div>
    {game.hongKong && !game.lines.length && <p className="network-intro">{t('hk.blankNetwork')}</p>}
    {!game.hongKong && guidance && guide && <section className="guide-card">
      <div className="guide-top"><span><Flag size={14}/>{t('guide.heading')}</span><span>{t('guide.progress', { step: step + 1 })}</span></div>
      <div className="guide-progress" aria-hidden="true">{[0, 1, 2, 3].map((i) => <i key={i} className={i <= step ? 'complete' : ''}/>)}</div>
      <h3>{t('guide.' + guide.key + 'Title')}</h3><p>{t('guide.' + guide.key + 'Text')}</p>
      <ActionButton onClick={guide.action}><guide.icon size={15}/>{t('guide.' + guide.key + 'Action')}</ActionButton>
    </section>}
    {game.funds < 0 && game.mode === 'career' && <p className="inline-warning">{t('panel.budgetWarning')}</p>}
    <section className="panel-section">
      <div className="section-heading"><h3>{t('panel.lines')}</h3>
        <button type="button" className="text-button" onClick={create}><Plus size={16}/>{t('panel.newLine')}</button>
      </div>
      {game.lines.length ? game.lines.map((line) => <button type="button" className="entity-row" key={line.id} onClick={() => pickLine(line.id)}>
        <LineBadge line={line}/><span><strong>{lineLabel(line, t, false, game)}</strong><small>
          {t('panel.lineSummary', { stops: lineStationIds(line).length, trains: game.trains.filter((train) =>
            train.lineId === line.id && movingService(line, train, game.minute)).length })}
        </small></span><ChevronRight size={15}/>
      </button>) : <p className="section-empty">{t('panel.noLines')}</p>}
    </section>
    <section className="panel-section">
      <div className="section-heading"><h3>{t('panel.stations')}</h3></div>
      {game.stations.length ? game.stations.slice(0, stationLimit).map((station) => <button type="button" className="entity-row compact-row" key={station.id} onClick={() => pickStation(station.id)}>
        <span className={'station-list-mark' + (network.get(station.id)?.interchange ? ' transfer' : '')}/><span>{stationLabel(game, station, t)}</span><ChevronRight size={15}/>
      </button>) : <p className="section-empty">{t('panel.noStations')}</p>}
      {stationLimit < game.stations.length && <button type="button" className="text-button" onClick={() => setStationLimit(stationLimit + stationListPage)}>
        {t('stationNode.showMore')}
      </button>}
    </section>
    {game.mode === 'career' && !game.hongKong && <section className="panel-section goals">
      <div className="section-heading"><h3>{t('panel.goals')}</h3></div>
      {milestones.map((milestone) => {
        const complete = game.milestones.includes(milestone.id)
        const value = milestoneValue(game, metrics.coverage, milestone.metric)
        return <div className="goal-item" key={milestone.id}>
          <div><span>{complete && <Check size={13}/>} {t('milestone.' + milestone.id)}</span><strong>{gameMoney(game, milestone.reward, locale)}</strong></div>
          <progress max={milestone.target} value={complete ? milestone.target : Math.min(value, milestone.target)} aria-label={t('milestone.' + milestone.id)} />
        </div>
      })}
    </section>}
  </div>
}

export function StationPanel({ game, node, network, reach, playing, back, act, pickLine, pickStation, move, remove }: {
  game: GameState; node: StationNode; network: StationNetwork; reach: ReturnType<typeof networkReach>; playing: boolean; back: () => void
  act: (action: Action) => boolean; pickLine: (id: string) => void; pickStation: (id: string) => void; move: () => void; remove: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const { station, services, neighbors, kind, interchange: transfer } = node
  const name = stationLabel(game, station, t)
  const [rename, setRename] = useState(station.names?.en ?? station.name)
  const [renameChinese, setRenameChinese] = useState(station.names?.zh ?? '')
  const preview = stationPreview(getCity(game.cityId), game, station.position, station.id)
  const lineById = new Map(game.lines.map((line) => [line.id, line]))
  const operating = stationOperatingState(node, lineById, reach.served.has(station.id))
  const scheduled = !!game.hongKong && operating === 'operating' && !game.trains.some((train) => {
    const line = lineById.get(train.lineId)
    return line && movingService(line, train, game.minute) && routeFor(line, train.routeId)?.stops.includes(station.id)
  })
  const activity = stationPassengerCounts(game, station.id)
  const gateCounts: [ReactNode, ReactNode][] = game.hongKong ? [
    [t('station.entered'), number(activity.entered, locale)], [t('station.exited'), number(activity.exited, locale)],
    [t('hk.peakBoardings'), number(activity.peakBoarded, locale)],
    [t('station.boardingDenied'), number(activity.boardingDenied, locale)], [t('station.entryDenied'), number(activity.entryDenied, locale)],
  ] : []
  if (game.hongKong) {
    const waits = services.flatMap(({ lineId }) => {
      const line = lineById.get(lineId)!
      return lineDetails(game, line).services.filter((entry) => routeFor(line, entry.routeId)?.stops.includes(station.id))
        .map((entry) => entry.interval)
    })
      .filter((value): value is number => value !== undefined)
    gateCounts.push([t('hk.averageWait'), waits.length ? t('common.minutes', { value: number(Math.min(...waits) / 2, locale, 1) }) : '—'])
  }
  const interchange = interchangePrice(game)
  return <div className="detail-panel" data-testid="station-detail" data-id={station.id}>
    <BackButton onClick={back}/>
    <div className="detail-heading">
      <span className="detail-icon"><MapPin size={22}/></span>
      <div><p className="section-label">{t('stationNode.kind.' + kind)} · {t('station.level', { level: station.level })}</p><h2>{name}</h2></div>
    </div>
    <div className="status-label"><span className={operating === 'operating' && !scheduled ? 'active-dot' : 'paused-dot'}/>
      <span>{t(scheduled ? 'operations.scheduled' : 'stationNode.operating.' + operating)}</span>
      <span className="secondary-status">{t('stationNode.' + node.construction)}</span>
    </div>
    {station.names && <p className="station-other-name">{locale === 'zh-HK' ? station.names.en : station.names.zh}</p>}
    {playing && <form className={'rename-form' + (station.names ? ' bilingual-rename' : '')} onSubmit={(event) => {
      event.preventDefault()
      act({ type: 'renameStation', id: station.id, name: rename, ...(station.names ? { chinese: renameChinese } : {}) })
    }}>
      <input aria-label={t(station.names ? 'hk.englishName' : 'station.name')} placeholder={station.names?.en ?? name}
        value={rename} maxLength={maxNameLength} onChange={(event) => setRename(event.target.value)} />
      {station.names && <input aria-label={t('hk.chineseName')} placeholder={station.names.zh}
        value={renameChinese} maxLength={maxNameLength} onChange={(event) => setRenameChinese(event.target.value)}/>}
      <button type="submit" title={t('station.rename')} aria-label={t('station.rename')}
        disabled={rename === (station.names?.en ?? station.name) && renameChinese === (station.names?.zh ?? '')}><Check size={17}/></button>
    </form>}
    <DataGrid values={[
      [t('station.population'), number(preview.population, locale)],
      [t('station.jobs'), number(preview.jobs, locale)],
      [t('station.waiting'), number(activity.waiting, locale)],
      [t('station.capacity'), number(stationCapacity(station), locale)],
      [t('station.catchment'), t('map.meters', { value: number(unitsToMeters(preview.radius), locale) })],
      [t('station.demand'), number(activity.requested, locale)],
    ]} />
    <Rows entries={[[t('station.boarded'), number(activity.boarded, locale)],
      [t('station.alighted'), number(activity.alighted, locale)],
      ...gateCounts,
      [t('hk.transfers'), number(activity.transferred, locale)]]}/>
    <section className="detail-section" data-testid="station-line-list">
      <div className="section-heading"><h3>{t(transfer ? 'hk.transferLines' : 'stationNode.serviceLines')}</h3></div>
      {services.length ? services.map(({ lineId, terminal }) => {
        const line = lineById.get(lineId)!
        return <button type="button" className="entity-row compact-row" key={lineId} onClick={() => pickLine(lineId)}>
          <LineBadge line={line}/><span>{lineLabel(line, t, false, game)}
            {terminal && kind !== 'terminal' && <small>{t('stationNode.kind.terminal')}</small>}</span><ChevronRight size={15}/>
        </button>
      }) : <p className="section-empty">{t('service.unserved')}</p>}
    </section>
    <section className="detail-section" data-testid="station-neighbors">
      <div className="section-heading"><h3>{t('stationNode.adjacent')}</h3></div>
      {neighbors.size ? [...neighbors].map(([id, lineIds]) => <button type="button" className="station-neighbor"
        key={id} onClick={() => pickStation(id)}>
        <span>{stationLabel(game, network.get(id)!.station, t)}</span>
        <span className="station-neighbor-lines">{lineIds.map((lineId) => <LineBadge key={lineId} line={lineById.get(lineId)!}/>)}</span>
        <ChevronRight size={15}/>
      </button>) : <p className="section-empty">{t('stationNode.noAdjacent')}</p>}
    </section>
    {playing && <div className="detail-actions">
      {kind === 'shared' && <><ActionButton kind="primary" disabled={!canAfford(game, interchange)}
        onClick={() => act({ type: 'interchange', id: station.id })}>
        <Route size={16}/>{t('station.buildTransfer')}<small>{gameMoney(game, interchange, locale)}</small>
      </ActionButton><p className="small-hint">{t('station.transferNote')}</p></>}
      {station.level < 3 && <ActionButton disabled={!canAfford(game, upgradePrice(station))}
        onClick={() => act({ type: 'upgradeStation', id: station.id })}>
        <CirclePlus size={17}/>{t('station.upgrade')}<small>{gameMoney(game, upgradePrice(station), locale)}</small>
      </ActionButton>}
      <ActionButton onClick={move}><MapPinPlus size={16}/>{t('station.move')}</ActionButton>
      <ActionButton kind="danger" onClick={remove}><Trash2 size={16}/>{t('station.demolish')}</ActionButton>
    </div>}
  </div>
}

export function LinePanel({ game, line, playing, back, station, edit, editBranch, removeBranch, act, pickTrain, remove, removeSection, editSection, addStation, projectHistory }: {
  game: GameState; line: Line; playing: boolean; back: () => void; station: (id: string) => void; edit: () => void
  act: (action: Action) => boolean; pickTrain: (id: string) => void; remove: () => void; removeSection: (index: number | 'head' | 'tail') => void
  addStation: () => void
  editBranch: (branch: LineBranch) => void
  removeBranch: (branch: LineBranch) => void
  editSection: (index: number | 'head' | 'tail', branch?: LineBranch) => void
  projectHistory?: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const { distance, trains, services, active, radius, limit, designSpeed, travel, cycle, interval, waiting, capacity, legacy } = lineDetails(game, line)
  const [fare, setFare] = useState(String(line.fare ?? HKD.fare))
  const [cut, setCut] = useState('')
  const [assignment, setAssignment] = useState('')
  const stats = game.hongKong?.lineActivity[line.id]
  const construction = line.works && !serviceOpen(line, game.minute) ? line.works : undefined
  const period = line.operations?.plan && runningBand(game, line.operations.plan)
  const runningTrains = trains.filter((train) => movingService(line, train, game.minute))
  const currentLoad = active ? runningTrains.reduce((sum, train) => sum + trainLoad(train), 0) /
    runningTrains.reduce((sum, train) => sum + train.capacity, 0) : undefined
  const fleetModels = [...new Set(trains.map((train) => train.vehicle ?
    stock[train.vehicle.model].name + ' · ' + t('operations.cars', { count: train.vehicle.cars }) : t('train.legacyModel')))]
  const service = line.stops.length >= 2
  const price = line.operations?.plan ? vehiclePrice(game, line.operations.plan) : trainPrice(game)
  const candidate = cut === 'head' || cut === 'tail' ? cut : cut ? Number(cut) : undefined
  const findSegment = (entry: typeof candidate) => entry === undefined ? undefined : typeof entry === 'number' ? line.track[entry] : line.openEnds?.[entry]
  const segment = findSegment(candidate) ? candidate! : line.track.length ? 0 : line.openEnds?.head ? 'head' : 'tail'
  const nameOf = (id: string) => stationLabel(game, game.stations.find((stop) => stop.id === id)!, t)
  const branchName = (branch: LineBranch) => t('topology.branchDestination', { station: nameOf(branch.stops.at(-1)!) })
  const directionName = (direction: 1 | -1) => t(clockwise(line, direction) ? 'topology.clockwise' : 'topology.counterclockwise')
  const trainRoute = (train: Train) => {
    const branch = line.branches?.find((entry) => entry.id === train.routeId)
    return line.circular ? directionName(train.loopDirection ?? train.direction) :
      branch ? branchName(branch) : line.branches?.length ? t('topology.mainService') : undefined
  }
  const selected = line.circular ? assignment === 'forward' ? { loopDirection: 1 as const } :
    assignment === 'reverse' ? { loopDirection: -1 as const } : {} :
    assignment === 'main' ? { main: true } : line.branches?.some((branch) => branch.id === assignment) ? { routeId: assignment } : {}
  return <div className="detail-panel" data-testid="line-detail" data-active={active} data-fleet={trains.length} data-interval={interval}>
    <BackButton onClick={back}/>
    <div className="detail-heading"><LineBadge line={line}/><div>
      <p className="section-label">{t('line.title')}{line.circular ? ' · ' + t('line.loop') : ''}</p><h2>{lineLabel(line, t, !playing, game)}</h2>
    </div></div>
    <div className="status-label"><span className={active ? 'active-dot' : 'paused-dot'}/>{t(construction ? 'calendar.underConstruction' :
      line.suspended ? 'hk.suspended' : active ? 'line.active' : interval !== undefined ? 'operations.scheduled' :
        line.operations?.plan?.fleet && !period ? 'operations.closed' : 'line.planned')}</div>
    {construction && <div className="construction-progress"><progress className="work-progress" value={Math.max(0, game.minute - construction.start)}
      max={construction.end - construction.start}/><small>{t('calendar.opensOn', { date: dateLabel({ ...game, minute: construction.end }, locale) })}</small></div>}
    {projectHistory}
    {game.hongKong && !service && <div className="detail-actions">
      {playing && <ActionButton kind="primary" onClick={addStation}><MapPinPlus size={16}/>{t('hk.addStationsToTrack')}</ActionButton>}
      <p className="small-hint">{t('hk.unopened')}</p>
    </div>}
    <DataGrid values={[
      [t('line.distance'), t('common.metros', { value: number(unitsToMeters(distance) / 1000, locale) })],
      [t('metric.activeFleet'), active + ' / ' + trains.length],
      [t('engineering.radius'), radius === null ? t('engineering.straight') : t('map.meters', { value: number(radius, locale) })],
      [t('engineering.design'), t('train.kmh', { value: number(designSpeed, locale) })],
      [t('engineering.limit'), limit === undefined ? t('engineering.legacy') : t('train.kmh', { value: number(limit, locale) })],
      [t('engineering.travel'), t('common.minutes', { value: number(travel, locale) })],
    ]} />
    <Rows entries={[[t('engineering.cycle'), t('common.minutes', { value: number(cycle, locale) })],
      [t('engineering.effectiveHeadway'), interval === undefined ? '—' : t('common.minutes', { value: number(interval, locale) })],
      [t('engineering.capacity'), capacity === undefined ? '—' : number(Math.floor(capacity), locale)]]}/>
    {game.hongKong && <section className="detail-section">
      <div className="section-heading"><h3>{t('hk.linePerformance')}</h3></div>
      <Rows entries={[[t('panel.stations'), number(lineStationIds(line).length, locale)], [t('hk.lineCapital'), gameMoney(game, line.builtCost ?? 0, locale)],
        [t('operations.model'), fleetModels.join(', ') || '—'], [t('train.loadFactor'), percent(currentLoad, locale)],
        [t('hk.dailyBoardings'), number(stats?.boarded ?? 0, locale)], [t('hk.peakBoardings'), number(stats?.peak ?? 0, locale)],
        [t('calendar.journeys'), number(stats?.arrivals ?? 0, locale)], [t('station.boardingDenied'), number(stats?.boardDenied ?? 0, locale)],
        [t('operations.observedInterval'), stats?.countedIntervals ? t('common.minutes', {
          value: number((stats.intervalMinutes ?? 0) / stats.countedIntervals, locale, 1) }) : '—'],
        [t('hk.peakLoad'), percent(stats?.load ?? 0, locale)],
        [t('hk.averageWait'), waiting === undefined ? '—' : t('common.minutes', { value: number(waiting, locale) })],
        [t('analysis.fares'), gameMoney(game, stats?.fares ?? 0, locale)], [t('analysis.expenses'), gameMoney(game, stats?.expenses ?? 0, locale)],
        [t('metric.operatingToday'), gameMoney(game, (stats?.fares ?? 0) - (stats?.expenses ?? 0), locale)]]}/>
    </section>}
    {legacy && <p className="inline-warning">{t('engineering.legacyWarning', { minimum: ENGINEERING.minimumRadius })}</p>}
    {game.hongKong && allTrack(line).some((section) => waterTrackEnds(section).length) &&
      <p className="inline-warning">{t('error.waterAlignmentEnd')}</p>}
    {playing && <ActionButton onClick={edit}><Pencil size={16}/>{t('line.edit')}</ActionButton>}
    {playing && game.hongKong && service && !construction && <OperationsManager game={game} line={line} act={act}/>}
    <section className="detail-section">
      <div className="section-heading"><h3>{t('line.fleet')}</h3></div>
      {playing && service && !line.operations?.plan && <label className="select-field">{t('line.headway')}
        <select value={line.headway} onChange={(event) => act({ type: 'headway', id: line.id, headway: Number(event.target.value) })}>
          {HEADWAYS.map((headway) => <option key={headway} value={headway}>{t('common.minutes', { value: number(headway, locale) })}</option>)}
        </select>
      </label>}
      {playing && service && !line.operations?.plan && <p className="small-hint">{t('line.headwayHint')}</p>}
      {line.circular && <Rows entries={services.map((entry) => [directionName(entry.direction),
        entry.interval === undefined ? '—' : t('common.minutes', { value: number(entry.interval, locale) })])}/>}
      {playing && service && game.hongKong && <>
        {!game.fareBook && <form className="fare-form" onSubmit={(event) => { event.preventDefault(); act({ type: 'fare', id: line.id, fare: Number(fare) }) }}>
          <label>{t('hk.baseFare')}<input type="number" value={fare} required min={HKD.minimumFare} max={HKD.maximumFare}
            step="1" onChange={(event) => setFare(event.target.value)}/></label>
          <button type="submit" className="action-button" disabled={fare === '' || Number(fare) === line.fare}>{t('common.confirm')}</button>
        </form>}
        <ActionButton onClick={() => act({ type: 'service', id: line.id, running: Boolean(line.suspended) })}>
          {t(line.suspended ? 'hk.resumeService' : 'hk.suspendService')}
        </ActionButton>
      </>}
      {trains.map((train) => <button type="button" className="entity-row compact-row" onClick={() => pickTrain(train.id)} key={train.id}>
        <TrainFront size={17}/><span><strong>{trainCode(train)}</strong><small>
          {train.vehicle && <>{t('operations.cars', { count: train.vehicle.cars })} · </>}
          {train.retiring ? t('operations.retiring') : train.reserve ? t('operations.reserve') :
            movingService(line, train, game.minute) ? trainLoad(train) + ' / ' + train.capacity : t('train.waiting')}
          {trainRoute(train) && ' · ' + trainRoute(train)}
        </small></span><ChevronRight size={15}/>
      </button>)}
      {!trains.length && service && <p className="section-empty">{t('line.noTrains')}</p>}
      {playing && (line.circular || Boolean(line.branches?.length)) && <label className="select-field">{t('topology.trainRoute')}
        <select data-testid="train-route" value={assignment} onChange={(event) => setAssignment(event.target.value)}>
          <option value="">{t('topology.autoRoute')}</option>
          {line.circular ? <><option value="forward">{directionName(1)}</option><option value="reverse">{directionName(-1)}</option></> :
            <><option value="main">{t('topology.mainService')}</option>{line.branches?.map((branch) =>
              <option key={branch.id} value={branch.id}>{branchName(branch)}</option>)}</>}
        </select>
      </label>}
      {playing && service && <ActionButton kind="primary" onClick={() => act({ type: 'buyTrain', id: line.id, ...selected })} disabled={!canAfford(game, price)}>
        <Plus size={17}/>{t('line.buy')}<small>{gameMoney(game, price, locale)}</small>
      </ActionButton>}
    </section>
    {playing && game.hongKong && (line.track.length > 0 || line.openEnds?.head || line.openEnds?.tail) && <details className="section-methods">
      <summary>{t('hk.trackSection')}</summary>
      <label className="select-field">{t('hk.trackSection')}<select aria-label={t('hk.trackSection')}
        value={segment} onChange={(event) => setCut(event.target.value)}>
        {line.openEnds?.head && <option value="head">{t('hk.startApproach')}</option>}
        {line.track.map((part, i) => <option value={i} key={sectionKey(part.from, part.to)}>{t('line.corridorName', {
          from: stationLabel(game, game.stations.find((stop) => stop.id === part.from)!, t),
          to: stationLabel(game, game.stations.find((stop) => stop.id === part.to)!, t),
        })}</option>)}
        {line.openEnds?.tail && <option value="tail">{t('hk.endApproach')}</option>}
      </select></label>
      <ActionButton onClick={() => editSection(segment)}><Pencil size={15}/>{t('workspace.editSection')}</ActionButton>
      <ActionButton kind="danger" onClick={() => removeSection(segment)}><Trash2 size={15}/>{t('hk.removeSection')}</ActionButton>
    </details>}
    <section className="detail-section">
      <div className="section-heading"><h3>{t('line.stopOrder')}</h3></div>
      <ol className="route-order" style={{ '--line-color': line.color } as React.CSSProperties}>
        {line.stops.map((id) => <li key={id}><button type="button" onClick={() => station(id)}>{stationLabel(game, game.stations.find((stop) => stop.id === id)!, t)}</button></li>)}
      </ol>
    </section>
    {line.branches?.map((branch) => {
      const route = routeFor(line, branch.id)!
      const interval = services.find((entry) => entry.routeId === branch.id)?.interval
      return <section className="detail-section branch-detail" key={branch.id} data-testid="branch-detail" data-branch={branch.id}>
        <div className="section-heading"><h3>{branchName(branch)}</h3></div>
        <p className="small-hint">{t('line.corridorName', { from: nameOf(route.stops[0]), to: nameOf(route.stops.at(-1)!) })}</p>
        <Rows entries={[[t('hk.lineCapital'), gameMoney(game, branch.builtCost, locale)], [t('engineering.effectiveHeadway'),
          interval === undefined ? '—' : t('common.minutes', { value: number(interval, locale) })]]}/>
        {branch.works && branch.works.end > game.minute && <p className="small-hint">{t('calendar.opensOn', {
          date: dateLabel({ ...game, minute: branch.works.end }, locale),
        })}</p>}
        <ol className="route-order" style={{ '--line-color': line.color } as React.CSSProperties}>
          {branch.stops.map((id) => <li key={id}><button type="button" onClick={() => station(id)}>{nameOf(id)}</button></li>)}
        </ol>
        {playing && <div className="detail-actions">
          <ActionButton onClick={() => editBranch(branch)}><Pencil size={16}/>{t('topology.editBranch')}</ActionButton>
          <ActionButton kind="danger" onClick={() => removeBranch(branch)}><Trash2 size={16}/>{t('topology.removeBranch')}</ActionButton>
        </div>}
        {playing && <details className="section-methods"><summary>{t('workspace.editSection')}</summary>
          {branch.track.map((section, index) => <button key={sectionKey(section.from, section.to)} type="button" className="action-button"
            onClick={() => editSection(index, branch)}>{t('line.corridorName', {
              from: game.stations.some((station) => station.id === section.from) ? nameOf(section.from) : t('topology.turnout'), to: nameOf(section.to),
            })}</button>)}
        </details>}
      </section>
    })}
    {playing && <ActionButton kind="danger" onClick={remove}><Trash2 size={16}/>{t('line.remove')}</ActionButton>}
  </div>
}

export function LineEditor({ game, draft, quote, defaultName, change, cancel, commit, modify, redraw, removeTrack, resume, discard, forecast }: {
  game: GameState; draft: LineDraft; quote: LineQuote; defaultName: string
  change: (next: LineDraft) => void; cancel: () => void; commit: () => void
  modify: (target: EditTarget, point?: Point) => void; redraw: () => void; removeTrack: (key: string) => void
  resume: (reverse?: boolean) => void; discard: () => void
  forecast?: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [renameId, setRenameId] = useState<string>()
  const [rename, setRename] = useState({ en: '', zh: '' })
  const old = game.lines.find((line) => line.id === draft.id)
  const extension = Boolean(old && draft.kind === 'draw' && !draft.branch)
  const reviewing = isReview(draft)
  const blocked = Boolean(quote.error || !quote.rows.length || activeGaps(game, draft).length ||
    (!game.hongKong || draft.branch) && draft.pending.length || draft.control || draft.relocatingTurnout)
  const plannedStations = (quote.relocation?.game?.stations ?? game.stations).concat(quote.newStations)
  const stationName = (id: string) => {
    if (id === branchStart) return t('topology.turnout')
    const station = plannedStations.find((entry) => entry.id === id)
    if (station && draft.stationNames?.[id]) return stationLabel(game, { ...station, names: draft.stationNames[id] }, t)
    const point = draft.proposed[id]
    return station ? stationLabel(game, station, t) : point ? stationNameAt(game, point, t) : t('calendar.trackNode')
  }
  function move(index: number, offset: number) {
    const stops = [...draft.stops]
    const [id] = stops.splice(index, 1)
    stops.splice(index + offset, 0, id)
    change({ ...draft, stops, insertion: undefined, replacement: undefined })
  }
  const insertAt = draft.insertion !== undefined ? game.stations.find((station) => station.id === draft.stops[draft.insertion!]) : undefined
  return <div className="detail-panel line-editor">
    <BackButton onClick={cancel}/>
    <div className="detail-heading"><span className="detail-icon"><Route size={22}/></span><div>
      <p className="section-label">{t('line.title')}</p><h2>{draft.branch ? t(draft.branchId ? 'topology.editBranch' : 'topology.branch') : extension
        ? t('engineering.extend', { line: lineLabel(old!, t, false, game) }) : t(old ? 'line.edit' : 'line.new')}</h2>
    </div></div>
    {draft.localSection && !reviewing && <section className="detail-section">
      <h3>{t('workspace.editSection')}</h3>
      <p className="small-hint">{t('workspace.localControls')}</p>
      <div className="detail-actions">
        <ActionButton onClick={redraw}>{t('workspace.redraw')}</ActionButton>
        <ActionButton kind="danger" onClick={() => removeTrack(draft.localSection!)}>{t(draft.kind === 'edit' ? 'workspace.removeTrack' : 'workspace.removeDraftSection')}</ActionButton>
      </div>
    </section>}
    {reviewing && <div className="detail-actions">
      {!draft.circular && <ActionButton onClick={() => resume()}>{t('workspace.resume')}</ActionButton>}
      {!draft.circular && !draft.branch && !draft.id && draft.stops.length > 1 && !draft.pending.length &&
        !draft.alignmentEnds?.head?.length && !draft.alignmentEnds?.tail?.length &&
        <ActionButton onClick={() => resume(true)}>{t('workspace.resumeFrom', { station: stationName(draft.stops[0]) })}</ActionButton>}
      <ActionButton kind="danger" onClick={discard}>{t('workspace.discard')}</ActionButton>
    </div>}
    <DraftIssues game={game} draft={draft} quote={quote} modify={modify}/>
    {!draft.localSection && !draft.localStation && quote.rows.length > 0 && <details className="section-methods draft-sections" data-testid="draft-sections">
      <summary>{t('hk.trackSection')}</summary>
      {quote.rows.map(({ section }) => {
        const key = sectionKey(section.from, section.to)
        const point = pointOnTrack(section.pieces, trackLength(section.pieces) / 2)
        return <div key={key}>
          <small>{t('line.corridorName', { from: stationName(section.from), to: stationName(section.to) })}</small>
          <div className="detail-actions">
            <ActionButton onClick={() => modify({ type: 'draftSection', key }, point)}>{t('workspace.editSection')}</ActionButton>
            <ActionButton kind="danger" onClick={() => removeTrack(key)}>
              {t(draft.kind === 'edit' ? 'workspace.removeTrack' : 'workspace.removeDraftSection')}
            </ActionButton>
          </div>
        </div>
      })}
    </details>}
    {!draft.localStation && !draft.localSection && (draft.branch ? <>
      {old && <p className="branch-owner-label"><LineBadge line={old}/> {lineLabel(old, t, false, game)}</p>}
      {draft.turnout && <ActionButton onClick={() => change({ ...draft, relocatingTurnout: !draft.relocatingTurnout })}>
        <MapPin size={16}/>{t(draft.relocatingTurnout ? 'common.cancel' : 'topology.moveTurnout')}
      </ActionButton>}
    </> : <><label className="input-field">{t('line.lineName')}
      <input value={draft.name} maxLength={maxNameLength} placeholder={defaultName}
        onChange={(event) => change({ ...draft, name: event.target.value })} />
    </label>
    <div className="color-field">
      <span>{t('line.color')}</span>
      <div className="swatches">
        {LINE_COLORS.map((color) => <button type="button" key={color} title={t('line.colorOption', { value: color })}
          aria-label={t('line.colorOption', { value: color })} aria-pressed={draft.color === color} style={{ background: color }}
          onClick={() => change({ ...draft, color })}>{draft.color === color && <Check size={12}/>}</button>)}
        <input type="color" value={draft.color} title={t('line.customColor')} aria-label={t('line.customColor')}
          onChange={(event) => change({ ...draft, color: event.target.value })} />
      </div>
    </div></>)}
    <div className="section-heading editor-stops"><h3>{t('line.stopOrder')}</h3><span>{draft.stops.length}</span></div>
    <p className="small-hint">{draft.replacement !== undefined ? t('service.replaceHint', { station: stationName(draft.stops[draft.replacement]) }) :
      insertAt ? t('line.inserting', { station: stationLabel(game, insertAt, t) }) :
      t(game.hongKong ? placesHongKongStation(draft) ? 'hk.placeDraftStation' : draft.kind === 'edit' ? 'hk.editControls' : 'hk.placeTrackControlHint' :
        draft.kind === 'edit' ? 'engineering.editControls' : 'line.stopHint')}</p>
    <ol className="draft-stops" style={{ '--line-color': draft.color } as React.CSSProperties}>
      {draft.stops.map((id, index) => {
        if (draft.localStation && draft.localStation !== id) return null
        const station = plannedStations.find((stop) => stop.id === id)
        const point = draft.proposed[id]
        const label = station ? stationName(id) : point ? stationNameAt(game, point, t) : '—'
        return <li key={id} className={(game.hongKong ? 'hong-kong-stop ' : '') + (draft.insertion === index || draft.replacement === index ? 'insertion' : '')}>
          <span className="draft-index">{index + 1}</span><button className="draft-name draft-pick-stop" type="button"
            onClick={() => modify({ type: 'station', id }, point ?? station?.position)}>{label}</button>
          <button type="button" aria-label={t('line.moveUp')} title={t('line.moveUp')} disabled={extension || index === 0} onClick={() => move(index, -1)}><ArrowUp size={14}/></button>
          <button type="button" aria-label={t('line.moveDown')} title={t('line.moveDown')} disabled={extension || index === draft.stops.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14}/></button>
          <button type="button" aria-label={t('line.insert')} title={t('line.insert')} aria-pressed={draft.insertion === index} disabled={extension}
            onClick={() => change({ ...draft, insertion: draft.insertion === index ? undefined : index, replacement: undefined })}><Plus size={14}/></button>
          {game.hongKong && <>
            <button type="button" aria-label={t('service.replaceStop', { station: label })} title={t('service.replaceStop', { station: label })}
              aria-pressed={draft.replacement === index} disabled={extension && index === 0}
              onClick={() => change({ ...draft, insertion: undefined, replacement: draft.replacement === index ? undefined : index })}><ArrowLeftRight size={14}/></button>
            <button type="button" aria-label={t('service.renameStop', { station: label })} title={t('service.renameStop', { station: label })}
              aria-pressed={renameId === id} disabled={!station?.names} onClick={() => {
                setRename(draft.stationNames?.[id] ?? station!.names!)
                setRenameId(renameId === id ? undefined : id)
              }}><Pencil size={14}/></button>
          </>}
          <button type="button" aria-label={t('line.removeStop')} title={t('line.removeStop')} disabled={extension && index === 0}
            onClick={() => change({ ...draft, stops: draft.stops.filter((stop) => stop !== id),
              anchor: draft.anchor === id ? undefined : draft.anchor, insertion: undefined, replacement: undefined })}><X size={14}/></button>
        </li>
      })}
    </ol>
    {renameId && draft.stops.includes(renameId) && <form className="inline-station-rename" onSubmit={(event) => {
      event.preventDefault()
      const original = draft.stationNames?.[renameId] ?? plannedStations.find((entry) => entry.id === renameId)?.names
      if (original) change({ ...draft, stationNames: { ...draft.stationNames, [renameId]: {
        en: rename.en.trim() || original.en, zh: rename.zh.trim() || original.zh,
      } } })
      setRenameId(undefined)
    }}>
      <label className="input-field">{t('hk.englishName')}<input value={rename.en} autoFocus maxLength={maxNameLength}
        onChange={(event) => setRename({ ...rename, en: event.target.value })}/></label>
      <label className="input-field">{t('hk.chineseName')}<input value={rename.zh} maxLength={maxNameLength}
        onChange={(event) => setRename({ ...rename, zh: event.target.value })}/></label>
      <button type="submit" className="action-button">{t('station.rename')}</button>
      <button type="button" className="action-button" onClick={() => setRenameId(undefined)}>{t('common.cancel')}</button>
    </form>}
    {draft.control && <ActionButton onClick={() => change(editControl(draft, draft.control!))}>
      <Trash2 size={16}/>{t('engineering.removeControl')}
    </ActionButton>}
    {!game.hongKong && <label className="check-field">
      <input type="checkbox" checked={draft.circular} disabled={Boolean(game.hongKong && (draft.pending.length || draft.alignmentEnds?.head?.length || draft.alignmentEnds?.tail?.length))}
        onChange={(event) => change({ ...draft, circular: event.target.checked })}/>
      <span>{t('line.loop')} <small>{t('line.loopHint')}</small></span>
    </label>}
    {game.hongKong && quote.rows.map(({ section, reused, added }) => {
      if (draft.localSection && sectionKey(section.from, section.to) !== draft.localSection || draft.localStation) return null
      const options = railReuseOptions(game, section.from, section.to, draft.id)
      if (!options.length) return null
      const key = sectionKey(section.from, section.to)
      const selected = reused && section.rails ? railPathKey(section.rails) : ''
      return <label className="select-field rail-reuse-field" key={key}>
        <span>{t('line.corridorName', { from: stationName(section.from), to: stationName(section.to) })}</span>
        <select data-testid="track-reuse-select" aria-label={t('service.trackChoice', { from: stationName(section.from), to: stationName(section.to) })}
          value={options.some((option) => option.key === selected) ? selected : ''}
          onChange={(event) => change({ ...draft, reuse: { ...draft.reuse, [key]: options.find((option) => option.key === event.target.value)?.path ?? [] } })}>
          <option value="">{t(added || reused ? 'service.newTrack' : 'service.separateTrack')}</option>
          {options.map((option) => <option key={option.key} value={option.key}>{t('service.useTrack', {
            lines: option.lines.map((line) => lineLabel(line, t, false, game)).join(' / '), length: number(unitsToMeters(option.length) / 1000, locale),
          })}</option>)}
        </select>
      </label>
    })}
    {game.hongKong && !draft.localSection && !draft.localStation && draft.kind === 'edit' && old && quote.rows.length > 0 && <details className="section-methods">
      <summary>{t('hk.sectionMethods')}</summary>
      {quote.rows.map(({ section, reused }, index) => {
        const key = sectionKey(section.from, section.to)
        if (reused) return <p key={key} className="small-hint">{t('service.reusedSection', { number: index + 1 })}</p>
        return <MethodSelector key={key} value={draft.methods?.[key] ?? section.method} unselected={t('hk.mixed')}
          accessible={t('hk.sectionNumber', { number: index + 1 })}
          change={(method) => change({ ...draft, methods: { ...draft.methods, [key]: method } })}/>
      })}
    </details>}
    <div className="build-total"><span>{t('line.cost')}</span><strong>{gameMoney(game, quote.cost, locale)}</strong></div>
    {game.hongKong && <ConstructionBudget game={game} quote={quote}/>}
    {game.hongKong && <CurveRestrictions game={game} quote={quote}/>}
    {quote.interchanges.length > 0 && <p className="small-hint">{game.hongKong ? t('service.plannedTransfers', {
      stations: quote.interchanges.map((station) => stationName(station.id)).join(' / '),
    }) : t('engineering.includesInterchanges', { value: quote.interchanges.length })}</p>}
    {quote.error && quote.error !== 'needsStops' && quote.error !== 'turnoutMissing' && <p className="inline-warning">{t('error.' + quote.error)}</p>}
    {old && !draft.branch && draft.kind === 'edit' && (old.stops.join('|') !== draft.stops.join('|') || old.circular !== draft.circular) &&
      <p className="small-hint">{t('line.topologyNotice')}</p>}
    {game.hongKong && reviewing && forecast && <ActionButton onClick={forecast} disabled={blocked}>{t('project.preview')}</ActionButton>}
    <ActionButton kind="primary" onClick={commit} disabled={reviewing && blocked}>
      <Route size={17}/>{t(reviewing ? draft.kind === 'edit' ? 'line.apply' : 'workspace.build' : 'workspace.finish')}
    </ActionButton>
  </div>
}

export function SharedTrackPanel({ game, id, back, pickLine }: { game: GameState; id: string; back: () => void; pickLine: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const section = game.infrastructure?.[id]
  if (!section) return null
  const services = railUsers(game.lines).get(id) ?? []
  const from = game.stations.find((station) => station.id === section.from)
  const to = game.stations.find((station) => station.id === section.to)
  return <div className="detail-panel" data-testid="shared-track-panel">
    <BackButton onClick={back}/>
    <div className="detail-heading"><span className="detail-icon"><Route size={22}/></span><h2>{t('service.sharedTrack')}</h2></div>
    {from && to && <p>{t('line.corridorName', { from: stationLabel(game, from, t), to: stationLabel(game, to, t) })}</p>}
    <DataGrid values={[[t('engineering.length'), t('common.metros', { value: number(unitsToMeters(trackLength(section.pieces)) / 1000, i18n.resolvedLanguage ?? 'en') })]]}/>
    <h3>{t('service.servedBy')}</h3>
    {services.map((line) => <button type="button" className="entity-row" onClick={() => pickLine(line.id)} key={line.id}>
      <LineBadge line={line}/><strong>{lineLabel(line, t, false, game)}</strong><ChevronRight size={15}/>
    </button>)}
  </div>
}

export function InsertionPanel({ game, available, chosen, quote, toggle, cancel, commit }: {
  game: GameState; available: string[]; chosen: string[]; quote: ReturnType<typeof quoteInsertion>
  toggle: (id: string) => void; cancel: () => void; commit: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  return <div className="detail-panel">
    <BackButton onClick={cancel}/>
    <div className="detail-heading"><span className="detail-icon"><MapPinPlus size={22}/></span>
      <div><h2>{t('engineering.insertStation')}</h2></div>
    </div>
    <p className="small-hint">{t('engineering.chooseTracks')}</p>
    {available.map((id) => {
      const line = game.lines.find((entry) => entry.id === id)!
      return <label className="check-field insertion-option" key={id}>
        <input type="checkbox" checked={chosen.includes(id)} onChange={() => toggle(id)}/>
        <LineBadge line={line}/><span>{lineLabel(line, t, false, game)}</span>
      </label>
    })}
    <div className="build-total"><span>{t('line.cost')}</span><strong>{quote.cost === undefined ? '—' : gameMoney(game, quote.cost, locale)}</strong></div>
    {quote.error && chosen.length > 0 && <p className="inline-warning">{t('error.' + quote.error)}</p>}
    <ActionButton kind="primary" disabled={!chosen.length || !!quote.error} onClick={commit}>
      <MapPinPlus size={17}/>{t('engineering.insertStation')}
    </ActionButton>
  </div>
}

export function TrainPanel({ game, train, playing, act, back, sell, pickLine }: {
  game: GameState; train: Train; playing: boolean; act: (action: Action) => boolean; back: () => void; sell: () => void; pickLine: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const line = game.lines.find((entry) => entry.id === train.lineId)!
  const route = routeFor(line, train.routeId)!
  const index = train.phase === 'travel' ? nextStop(route, train.at, train.direction) : train.at
  const station = game.stations.find((entry) => entry.id === route.stops[index])!
  const position = stationLabel(game, station, t)
  const journey = trainJourneyInfo(game, train, line)
  const running = journey?.running
  const origin = game.stations.find((stop) => stop.id === route.stops[train.at])!
  const speed = running ? trainPosition(train, line, new Map([[origin.id, origin]]))?.velocity ?? 0 : 0
  const destination = journey?.next && game.stations.find((entry) => entry.id === journey.next)
  const pattern = line.circular ? t(clockwise(line, journey?.direction ?? train.direction) ? 'topology.clockwise' : 'topology.counterclockwise') :
    train.routeId ? t('topology.branchDestination', { station: stationLabel(game, game.stations.find((stop) => stop.id === route.stops.at(-1))!, t) }) :
      t('topology.mainService')
  return <div className="detail-panel" data-testid="train-detail">
    <BackButton onClick={back}/>
    <div className="detail-heading"><span className="detail-icon"><TrainFront size={22}/></span>
      <div><p className="section-label">{t('train.title')}</p><h2>{trainCode(train)}</h2></div>
    </div>
    <div className="status-label"><span className={running ? 'active-dot' : 'paused-dot'}/>
      {t(train.retiring ? 'operations.retiring' : train.reserve ? 'operations.reserve' : running ?
        train.phase === 'travel' ? 'train.heading' : train.remaining > 0 ? 'train.dwell' : 'train.held' : 'train.waiting', { station: position })}
    </div>
    <DataGrid values={[
      [t('train.load'), trainLoad(train) + ' / ' + train.capacity],
      [t('train.loadFactor'), percent(trainLoad(train) / train.capacity, locale)],
      [t('train.speed'), t('train.kmh', { value: number(unitsPerMinuteToKmh(speed), locale) })],
      [t('engineering.vehicleSpeed'), t('train.kmh', { value: number(unitsPerMinuteToKmh(train.speed), locale) })],
      [t('train.cost'), t('train.perMinute', { cost: gameMoney(game, running ? train.operatingCost : 12, locale) })],
      [t('train.dwellTime'), running && train.phase === 'dwell' ? t('common.minutes', { value: number(train.duration, locale) }) : '—'],
      [t('line.title'), <button type="button" className="chip-button" onClick={pickLine}><LineBadge line={line}/></button>],
    ]} />
    {game.hongKong && <Rows entries={[[t('operations.model'), train.vehicle ? stock[train.vehicle.model].name : t('train.legacyModel')],
      [t('topology.trainRoute'), pattern], [t('train.direction'), line.circular ? pattern :
        stationLabel(game, game.stations.find((stop) => stop.id === (journey?.direction === -1 ? route.stops[0] : route.stops.at(-1)))!, t)],
      [t('train.nextStation'), destination ? stationLabel(game, destination, t) : '—'],
      [t('train.eta'), journey?.eta === undefined ? '—' : timeLabel(journey.eta)]]}/>}
    {playing && <div className="detail-actions">
      <ActionButton onClick={() => act({ type: 'setTrainActive', id: train.id, active: !train.active })}>
        <TrainFront size={16}/>{t(train.active ? 'train.hold' : 'train.dispatch')}
      </ActionButton>
      <ActionButton kind="danger" onClick={sell}><Trash2 size={16}/>{t('train.sell')}<small>{gameMoney(game, trainRefund(game, train), locale)}</small></ActionButton>
    </div>}
  </div>
}

export function DistrictPanel({ game, reach, id, back }: {
  game: GameState; reach: ReturnType<typeof networkReach>; id: string; back: () => void
}) {
  const { t, i18n } = useTranslation()
  const [purpose, setPurpose] = useState<TripPurpose | ''>('')
  const locale = i18n.resolvedLanguage ?? 'en'
  const city = getCity(game.cityId)
  const details = districtDetails(city, game, id)
  if (!details) return null
  const { district, population, jobs, demand, activity } = details
  if (game.hongKong) {
    const forecast = demandDirections(id, game, purpose || undefined)
    const area = city.hongKong!.zones.find((zone) => zone.id === id)!
    const profile = historicalProfile(game)
    const activities = historicalZone(profile, id)!
    const coverage = reach.active[id]
    const nearby = (point: string) => {
      const district = city.districts.find((entry) => entry.id === point)
      return district ? districtLabel(district, t) + ' · ' + point : t('calendar.gateway.' + point.slice(1))
    }
    return <div className="detail-panel">
      <BackButton onClick={back}/>
      <div className="detail-heading"><span className="detail-icon"><MapPin size={22}/></span>
        <div><p className="section-label">{t('hk.censusArea', { code: id })}</p><h2>{districtLabel(district, t)}</h2></div>
      </div>
      <DataGrid values={[[t('districtPanel.population'), number(population, locale)], [t('districtPanel.jobs'), number(jobs, locale)],
        [t('hk.populationDensity'), t('hk.perSquareKm', { value: number(Math.round(population / Math.max(.005, area.areaKm2)), locale) })],
        [t('hk.employmentDensity'), t('hk.perSquareKm', { value: number(Math.round(jobs / Math.max(.005, area.areaKm2)), locale) })],
        [t('hk.departureEstimate'), number(forecast.total, locale)], [t('districtPanel.access'), percent(coverage.fraction, locale)],
        [t('hk.jobsCoverage'), percent(coverage.jobs, locale)], [t('hk.schoolPlacesEstimate'), number(Math.round(activities.students), locale)],
        [t('hk.childrenEstimate'), number(Math.round(population * profile.age.child), locale)],
        [t('hk.seniorsEstimate'), number(Math.round(population * profile.age.senior), locale)],
        [t('hk.plannedCoverage'), percent(reach.planned[id]?.fraction, locale)],
        [t('hk.daytimePopulation'), number(activityPopulation(id, game, 13), locale)],
        [t('hk.nightPopulation'), number(activityPopulation(id, game, 23), locale)]]}/>
      <section className="detail-section">
        <div className="section-heading"><h3>{t('hk.topDestinations')}</h3></div>
        <label className="select-field">{t('hk.tripPurpose')}<select value={purpose} onChange={(event) => setPurpose(event.target.value as TripPurpose | '')}>
          <option value="">{t('hk.allPurposes')}</option>
          {tripPurposes.map((item) => <option key={item} value={item}>{t('hk.purposes.' + item)}</option>)}
        </select></label>
        <p className="small-hint">{t('hk.odEstimate')} · {t('calendar.' + calendarDayType(game, true))}</p>
        <Rows entries={forecast.destinations.map(({ id, trips, mode, cost }) => [nearby(id),
          <>{number(Math.round(trips), locale)}{mode && cost !== undefined && <small className="small-hint">
            {' · ' + t('calendar.mode.' + mode) + ' · ' + t('common.minutes', { value: number(cost, locale, 1) })}
          </small>}</>])}/>
      </section>
    </div>
  }
  if (!('use' in activity)) return null
  return <div className="detail-panel">
    <BackButton onClick={back}/>
    <div className="detail-heading"><span className="detail-icon"><MapPin size={22}/></span>
      <div><p className="section-label">{t('districtPanel.title')}</p><h2>{t('district.' + id)}</h2></div>
    </div>
    {!game.growth[id] && <p className="inline-warning">{t('districtPanel.opening', { day: district.opens })}</p>}
    <DataGrid values={[
      [t('districtPanel.zone'), t('zone.' + district.zone)],
      [t('districtPanel.population'), number(population, locale)],
      [t('districtPanel.jobs'), number(jobs, locale)],
      [t('districtPanel.demand'), number(demand, locale)],
      [t('districtPanel.coverage'), percent(reach.planned[id].fraction, locale)],
      [t('districtPanel.access'), percent(reach.active[id].fraction, locale)],
      [t('districtPanel.buildings'), number(activity.buildings, locale)],
      [t('districtPanel.students'), number(Math.round(activity.students), locale)],
    ]} />
    <section className="detail-section">
      <div className="section-heading"><h3>{t('districtPanel.buildingMix')}</h3></div>
      <Rows entries={Object.entries(activity.use).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1])
        .map(([use, count]) => [t('building.' + use), number(count, locale)])}/>
    </section>
  </div>
}

type Chart = 'arrivals' | 'coverage' | 'balance'

export function AnalyticsPanel({ game, metrics }: { game: GameState; metrics: ReturnType<typeof gameMetrics> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [chart, setChart] = useState<Chart>('arrivals')
  const history = game.history.slice(-24)
  const bounds = Math.max(1, ...history.map((point) => Math.abs(point[chart])))
  const format = (value: number) => chart === 'coverage' ? percent(value, locale) : chart === 'balance' ? gameMoney(game, value, locale) : number(value, locale)
  return <div className="analytics-panel">
    <div className="panel-heading"><h2>{t('panel.analysisTitle')}</h2></div>
    {game.hongKong && <div className="operating-overview"><DataGrid values={[
      [t('metric.budget'), game.mode === 'sandbox' ? t('common.infinity') : gameMoney(game, game.funds, locale)],
      [t('hk.totalCapital'), gameMoney(game, game.lifetime.construction, locale)],
      [t('metric.ridership'), number(game.today.arrived, locale)], [t('hk.railShare'), percent(metrics.servedShare, locale)],
      [t('hk.networkLength'), t('common.metros', { value: number(unitsToMeters(metrics.networkLength) / 1000, locale) })],
      [t('hk.operatingLines'), number(metrics.operatingLines, locale)],
      [t('panel.stations'), number(game.stations.length, locale)], [t('hk.transferStations'), number(metrics.transferStations, locale)],
      [t('metric.coverage'), percent(metrics.coverage, locale)], [t('hk.jobsCoverage'), percent(metrics.jobCoverage, locale)],
      [t('hk.plannedCoverage'), percent(metrics.plannedCoverage, locale)], [t('hk.plannedJobCoverage'), percent(metrics.plannedJobCoverage, locale)],
    ]}/></div>}
    <section className="trend-panel">
      <div className="section-heading"><h3>{t('analysis.chart')}</h3></div>
      <div className="trend-tabs">{(['arrivals', 'coverage', 'balance'] as const).map((key) =>
        <button type="button" key={key} aria-pressed={chart === key} onClick={() => setChart(key)}>{t('analysis.' + key)}</button>)}</div>
      {history.length ? <>
        <div className={'trend-chart' + (chart === 'balance' ? ' signed' : '')} aria-label={t('analysis.' + chart)}>
          {history.map((entry) => <div key={entry.minute} className="trend-column">
            <div className={'trend-bar' + (entry[chart] < 0 ? ' negative-bar' : '')}
              style={{ height: Math.max(2, Math.abs(entry[chart]) / bounds * (chart === 'balance' ? 45 : 95)) + '%' }}
              title={t('analysis.hourValue', { time: timeLabel(entry.minute), value: format(entry[chart]) })} />
          </div>)}
        </div>
        <div className="chart-axes"><time>{timeLabel(history[0].minute)}</time><strong>{format(history.at(-1)![chart])}</strong><time>{timeLabel(history.at(-1)!.minute)}</time></div>
      </> : <p className="chart-empty">{t('analysis.insufficient')}</p>}
    </section>
    <section className="panel-section">
      <div className="section-heading"><h3>{t('analysis.service')}</h3></div>
      <Rows entries={[
        [t('metric.travelTime'), metrics.travelTime === undefined ? '—' : t('common.minutes', { value: number(metrics.travelTime, locale) })],
        [t(game.hongKong ? 'hk.alternatives' : 'metric.unmet'), number(metrics.unmet, locale)], [t('metric.congestion'), percent(metrics.congestion, locale)],
        [t('metric.waiting'), number(metrics.waiting, locale)], [t('metric.onboard'), number(metrics.onboard, locale)],
      ]}/>
      {game.hongKong ? <Rows entries={Object.entries(game.hongKong.alternatives).map(([mode, trips]) =>
        [t('calendar.mode.' + mode), number(trips, locale)])}/> : <>
        <p className="small-hint">{t('analysis.servedInfo')}</p>
        <p className="small-hint">{t('analysis.unmetInfo')}</p>
      </>}
    </section>
    <section className="panel-section">
      <div className="section-heading"><h3>{t('analysis.finance')}</h3></div>
      <Rows entries={[
        [t('analysis.fares'), gameMoney(game, game.today.fares, locale)],
        [t('analysis.expenses'), gameMoney(game, -game.today.expenses, locale)], [t('metric.operatingToday'), gameMoney(game, metrics.operating, locale)],
        [t('analysis.capital'), gameMoney(game, -game.today.construction, locale)], [t('analysis.salvage'), gameMoney(game, game.today.salvage, locale)],
        ...(!game.hongKong ? [[t('analysis.subsidy'), gameMoney(game, game.today.subsidy, locale)],
          [t('analysis.rewards'), gameMoney(game, game.today.rewards, locale)]] as [string, string][] : []),
      ]}/>
    </section>
  </div>
}
