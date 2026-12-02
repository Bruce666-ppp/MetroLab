import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Check, MapPinPlus, Route, TriangleAlert, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { applyAction, relocationQuote } from '../engine/actions.ts'
import type { Action } from '../engine/actions.ts'
import { gameMetrics, networkReach } from '../engine/analytics.ts'
import { allTrack, sectionKey } from '../engine/alignment.ts'
import { getCity } from '../engine/city.ts'
import { canAfford, trainRefund } from '../engine/economy.ts'
import { distance } from '../engine/geometry.ts'
import { existingMtrStationAt, HONG_KONG, surfaceAt } from '../engine/hongKong.ts'
import { pairKey, stationPreview, stationSiteError } from '../engine/network.ts'
import { connectionNodes, quoteConnection, quoteThrough } from '../engine/networkEditing.ts'
import type { ConnectionSelection } from '../engine/networkEditing.ts'
import { branchStart, quoteInsertion, roundPoint } from '../engine/planning.ts'
import { clearGame, loadGame, saveGame, saveSettings } from '../engine/save.ts'
import type { Settings } from '../engine/save.ts'
import { advanceGame, newGame } from '../engine/simulation.ts'
import { addCalendarMonths, CLOCK_INTERVAL_MS, gameMinutesForElapsed } from '../engine/calendar.ts'
import type { AdvanceMonths, CalendarProgress } from '../engine/calendarAdvance.ts'
import { workSignature } from '../engine/works.ts'
import { passengerFleet, servicePeriodKey } from '../engine/servicePlan.ts'
import { applyClockSnapshot } from '../engine/simulationMessages.ts'
import type { SimulationRequest, SimulationResponse } from '../engine/simulationMessages.ts'
import { lineStationIds } from '../engine/services.ts'
import { buildStationNetwork } from '../engine/stations.ts'
import { pointOnTrack, trackLength } from '../engine/track.ts'
import type { GameState, Line, LineBranch, Mode, Speed, Station, TrackMethod } from '../engine/types.ts'
import { CityMap } from './CityMap.tsx'
import { AdvanceDialog, AdvanceReportDialog, CalendarReports } from './CalendarPanel.tsx'
import { Footer, Header, Indicators, ModeMenu, Tools } from './Chrome.tsx'
import { ConfirmDialog, HelpDialog, SettingsDialog } from './Dialogs.tsx'
import { FarePanel } from './FarePanel.tsx'
import { BorderAnalytics, GatewayPanel } from './BorderPanel.tsx'
import { borderGateways } from '../engine/borderHistory.ts'
import type { GatewayId } from '../engine/borderHistory.ts'
import { ConstructionForecastDialog, OpeningForecast, ProjectHistory, ProjectReportDialog } from './ProjectPanel.tsx'
import type { OpeningRequest } from './ProjectPanel.tsx'
import type { ForecastRequest } from './ForecastPanel.tsx'
import type { ConstructionAction } from '../engine/forecast.ts'
import type { ProjectPrediction } from '../engine/projects.ts'
import { openingBasis } from '../engine/projects.ts'
import { SatisfactionPanel } from './SatisfactionPanel.tsx'
import { gameMoney, lineLabel, number, stationLabel } from './format.ts'
import { PerformancePanel } from './PerformancePanel.tsx'
import type { PerformanceStats } from './performanceStats.ts'
import { activeGaps, addGeometryControl, appendDraftStop, appendHongKongStop, availableLineColor, canDraw, closeDraft, draftDesign, draftPosition,
  editControl, editDraftSection, extensionChoices, finishDraftSection, isReview, loopTarget, makeBranchDraft, makeDraft, moveDraftStation,
  placesHongKongStation, quoteDraft, replaceDraftStop, restoreDraft, resumeDraft, setDraftSectionControls, smoothDraft } from './interaction.ts'
import type { EditTarget, LineDraft, MapTarget, Selection, Tool } from './interaction.ts'
import { AnalyticsPanel, DistrictPanel, InsertionPanel, LineEditor, LinePanel, NetworkOverview, SharedTrackPanel, StationPanel, TrainPanel } from './Panels.tsx'
import { DemolitionPanel, ThroughPanel } from './WorkspacePanel.tsx'

type StorageIO = Parameters<typeof loadGame>[0]
type Confirmation = { title: string; body: string; action: () => void; destructive?: boolean; confirmLabel?: string;
  alternative?: { label: string; action: () => void } }
type Notice = { key: string; error?: boolean; milestone?: string; procurement?: number }
type Insertion = { point: MapTarget['point']; available: string[]; chosen: string[] }
const emptyConnection: ConnectionSelection = { first: '', second: '', from: '', to: '' }

export function App({ storage, initialSettings }: { storage: StorageIO; initialSettings: Settings }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [example] = useState(() => newGame('career', HONG_KONG))
  const [game, setGame] = useState(example)
  const current = useRef(game)
  const lastSaved = useRef<GameState>(undefined)
  const lastSavedDraft = useRef<LineDraft>(undefined)
  const [playing, setPlaying] = useState(false)
  const [save, setSave] = useState(() => loadGame(storage))
  const [settings, setSettings] = useState(initialSettings)
  const [speed, setSpeed] = useState<Speed>(0)
  const [tool, setTool] = useState<Tool>('select')
  const [stationMethod, setStationMethod] = useState<TrackMethod>('underground')
  const [selection, setSelection] = useState<Selection>()
  const [tab, setTab] = useState<'network' | 'analytics'>('network')
  const [satisfactionFocus, setSatisfactionFocus] = useState(0)
  const [dialog, setDialog] = useState<'settings' | 'help'>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [notice, setNotice] = useState<Notice>()
  const [advancing, setAdvancing] = useState<CalendarProgress>()
  const [reportOpen, showReport] = useState(false)
  const [constructionReview, setConstructionReview] = useState<Extract<ForecastRequest, { kind: 'forecastProject' }>>()
  const [projectReport, setProjectReport] = useState<string>()
  const [openingForecasts, queueOpeningForecast] = useState<{ session: number; request: OpeningRequest }[]>([])
  const cachedConstruction = useRef<{ design: LineDraft; game: GameState; prediction: ProjectPrediction }>(undefined)
  const advanceRun = useRef<{ cancel: () => void }>(undefined)
  const [draft, setDraft] = useState<LineDraft>()
  const [focusPoint, setFocusPoint] = useState<MapTarget['point']>()
  const [editTarget, setEditTarget] = useState<EditTarget>()
  const [connection, setConnection] = useState<ConnectionSelection>(emptyConnection)
  const [keepLine, setKeepLine] = useState('')
  const [insertion, setInsertion] = useState<Insertion>()
  const draftCurrent = useRef<LineDraft | undefined>(undefined)
  const parked = useRef<{ draft: LineDraft; undo: LineDraft[]; redo: LineDraft[] }>(undefined)
  const nextDraftId = useRef(0)
  const draftUndo = useRef<LineDraft[]>([])
  const draftRedo = useRef<LineDraft[]>([])
  const pausedUndo = useRef<GameState[]>([])
  const pausedRedo = useRef<GameState[]>([])
  const [undoSize, setUndoSize] = useState(0)
  const [redoSize, setRedoSize] = useState(0)
  const [session, setSession] = useState(0)
  const reachedMilestones = useRef(game.milestones.length)
  const performanceStats = useRef<PerformanceStats>({})

  const activeLines = game.trains.filter(passengerFleet).map((train) => [train.routeId ?? train.lineId, train.loopDirection].join(':')).join('|')
  const pendingWorks = workSignature(game)
  const servicePeriod = servicePeriodKey(game)
  const reach = useMemo(() => networkReach(game), [game.stations, activeLines, game.revision, pendingWorks, servicePeriod])
  const stationNetwork = useMemo(() => buildStationNetwork(game.stations, game.lines), [game.stations, game.revision])
  const metrics = gameMetrics(game, reach, stationNetwork)
  const defaultLine = Math.max(0, ...game.lines.map((line) => line.number)) + 1
  const editedLine = draft && game.lines.find((line) => line.id === draft.id)
  const draftQuote = useMemo(() => draft && quoteDraft(game, draft, editedLine), [game, draft, editedLine])
  const connectionReady = tool === 'connect' && connection.first && connection.second && connection.from && connection.to
  const through = useMemo(() => connectionReady ? quoteThrough(game, connection, keepLine || connection.first) : undefined,
    [game, connection, connectionReady, keepLine])
  const physical = useMemo(() => connectionReady && !through?.line ? quoteConnection(game, connection) : undefined,
    [game, connection, connectionReady, through?.line])
  const throughPreview = useMemo(() => through?.line ? { sections: allTrack(through.line), color: through.line.color } :
    physical?.section ? { sections: [physical.section], color: '#477a6d' } : undefined, [through, physical])

  function replaceGame(next: GameState) {
    current.current = next
    setGame(next)
  }

  function queueSavedForecasts(state: GameState, sessionId: number) {
    queueOpeningForecast((requests) => {
      const active = requests.filter((job) => job.session === sessionId && state.projects?.some((project) => project.id === job.request.project.id))
      const resumed = (state.projects ?? []).flatMap((project) => project.forecastBasis && !project.forecast &&
        !active.some((job) => job.request.project.id === project.id) ?
        [{ session: sessionId, request: { kind: 'forecastOpening' as const, project, game: project.forecastBasis } }] : [])
      return [...active, ...resumed]
    })
  }

  useEffect(() => () => advanceRun.current?.cancel(), [])

  function stopCalendarAdvance() {
    advanceRun.current?.cancel()
    advanceRun.current = undefined
    setAdvancing(undefined)
  }

  function advanceCalendar(months: AdvanceMonths) {
    if (!playing || !current.current.hongKong || advanceRun.current || ![1, 3, 12].includes(months)) return
    setSpeed(0)
    const initial = current.current
    let worker: Worker | undefined
    let cancelled = false
    const run = { cancel: () => { cancelled = true; worker?.terminate() } }
    advanceRun.current = run
    setAdvancing({ minute: initial.minute, target: addCalendarMonths(initial, months), fraction: 0 })
    const progress = (value: CalendarProgress) => {
      if (!cancelled && advanceRun.current === run) setAdvancing(value)
    }
    const fail = () => {
      if (advanceRun.current !== run) return
      stopCalendarAdvance()
      setNotice({ key: 'calendar.advanceError', error: true })
    }
    const finish = (next: GameState) => {
      if (cancelled || advanceRun.current !== run) return
      if (current.current !== initial) { fail(); return }
      stopCalendarAdvance()
      pausedUndo.current = [...pausedUndo.current.slice(-39), initial]
      pausedRedo.current = []
      setUndoSize(pausedUndo.current.length)
      setRedoSize(0)
      replaceGame(next)
      saveCurrent()
      showReport(true)
    }
    try {
      if (typeof Worker !== 'undefined') worker = new Worker(new URL('../engine/simulation.worker.ts', import.meta.url), { type: 'module' })
    } catch { worker = undefined }
    if (worker) {
      const request: SimulationRequest = { kind: 'calendar', months, game: initial }
      worker.onmessage = ({ data }: MessageEvent<SimulationResponse>) => {
        if (data === 'ready') {
          if (!cancelled && advanceRun.current === run) worker.postMessage(request)
          return
        }
        if (data.kind === 'calendarProgress') progress(data.progress)
        else if (data.kind === 'calendarDone') finish(data.game)
        else if (data.kind === 'calendarError') fail()
      }
      worker.onerror = fail
      worker.onmessageerror = fail
    } else {
      void import('../engine/calendarAdvance.ts').then(({ runCalendarAdvance }) =>
        runCalendarAdvance(initial, months, { cancelled: () => cancelled, progress }))
        .then((result) => { if (result) finish(result.game) }).catch(fail)
    }
  }

  useEffect(() => {
    void i18n.changeLanguage(settings.language)
    document.documentElement.lang = settings.language
    saveSettings(storage, settings)
  }, [i18n, settings, storage])

  useEffect(() => {
    if (!playing || speed === 0 || advanceRun.current) return
    let worker: Worker | undefined
    let waiting: { game: GameState; at: number } | undefined
    let synchronized: GameState | undefined
    let ready = false
    let active = true
    let origin = { at: performance.now(), minute: current.current.minute }
    const resetOrigin = () => { origin = { at: performance.now(), minute: current.current.minute } }
    document.addEventListener('visibilitychange', resetOrigin)
    if (game.hongKong && typeof Worker !== 'undefined') {
      worker = new Worker(new URL('../engine/simulation.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<SimulationResponse>) => {
        if (!active) return
        if (event.data === 'ready') { ready = true; resetOrigin(); return }
        if (event.data.kind !== 'advanced') return
        if (waiting && waiting.game === current.current && !advanceRun.current) {
          performanceStats.current.simulation = { duration: event.data.simulationMs, roundTrip: performance.now() - waiting.at }
          synchronized = applyClockSnapshot(waiting.game, event.data.runtime)
          replaceGame(synchronized)
        } else {
          synchronized = undefined
        }
        waiting = undefined
      }
      worker.onerror = () => { worker?.terminate(); worker = undefined; waiting = undefined }
    }
    const timer = window.setInterval(() => {
      if (document.hidden || waiting || advanceRun.current) return
      const state = current.current
      const due = Math.min(144, origin.minute + gameMinutesForElapsed(performance.now() - origin.at, speed) - state.minute)
      if (due <= 0) return
      if (worker && ready) {
        waiting = { game: state, at: performance.now() }
        const request: SimulationRequest = { minutes: due, ...(state === synchronized ? {} : { game: state }) }
        worker.postMessage(request)
      } else if (!worker) {
        const start = performance.now()
        const next = advanceGame(state, Math.min(24, due))
        performanceStats.current.simulation = { duration: performance.now() - start }
        replaceGame(next)
      }
    }, CLOCK_INTERVAL_MS)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resetOrigin)
      worker?.terminate()
      performanceStats.current.simulation = undefined
    }
  }, [speed, playing, game.cityId])

  useEffect(() => {
    if (!playing) return
    const autosave = () => {
      const state = current.current
      if (state !== lastSaved.current || draftCurrent.current !== lastSavedDraft.current) saveCurrent()
    }
    const timer = window.setInterval(autosave, 9000)
    window.addEventListener('pagehide', autosave)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', autosave)
    }
  }, [playing, storage, session])

  useEffect(() => {
    if (!playing || draftCurrent.current === lastSavedDraft.current) return
    const timer = window.setTimeout(() => saveCurrent(), 350)
    return () => window.clearTimeout(timer)
  }, [draft, playing])

  useEffect(() => {
    if (!playing || reachedMilestones.current >= game.milestones.length) return
    const milestone = game.milestones.at(-1)
    reachedMilestones.current = game.milestones.length
    if (milestone) setNotice({ key: 'notice.milestone', milestone })
  }, [game.milestones, playing])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 3600)
    return () => window.clearTimeout(timer)
  }, [notice])

  function saveCurrent(show = false) {
    const state = current.current
    const written = saveGame(storage, state, new Date(), draftCurrent.current ?
      { active: draftCurrent.current, parked: parked.current?.draft } : undefined)
    if (written) {
      lastSaved.current = state
      lastSavedDraft.current = draftCurrent.current
      setSave(written)
      if (show) setNotice({ key: 'settings.saved' })
    } else {
      setNotice({ key: 'settings.saveError', error: true })
    }
  }

  function resetDraft(restore = true) {
    const previous = restore ? parked.current : undefined
    parked.current = undefined
    draftUndo.current = previous?.undo ?? []
    draftRedo.current = previous?.redo ?? []
    draftCurrent.current = previous?.draft
    setDraft(previous?.draft)
  }

  function cancel() {
    const active = draftCurrent.current
    if (active && canDraw(active)) editDraft({ ...active, phase: 'review', connection: undefined, control: undefined,
      localSection: undefined, localStation: undefined, redrawing: false, relocatingTurnout: false }, false)
    setInsertion(undefined)
    setEditTarget(undefined)
    setTool('select')
  }

  function finishDrawing() {
    const active = draftCurrent.current
    if (!active) return
    editDraft({ ...active, phase: 'review', connection: undefined, placingControl: false, control: undefined,
      localSection: undefined, localStation: undefined, redrawing: false, relocatingTurnout: false }, false)
    setTool('line')
    setSelection(undefined)
    setTab('network')
  }

  function discardDraft() {
    setConfirmation({ title: t('workspace.discard'), body: t('workspace.discardBody'), destructive: true,
      confirmLabel: t('workspace.discard'), action: () => { resetDraft(); setTool('select') } })
  }

  function setRate(rate: Speed) {
    if (!playing) return
    setSpeed(rate)
  }

  function action(command: Action, message?: string, prediction?: ProjectPrediction) {
    if (advanceRun.current) return
    if (!playing) return undefined
    const previous = current.current
    const result = applyAction(previous, command)
    if (result.error || !result.game) {
      setNotice({ key: 'error.' + result.error, error: true })
      return undefined
    }
    const networkEdit = ['buildStation', 'insertStation', 'moveStation', 'removeStation', 'renameStation', 'saveLine', 'removeLine', 'removeSection',
      'removeBranch', 'saveBranch', 'skipStop', 'removeStationTracks', 'buildConnection', 'removeConnection', 'throughLine', 'interchange',
      'upgradeStation', 'configureOperations', 'setFarePolicy'].includes(command.type)
    if (networkEdit && speed) setSpeed(0)
    if (!speed || networkEdit) pausedUndo.current = [...pausedUndo.current.slice(-39), previous]
    pausedRedo.current = []
    setUndoSize(pausedUndo.current.length)
    setRedoSize(0)
    if (result.projectId) {
      const project = result.game.projects?.find((entry) => entry.id === result.projectId)
      if (project) {
        if (prediction) project.forecast = prediction
        else if (result.game.lines.some((line) => line.id === project.lineId && line.stops.length > 1)) {
          const basis = openingBasis(result.game)
          project.forecastBasis = basis
          const request: OpeningRequest = { kind: 'forecastOpening', project, game: basis }
          queueOpeningForecast((queue) => [...queue.filter((job) => job.session === session), { session, request }])
        }
      }
    }
    replaceGame(result.game)
    if (result.procurement) setNotice({ key: 'operations.commissioned', procurement: result.procurement })
    else if (message) setNotice({ key: message })
    return result
  }

  function stepHistory(redo = false) {
    if (draftCurrent.current && (tool === 'line' || tool === 'modify')) {
      const source = redo ? draftRedo.current : draftUndo.current
      const destination = redo ? draftUndo.current : draftRedo.current
      const next = source.pop()
      if (!next) return
      destination.push(draftCurrent.current)
      draftCurrent.current = next
      setDraft(next)
      return
    }
    const source = redo ? pausedRedo.current : pausedUndo.current
    const destination = redo ? pausedUndo.current : pausedRedo.current
    const next = source.pop()
    if (!next) return
    if (speed) setSpeed(0)
    destination.push(current.current)
    setUndoSize(pausedUndo.current.length)
    setRedoSize(pausedRedo.current.length)
    // Keep station IDs reserved if a player discards the redo branch.
    replaceGame({ ...next, nextId: Math.max(next.nextId, current.current.nextId) })
    queueSavedForecasts(next, session)
    setSelection(undefined)
    setNotice({ key: redo ? 'service.redone' : 'notice.undone' })
  }

  function editDraft(next: LineDraft, trackUndo = true) {
    const previous = draftCurrent.current
    if (previous && trackUndo) {
      draftUndo.current = [...draftUndo.current.slice(-39), previous]
      draftRedo.current = []
    }
    draftCurrent.current = next
    setDraft(next)
  }

  function beginLine(line?: Line, branch?: LineBranch) {
    if (!playing) return
    const open = draftCurrent.current
    if (open && !line) { setTool('line'); setTab('network'); setSelection(undefined); return }
    if (open && line) {
      if (parked.current) { setNotice({ key: 'workspace.existingWorkspace', error: true }); return }
      parked.current = { draft: { ...open, phase: 'review' }, undo: draftUndo.current, redo: draftRedo.current }
    }
    draftUndo.current = []
    draftRedo.current = []
    if (speed) setSpeed(0)
    if (!open) nextDraftId.current = 0
    setInsertion(undefined)
    editDraft(branch ? makeBranchDraft(current.current, line, branch) : makeDraft(current.current, line), false)
    setTool('line')
    setTab('network')
    return draftCurrent.current
  }

  function changeTool(next: Tool) {
    if (next === 'line') {
      beginLine()
      return
    }
    if (!playing && next !== 'select') return
    cancel()
    setTool(next)
    if (next === 'station' || next === 'modify' || next === 'demolish' || next === 'connect') {
      setTab('network')
      setSelection(undefined)
    }
    if (next === 'modify' || next === 'demolish' || next === 'connect') setSpeed(0)
  }

  function resumeDrawing(reverse = false) {
    const active = draftCurrent.current
    if (!active) return
    const point = draftPosition(current.current, active, active.stops.at(reverse ? 0 : -1) ?? '')
    if (point) setFocusPoint({ ...point })
    editDraft(resumeDraft(active, reverse))
    setTool('line')
    setSelection(undefined)
  }

  function modifyTarget(target: EditTarget, point?: MapTarget['point']) {
    const state = current.current
    const active = draftCurrent.current
    if (point) setFocusPoint({ ...point })
    if (target.type === 'control' && active) {
      editDraft({ ...active, phase: 'modifying', control: target.control, placingStation: false }, false)
    } else if (target.type === 'draftSection' && active) {
      const gap = activeGaps(state, active).some(([from, to]) => sectionKey(from, to) === target.key)
      editDraft(editDraftSection(state, active, target.key, gap), gap)
    } else if (target.type === 'station') {
      const owner = state.lines.find((line) => lineStationIds(line).includes(target.id))
      const branch = owner?.branches?.find((entry) => entry.stops.includes(target.id))
      if (!owner && !active?.stops.includes(target.id)) {
        setSelection({ type: 'station', id: target.id })
        setTool('move')
        return
      }
      const plan = active?.stops.includes(target.id) ? active : beginLine(owner, branch)
      if (!plan) return
      editDraft({ ...plan, phase: 'modifying', localSection: undefined, localStation: target.id,
        redrawing: false, placingStation: false, insertion: undefined, replacement: undefined, control: undefined }, false)
    } else if (target.type === 'section') {
      const owner = state.lines.find((line) => line.id === target.id)
      if (!owner) return
      const branch = owner.branches?.find((entry) => entry.id === target.branchId)
      const plan = active?.id === owner.id && active.branchId === target.branchId && active.kind === 'edit' ?
        active : beginLine(owner, branch)
      if (!plan) return
      const key = sectionKey(branch && target.index === 0 ? branchStart : target.from, target.to)
      editDraft(editDraftSection(state, plan, key), false)
    } else return
    setTool('line')
    setSelection(undefined)
    setTab('network')
  }

  function beginPlanEdit() {
    changeTool('modify')
  }

  function applySectionGeometry() {
    const active = draftCurrent.current
    if (!active?.localSection) return
    const quote = quoteDraft(current.current, active)
    const local = quote.rows.find(({ section }) => sectionKey(section.from, section.to) === active.localSection)
    if (!local || local.radius === 0 || quote.issues.some(({ from, to }) =>
      from && to && sectionKey(from, to) === active.localSection)) {
      setNotice({ key: 'error.curve', error: true })
      return
    }
    editDraft(finishDraftSection(active))
  }

  function removeDraftPart(key: string) {
    const active = draftCurrent.current
    if (!active) return
    if (active.kind === 'edit') {
      const state = current.current
      const owner = state.lines.find((line) => line.id === active.id)
      const branch = owner?.branches?.find((entry) => entry.id === active.branchId)
      const sections = branch?.track ?? owner?.track ?? []
      const index = sections.findIndex((section, i) => sectionKey(branch && !i ? branchStart : section.from, section.to) === key)
      if (owner && index >= 0) prepareDemolition({ type: 'removeSection', id: owner.id, branchId: branch?.id, index }, t('workspace.removeTrack'))
      return
    }
    const [from, to] = key.split('|')
    const gap = pairKey(from, to)
    setConfirmation({ title: t('workspace.removeDraftSection'), body: t('workspace.removeDraftBody'), destructive: true,
      action: () => {
        editDraft({ ...active, phase: 'review', redrawing: false, control: undefined,
          gaps: [...new Set([...active.gaps ?? [], gap])] })
        setEditTarget(undefined)
        setTool('line')
      } })
  }

  function prepareDemolition(command: Action, title: string) {
    const state = current.current
    const preview = applyAction(state.mode === 'career' ? { ...state, mode: 'sandbox' } : state, command)
    if (preview.error || !preview.game) { setNotice({ key: 'error.' + preview.error, error: true }); return }
    const stationAction = command.type === 'skipStop' || command.type === 'removeStation' || command.type === 'removeStationTracks'
    const lines = state.lines.filter((line) => command.type === 'skipStop' ? line.id === command.lineId :
      stationAction ? lineStationIds(line).includes(command.id) : 'id' in command && line.id === command.id)
    const ids = new Set(lines.map((line) => line.id))
    const stopIds = new Set(lines.flatMap(lineStationIds))
    if (stationAction) stopIds.add(command.id)
    const cohorts = [...Object.values(state.queues).flat(), ...state.trains.flatMap((train) => train.loads)]
    const passengers = cohorts.reduce((sum, group) => sum + (group.legs.some((leg) => ids.has(leg.lineId)) ? group.count : 0), 0)
    setConfirmation({ title, body: t('workspace.removeImpact', {
      services: lines.map((line) => lineLabel(line, t, false, state)).join(' / ') || '—',
      stations: number(stopIds.size, locale), passengers: number(passengers, locale), cost: gameMoney(state, preview.cost, locale, false),
    }), destructive: true, action: () => {
      if (!action(command)) return
      setEditTarget(undefined)
      if (draftCurrent.current?.id && !current.current.lines.some((line) => line.id === draftCurrent.current!.id)) resetDraft()
    } })
  }

  function changeConnection(next: ConnectionSelection) {
    setConnection(next)
    if (keepLine !== next.first && keepLine !== next.second) setKeepLine('')
    const id = next.to !== connection.to ? next.to : next.from !== connection.from ? next.from : ''
    const stop = current.current.stations.find((station) => station.id === id)
    if (stop) setFocusPoint({ ...stop.position })
  }

  function submitConnection(merge: boolean) {
    const state = current.current
    const first = state.lines.find((line) => line.id === connection.first)
    const second = state.lines.find((line) => line.id === connection.second)
    if (!first || !second) return
    const keep = keepLine || first.id
    if (merge && through?.line) {
      setConfirmation({ title: t('workspace.merge'), body: t('workspace.mergeBody', { first: lineLabel(first, t, false, state),
        second: lineLabel(second, t, false, state), keep: lineLabel(through.line, t, false, state), cost: gameMoney(state, through.cost, locale, false) }),
      action: () => {
        if (action({ type: 'throughLine', selection: connection, keep })) {
          setConnection(emptyConnection); setKeepLine(''); pick({ type: 'line', id: keep })
        }
      } })
    } else if (!merge && physical?.section) {
      setConfirmation({ title: t('workspace.connector'), body: t('workspace.connectorBody', { cost: gameMoney(state, physical.cost, locale, false) }),
        action: () => { action({ type: 'buildConnection', selection: connection }) } })
    }
  }

  function chooseDraftLine(id: string) {
    const active = draftCurrent.current
    if (!active || active.kind !== 'draw') return
    if (active.connection && active.connection.candidates.some((entry) => entry.lineId === id)) {
      editDraft({ ...active, connection: { ...active.connection, chosen: id } }, false)
      return
    }
    if (active.branch) {
      const owner = current.current.lines.find((line) => line.id === id)
      editDraft(makeBranchDraft(current.current, owner))
      if (owner?.circular) setNotice({ key: 'error.loopNoBranch', error: true })
      return
    }
    const line = extensionChoices(current.current, active.anchor).find((entry) => entry.id === id)
    editDraft({ ...active, id: line?.id, name: line?.name ?? '', circular: false,
      color: line?.color ?? availableLineColor(current.current), automaticName: line ? line.automaticName : true })
  }

  function changeBuildType(branch: boolean) {
    const active = draftCurrent.current
    if (!active || !canDraw(active) || active.localStation || active.localSection) return
    const game = current.current
    if (active.connection) {
      const { point, stationId, candidates, chosen } = active.connection
      const owner = game.lines.find((line) => line.id === chosen)
      if (branch) {
        const location = candidates.find((entry) => entry.lineId === chosen)?.location
        if (!owner || owner.circular || !location) return
        editDraft({ ...makeBranchDraft(game, owner), turnout: location, method: active.method, scheduled: active.scheduled })
      } else {
        const next = { ...makeDraft(game), method: active.method, scheduled: active.scheduled, placingStation: active.placingStation }
        editDraft(stationId ? { ...appendHongKongStop(game, next, stationId), anchor: stationId } :
          { ...next, pending: [point] })
      }
      return
    }
    if (Boolean(active.branch) === branch) return
    const line = branch && selection?.type === 'line' ? game.lines.find((entry) => entry.id === selection.id) : undefined
    editDraft(branch ? makeBranchDraft(game, line || undefined) : makeDraft(game))
  }

  function offerExistingStation(station: Station, use: () => void, create: () => void, inspect = false) {
    const name = stationLabel(current.current, station, t)
    setConfirmation({ title: t('service.stationExists', { station: name }), body: t('service.reusePrompt', { station: name }),
      confirmLabel: t(inspect ? 'service.viewExistingStation' : 'service.useStation'), action: use,
      alternative: { label: t('service.createSeparateStation'), action: create } })
  }

  function addStop(id: string, point?: MapTarget['point'], tolerance = 0, skipStationOffer = false) {
    const active = draftCurrent.current
    if (!active || !canDraw(active) || active.localStation || active.localSection) return
    const state = current.current
    const owner = state.lines.find((line) => line.id === active.id)
    if (active.branch && (!active.turnout || active.relocatingTurnout)) return
    if (!point && id === loopTarget(state, active)) {
      if (owner?.branches?.length) setNotice({ key: 'error.branchedNoLoop', error: true })
      else editDraft(closeDraft(active, id))
      return
    }
    if (active.stops.includes(id)) return
    if (active.circular && active.insertion === undefined && active.replacement === undefined) {
      setNotice({ key: 'topology.loopClosed', error: true })
      return
    }
    if (active.branch && owner && lineStationIds(owner).includes(id) &&
      !owner.branches?.find((branch) => branch.id === active.branchId)?.stops.includes(id)) {
      setNotice({ key: 'error.branchCycle', error: true })
      return
    }
    if (active.kind === 'draw' && active.id && state.lines.find((line) => line.id === active.id)?.stops.includes(id)) {
      setNotice({ key: 'error.invalidStops', error: true })
      return
    }
    let next = active.replacement !== undefined ? replaceDraftStop(active, id, point) :
      state.hongKong ? appendHongKongStop(state, active, id, point, tolerance) : appendDraftStop(active, id, point)
    if (state.hongKong && point) {
      const city = getCity(state.cityId)
      const candidate = next.proposed[id]
      const match = !skipStationOffer && !stationSiteError(city, point) && candidate && !stationSiteError(city, candidate) &&
        existingMtrStationAt(candidate, state.stations.filter((station) => !active.stops.includes(station.id) &&
          !(owner && lineStationIds(owner).includes(station.id))))
      if (match) {
        offerExistingStation(match, () => addStop(match.id), () => addStop(id, point, tolerance, true))
        return
      }
      const siteError = stationSiteError(city, point)
        ?? stationPreview(city, state, roundPoint(next.proposed[id]), undefined, active.method).error
      if (siteError && siteError !== 'tooClose') { setNotice({ key: 'error.' + siteError, error: true }); return }
    }
    if (!active.branch && active.kind === 'draw' && !active.stops.length && !point && !active.pending.length) {
      next = { ...next, anchor: id }
    }
    editDraft(next)
  }

  function setDraftMethod(method: TrackMethod) {
    const active = draftCurrent.current
    if (!active) return
    if (active.localSection) {
      editDraft({ ...active, methods: { ...active.methods, [active.localSection]: method } })
      return
    }
    const last = active.stops.at(-1), before = active.stops.at(-2) ?? (active.branch ? branchStart : undefined)
    if (active.kind !== 'draw' || active.pending.length || !last || !before) {
      editDraft({ ...active, method })
      return
    }
    const stationMethods = { ...active.stationMethods }
    if (active.proposed[last]) stationMethods[last] = method
    if (active.stops.length === 2 && active.proposed[before]) stationMethods[before] = method
    editDraft({ ...active, method, stationMethods, methods: { ...active.methods, [sectionKey(before, last)]: method } })
  }

  function constructionAction(): ConstructionAction | undefined {
    const editing = draftCurrent.current
    if (!editing) return
    if (!isReview(editing)) return
    if (activeGaps(current.current, editing).length || quoteDraft(current.current, editing).error) return
    if (((!current.current.hongKong || editing.branch) && editing.pending.length) || editing.control || editing.relocatingTurnout) {
      setNotice({ key: editing.control ? 'engineering.moveControl' : 'engineering.finishControl', error: true })
      return
    }
    if (editing.branch && (!editing.id || !editing.turnout)) return
    return editing.branch ? { type: 'saveBranch', id: editing.id!, branchId: editing.branchId, location: editing.turnout!, design: editing } :
      { type: 'saveLine', id: editing.id, design: draftDesign(current.current, editing) }
  }

  function previewConstruction() {
    const action = constructionAction()
    if (!action) return
    setRate(0)
    setConstructionReview({ kind: 'forecastProject', game: current.current, action, months: 1 })
  }

  function commitLine() {
    const editing = draftCurrent.current
    if (!editing) return
    if (!isReview(editing)) { finishDrawing(); return }
    const command = constructionAction()
    if (!command) return
    const cached = cachedConstruction.current
    const prediction = cached?.design === editing && cached.game === current.current ? cached.prediction : undefined
    const result = action(command, command.type === 'saveBranch' ? 'topology.branchBuilt' : 'notice.lineBuilt', prediction)
    if (result?.id) {
      resetDraft()
      setTool('select')
      setSelection({ type: 'line', id: result.id })
    }
  }

  function pick(target: Selection) {
    cancel()
    setTab('network')
    setSelection(target)
  }

  function clickMap(target: MapTarget) {
    const state = current.current
    const city = getCity(state.cityId)
    const confirmCost = (cost: number, run: () => void) => {
      if (!canAfford(state, cost)) { setNotice({ key: 'error.funds', error: true }); return }
      if (city.hongKong) setConfirmation({ title: t('hk.confirmConstruction'), body: t('hk.confirmCost', {
        cost: gameMoney(state, cost, locale, false), balance: state.mode === 'sandbox' ? t('common.infinity') : gameMoney(state, state.funds - cost, locale, false),
      }), action: run })
      else run()
    }
    if (tool === 'modify' && target.editTarget) {
      modifyTarget(target.editTarget)
    } else if (tool === 'demolish') {
      setEditTarget(target.editTarget)
    } else if (tool === 'connect') {
      if (target.editTarget?.type !== 'station') return
      const { id } = target.editTarget
      const owners = state.lines.filter((line) => connectionNodes(state, line).includes(id))
      if (!connection.first) {
        if (owners[0]) changeConnection({ ...emptyConnection, first: owners[0].id, from: id })
      } else if (!connection.from && owners.some((line) => line.id === connection.first)) {
        changeConnection({ ...connection, from: id })
      } else if (connection.second) {
        if (owners.some((line) => line.id === connection.second)) changeConnection({ ...connection, to: id })
      } else {
        const other = owners.find((line) => line.id !== connection.first)
        if (other) changeConnection({ ...connection, second: other.id, to: id })
      }
    } else if (tool === 'station') {
      if (target.selection?.type === 'station') { pick(target.selection); return }
      const siteError = city.hongKong && (stationSiteError(city, target.point) ??
        (target.trackPoint && stationSiteError(city, target.trackPoint)))
      if (siteError) {
        setInsertion(undefined)
        setNotice({ key: 'error.' + siteError, error: true })
        return
      }
      const match = city.hongKong && !target.skipStationOffer && existingMtrStationAt(target.trackPoint ?? target.point, state.stations)
      if (match) {
        offerExistingStation(match, () => pick({ type: 'station', id: match.id }), () => clickMap({ ...target, skipStationOffer: true }), true)
        return
      }
      if (target.trackPoint && target.trackLines?.length) {
        const { trackPoint: point, trackLines: available } = target
        if (available.length > 1 || city.hongKong) setInsertion({ point, available, chosen: [available[0]] })
        else insertStation(point, available)
        return
      }
      setInsertion(undefined)
      const point = roundPoint(target.point)
      const quote = stationPreview(city, state, point, undefined, stationMethod)
      if (quote.error) { setNotice({ key: 'error.' + quote.error, error: true }); return }
      confirmCost(quote.cost, () => {
        const result = action({ type: 'buildStation', point, method: stationMethod }, 'notice.built')
        if (result?.id) setSelection({ type: 'station', id: result.id })
      })
    } else if (tool === 'move' && selection?.type === 'station') {
      const quote = relocationQuote(state, selection.id, target.point)
      if (quote.error) { setNotice({ key: 'error.' + quote.error, error: true }); return }
      confirmCost(quote.cost, () => {
        const result = action({ type: 'moveStation', id: selection.id, point: target.point }, 'notice.moved')
        if (result?.id) cancel()
      })
    } else if (tool === 'line' && canDraw(draftCurrent.current)) {
      let active = draftCurrent.current
      if (!active) return
      if (active.localStation && !target.draggedStation) return
      if (target.connection) {
        editDraft({ ...active, connection: target.connection })
        return
      }
      if (active.connection) {
        active = { ...active, connection: undefined }
        editDraft(active, false)
      }
      const placingStation = city.hongKong && placesHongKongStation(active, target.shift)
      if (active.branch && (!active.turnout || active.relocatingTurnout)) {
        const hit = target.turnout
        const owner = state.lines.find((line) => line.id === (hit?.lineId ?? active.id))
        if (owner?.circular) { setNotice({ key: 'error.loopNoBranch', error: true }); return }
        if (!hit || !owner) { setNotice({ key: 'error.turnoutMissing', error: true }); return }
        editDraft({ ...active, id: owner.id, name: owner.name, color: owner.color, turnout: hit.location, relocatingTurnout: false })
        return
      }
      if (target.draggedStation) {
        const error = stationSiteError(city, target.point) ?? stationSiteError(city, roundPoint(target.point))
        if (error) { setNotice({ key: 'error.' + error, error: true }); return }
        editDraft(moveDraftStation(active, target.draggedStation, target.point))
      } else if (target.draggedControl) {
        editDraft(editControl(active, target.draggedControl, target.point))
      } else if (active.control) {
        editDraft(editControl(active, active.control, target.point))
      } else if (target.control && !target.shift && !placingStation) {
        editDraft({ ...active, control: target.control }, false)
      } else if (active.localSection) {
        if (active.redrawing) {
          editDraft(setDraftSectionControls(active, [...(active.controls[active.localSection] ?? []), target.point]))
        } else {
          editDraft(addGeometryControl(state, active, target.point))
        }
      } else if (city.hongKong) {
        if (target.selection?.type === 'station' && target.selection.id === loopTarget(state, active)) {
          addStop(target.selection.id)
          return
        }
        if (placingStation) {
          if (target.selection?.type === 'station') addStop(target.selection.id)
          else addStop('draft-' + nextDraftId.current++, target.point, target.surveyTolerance)
        } else if (target.selection?.type === 'station' && active.stops.includes(target.selection.id)) {
          return
        } else if (surfaceAt(target.point) === 'outside') setNotice({ key: 'error.outsideArea', error: true })
        else if (active.kind === 'edit' && active.insertion === undefined && active.stops.length >= (active.branch ? 1 : 2) &&
          !active.alignmentEnds?.head && !active.alignmentEnds?.tail) {
          editDraft(addGeometryControl(state, active, target.point))
        } else {
          const previous = active.pending.at(-1)
          if (!previous || distance(previous, target.point) >= .45) editDraft({ ...active, pending: [...active.pending, target.point], placingControl: false })
        }
      } else if (target.shift || active.placingControl) {
        if (!active.stops.length) setNotice({ key: 'engineering.startAtStation', error: true })
        else if (active.kind === 'edit' && active.insertion === undefined) {
          editDraft({ ...addGeometryControl(current.current, active, target.point), placingControl: false })
        } else editDraft({ ...active, pending: [...active.pending, target.point], placingControl: false })
      } else if (target.selection?.type === 'station') {
        addStop(target.selection.id)
      } else {
        addStop('draft-' + nextDraftId.current++, target.point)
      }
    } else if (tool === 'select' || tool === 'line') {
      pick(target.selection)
    }
  }

  function insertStation(point: MapTarget['point'], lineIds: string[]) {
    const result = action({ type: 'insertStation', point, lineIds }, 'notice.inserted')
    if (!result?.id) return
    setInsertion(undefined)
    setSelection({ type: 'station', id: result.id })
  }

  function smooth() {
    const active = draftCurrent.current
    if (!active) return
    const next = smoothDraft(current.current, active)
    if (next) editDraft(next)
    else setNotice({ key: 'engineering.smoothingUnavailable', error: true })
  }

  function resetWorkspace(next: GameState, active: boolean) {
    setDialog(undefined)
    setConfirmation(undefined)
    setNotice(undefined)
    setSpeed(0)
    setPlaying(active)
    setSelection(undefined)
    setTab('network')
    pausedUndo.current = []
    pausedRedo.current = []
    setUndoSize(0)
    setRedoSize(0)
    reachedMilestones.current = next.milestones.length
    cancel()
    resetDraft(false)
    setConnection(emptyConnection)
    setKeepLine('')
    replaceGame(next)
    setConstructionReview(undefined)
    setProjectReport(undefined)
    if (active) queueSavedForecasts(next, session + 1)
    else queueOpeningForecast([])
    setSession((value) => value + 1)
  }

  function mainMenu() {
    if (playing) saveCurrent()
    resetWorkspace(example, false)
  }

  function startGame(mode: Mode) {
    resetWorkspace(newGame(mode, HONG_KONG), true)
    saveCurrent()
  }

  function choose(mode: Mode) {
    if (save) setConfirmation({ title: t('menu.replaceTitle'), body: t('menu.replaceBody'), action: () => startGame(mode), destructive: true })
    else startGame(mode)
  }

  function resume() {
    const slot = loadGame(storage)
    if (!slot) {
      setNotice({ key: 'settings.noSave', error: true })
      return
    }
    resetWorkspace(slot.game, true)
    const saved = slot.planning as { active?: unknown; parked?: unknown } | undefined
    const open = restoreDraft(slot.game, saved?.active)
    const previous = restoreDraft(slot.game, saved?.parked)
    if (open || previous) {
      if (open && previous) parked.current = { draft: previous, undo: [], redo: [] }
      const active = open ?? previous!
      editDraft(active, false)
      nextDraftId.current = Math.max(-1, ...[active, previous].flatMap((plan) =>
        Object.keys(plan?.proposed ?? {}).map((id) => Number(id.replace(/^draft-/, ''))).filter(Number.isFinite))) + 1
      setTool('line')
    }
    setSave(slot)
    setNotice({ key: 'settings.loaded' })
  }

  function requestReset() {
    setDialog(undefined)
    setConfirmation({
      title: t('settings.resetTitle'), body: t('settings.resetBody'), destructive: true,
      action: () => {
        if (!clearGame(storage)) { setNotice({ key: 'settings.saveError', error: true }); return }
        setSave(undefined)
        resetWorkspace(example, false)
        setNotice({ key: 'settings.resetDone' })
      },
    })
  }

  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (dialog || confirmation) return
      if (advanceRun.current || reportOpen) return
      if (event.target instanceof HTMLElement &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName) || event.target.isContentEditable)) return
      if (playing && event.key === 'Escape') { cancel(); setSelection(undefined); return }
      const key = event.key.toLowerCase()
      if (key === '?' && !event.repeat) { setDialog('help'); return }
      if (!playing || event.repeat) return
      if (event.key === 'Enter' && tool === 'line' && canDraw(draftCurrent.current) && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        finishDrawing()
      } else if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault()
        stepHistory(event.shiftKey)
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (key === 'v') changeTool('select')
        if (key === 's') changeTool('station')
        if (key === 'l') changeTool('line')
        if (key === 'm') changeTool('modify')
        if (key === 'd') changeTool('demolish')
        if (key === 't') changeTool('connect')
        if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault()
          setRate(speed ? 0 : 1)
        }
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  })

  const act = (command: Action) => Boolean(action(command, command.type === 'buyTrain' ? 'notice.bought' : undefined))
  const selectLine = (id: string) => pick({ type: 'line', id })
  const selectStation = (id: string) => pick({ type: 'station', id })
  const selectTrain = (id: string) => pick({ type: 'train', id })
  const back = () => pick(undefined)
  const changeLanguage = (language: Settings['language']) => setSettings((value) => ({ ...value, language }))
  const line = selection?.type === 'line' ? game.lines.find((entry) => entry.id === selection.id) : undefined
  const stationNode = selection?.type === 'station' ? stationNetwork.get(selection.id) : undefined
  const station = stationNode?.station
  const train = selection?.type === 'train' ? game.trains.find((entry) => entry.id === selection.id) : undefined
  const gateway = selection?.type === 'gateway' ? borderGateways.find((gate) => gate.id === selection.id) : undefined
  function pickGateway(id: GatewayId, locate = false) {
    pick({ type: 'gateway', id })
    if (locate) setFocusPoint({ ...borderGateways.find((gate) => gate.id === id)!.point })
  }
  const showTabs = playing || Boolean(selection)
  const showHint = playing && tool !== 'select'
  const showDraft = draft && draftQuote && (tool === 'line' || tool === 'modify' || tool === 'select' && !selection)
  const draftHistory = draft && (tool === 'line' || tool === 'modify')
  const hint = tool === 'station' ? 'buildHint' : tool === 'move' ? 'moveHint' : 'lineHint'
  const completedProject = game.projects?.find((item) => item.id === projectReport)
  const opening = openingForecasts.find((job) => job.session === session)
  const openingRequest = opening?.request

  return <div className="app-shell">
    <Header game={game} playing={playing} language={settings.language} change={changeLanguage}
      menu={mainMenu} settings={() => setDialog('settings')} help={() => setDialog('help')}
      advance={advanceCalendar} canAdvance={!advancing}/>
    <Indicators game={game} metrics={metrics} satisfaction={playing ? () => {
      setTab('analytics')
      setSatisfactionFocus((value) => value + 1)
      requestAnimationFrame(() => document.getElementById('satisfaction-analysis')?.scrollIntoView({ block: 'nearest' }))
    } : undefined}/>
    <main className="workspace" aria-label={t('app.board')}>
      <Tools tool={tool} playing={playing} select={changeTool} undo={() => stepHistory()} redo={() => stepHistory(true)}
        canUndo={draftHistory ? draftUndo.current.length > 0 : undoSize > 0}
        canRedo={draftHistory ? draftRedo.current.length > 0 : redoSize > 0} canCancel={showHint} cancel={cancel}/>
      <section className="map-panel" aria-label={t('map.name')}>
        <CityMap key={session} game={game} stationNetwork={stationNetwork} reach={reach} layer={settings.layer} tool={tool} speed={speed}
          quality={settings.graphics ?? 'high'} stats={settings.monitor ? performanceStats.current : undefined}
          setLayer={(layer) => setSettings((value) => ({ ...value, layer }))} selected={selection}
          borderFilter={settings.borderFilter} setBorderFilter={(filter) => setSettings((value) => ({ ...value, borderFilter: filter }))}
          pickGateway={(id) => pickGateway(id)}
          flat={settings.view === 'plan'} toggleView={() => setSettings((value) =>
            ({ ...value, view: value.view === 'plan' ? 'city' : 'plan' }))}
          draft={draft} draftQuote={draftQuote} insertionPoint={insertion?.point}
          focusPoint={focusPoint} demolitionTarget={editTarget} throughPreview={throughPreview}
          editPlan={beginPlanEdit} discardDraft={discardDraft} applySection={applySectionGeometry} resumeDraft={() => resumeDrawing()}
          clickMap={clickMap} addStop={addStop} stationMethod={stationMethod} setStationMethod={setStationMethod}
          chooseDraftLine={chooseDraftLine} commitLine={commitLine} cancelDraft={cancel} smooth={smooth}
          changeBuildType={changeBuildType}
          draftMethod={setDraftMethod}
          scheduleDraft={(scheduled) => {
            const active = draftCurrent.current
            if (active) editDraft({ ...active, scheduled })
          }}
          setDraftPlacement={(placingStation) => {
            const active = draftCurrent.current
            if (active) editDraft({ ...active, placingStation, ...(placingStation ? {} : { insertion: undefined, replacement: undefined }) }, false)
          }}
          toggleControl={() => {
            const active = draftCurrent.current
            if (active) editDraft({ ...active, placingControl: !active.placingControl }, false)
          }}/>
        {settings.monitor && <PerformancePanel stats={performanceStats.current}/>}
        {showHint && tool !== 'line' && <div className="map-mode-hint">
          <MapPinPlus size={16}/>
          <span>{t(tool === 'modify' ? 'workspace.selectSection' : tool === 'demolish' ? 'workspace.removeTool' : tool === 'connect' ?
            'workspace.pickThrough' : game.hongKong && tool === 'station' ? 'hk.stationHint' : 'tool.' + hint)}</span>
          <button type="button" onClick={cancel} aria-label={t('common.cancel')} title={t('common.cancel')}><kbd>Esc</kbd></button>
        </div>}
        {notice && <div className={'game-toast' + (notice.error ? ' error' : '')} role="status">
          {notice.error ? <TriangleAlert size={17}/> : <Check size={17}/>}
          <span>{notice.milestone ? t(notice.key, { name: t('milestone.' + notice.milestone) }) :
            notice.procurement ? t(notice.key, { cost: gameMoney(game, notice.procurement, locale, false) }) : t(notice.key)}</span>
          <button type="button" onClick={() => setNotice(undefined)} title={t('common.close')} aria-label={t('common.close')}><X size={15}/></button>
        </div>}
      </section>
      <aside className="inspector">
        {showTabs && <div className="inspector-tabs">
          <button type="button" aria-pressed={tab === 'network'} onClick={() => { setTab('network'); setSelection(undefined) }}><Route size={16}/>{t('panel.network')}</button>
          <button type="button" aria-pressed={tab === 'analytics'} onClick={() => setTab('analytics')}><BarChart3 size={16}/>{t('panel.analytics')}</button>
        </div>}
        <div className="inspector-body">
          {tab === 'analytics' && showTabs ? <><AnalyticsPanel game={game} metrics={metrics}/>
              {playing && game.hongKong && <><FarePanel game={game} apply={(command) => !!action(command)} onPreview={() => setRate(0)}/>
                <SatisfactionPanel game={game} focus={satisfactionFocus}/><ProjectHistory game={game} open={setProjectReport}/>
                <BorderAnalytics game={game} find={(id) => pickGateway(id, true)}
                  track={(id, tracking) => { act({ type: 'trackBorderChallenge', id, tracking }) }}/></>}
              <CalendarReports game={game} openLast={() => showReport(true)} focus={(point) => setFocusPoint({ ...point })}/></>
            : tool === 'connect' ? <ThroughPanel game={game} value={connection} keep={keepLine} change={changeConnection}
              setKeep={setKeepLine} quote={through} physical={physical} submit={submitConnection}/>
            : tool === 'demolish' ? <DemolitionPanel game={game} target={editTarget} draft={draft} run={prepareDemolition}
              clearBuiltControl={() => {
                if (editTarget?.type !== 'builtControl') return
                const { section, control, point } = editTarget
                modifyTarget(section, point)
                const active = draftCurrent.current
                if (active?.localSection === control.key) editDraft(editControl(active, control))
              }}
              clearDraftTrack={removeDraftPart} clearDraftControl={() => {
                const active = draftCurrent.current
                if (!active || editTarget?.type !== 'control') return
                const control = editTarget.control
                setConfirmation({ title: t('engineering.removeControl'), body: t('workspace.removeDraftBody'), destructive: true,
                  action: () => {
                    editDraft({ ...editControl(active, control), phase: 'review' })
                    setEditTarget(undefined)
                    setTool('line')
                  } })
              }} clearDraftStation={(id) => {
                const active = draftCurrent.current
                if (!active?.proposed[id]) return
                const index = active.stops.indexOf(id)
                const before = active.stops[index - 1] ?? (active.circular ? active.stops.at(-1) : undefined)
                const after = active.stops[index + 1] ?? (active.circular ? active.stops[0] : undefined)
                setConfirmation({ title: t('workspace.removeDraftStation'), body: t('workspace.removeDraftStationBody'), destructive: true,
                  action: () => {
                    editDraft({ ...active, phase: 'review', stops: active.stops.filter((stop) => stop !== id),
                      gaps: before && after ? [...active.gaps ?? [], pairKey(before, after)] : active.gaps })
                    setEditTarget(undefined)
                    setTool('line')
                  } })
              }}/>
            : showDraft && draft && draftQuote ? <LineEditor game={game} draft={draft} quote={draftQuote}
              defaultName={t('line.defaultName', { number: editedLine?.number ?? defaultLine })}
              change={(next) => {
                editDraft(next)
                if (tool !== 'line' && (next.insertion !== undefined || next.replacement !== undefined || next.relocatingTurnout)) setTool('line')
              }} cancel={cancel} commit={commitLine} modify={modifyTarget} redraw={() => {
                const active = draftCurrent.current
                if (active?.localSection) editDraft(editDraftSection(current.current, active, active.localSection, true))
              }} removeTrack={removeDraftPart} resume={resumeDrawing} discard={discardDraft} forecast={previewConstruction}/>
            : insertion ? <InsertionPanel game={game} available={insertion.available} chosen={insertion.chosen}
              quote={quoteInsertion(game, insertion.point, insertion.chosen)}
              toggle={(id) => setInsertion({ ...insertion, chosen: insertion.chosen.includes(id)
                ? insertion.chosen.filter((entry) => entry !== id) : [...insertion.chosen, id] })}
              cancel={() => setInsertion(undefined)} commit={() => insertStation(insertion.point, insertion.chosen)}/>
            : stationNode && station ? <StationPanel key={station.id} game={game} node={stationNode} network={stationNetwork}
              reach={reach} playing={playing} act={act} back={back} pickLine={selectLine} pickStation={selectStation}
              move={() => modifyTarget({ type: 'station', id: station.id }, station.position)} remove={() => {
                changeTool('demolish'); setEditTarget({ type: 'station', id: station.id })
              }}/>
            : line ? <LinePanel key={line.id} game={game} line={line} playing={playing} back={back} station={selectStation}
              projectHistory={<ProjectHistory game={game} lineId={line.id} open={setProjectReport}/>}
              addStation={() => changeTool('station')}
              editBranch={(branch) => beginLine(line, branch)}
              removeBranch={(branch) => prepareDemolition({ type: 'removeBranch', id: line.id, branchId: branch.id }, t('topology.removeBranch'))}
              removeSection={(index) => prepareDemolition({ type: 'removeSection', id: line.id, index }, t('hk.removeSection'))}
              editSection={(index, branch) => {
                const section = typeof index === 'string' ? line.openEnds?.[index] : (branch?.track ?? line.track)[index]
                if (section) modifyTarget({ type: 'section', id: line.id, from: section.from, to: section.to, index, branchId: branch?.id },
                  pointOnTrack(section.pieces, trackLength(section.pieces) / 2))
              }}
              edit={() => beginLine(line)} act={act} pickTrain={selectTrain}
              remove={() => prepareDemolition({ type: 'removeLine', id: line.id }, t('line.removeTitle'))}/>
            : selection?.type === 'track' ? <SharedTrackPanel game={game} id={selection.id} back={back} pickLine={selectLine}/>
            : train ? <TrainPanel game={game} train={train} playing={playing} back={() => selectLine(train.lineId)} act={act}
              pickLine={() => selectLine(train.lineId)} sell={() => setConfirmation({
                title: t('train.sellTitle'), body: t('train.sellBody', { cost: gameMoney(game, trainRefund(game), locale) }), destructive: true,
                action: () => { if (act({ type: 'sellTrain', id: train.id })) selectLine(train.lineId) },
              })}/>
            : selection?.type === 'district' ? <DistrictPanel game={game} reach={reach} id={selection.id} back={back}/>
            : gateway ? <GatewayPanel game={game} id={gateway.id} active={reach.active} back={back}
              focus={() => setFocusPoint({ ...gateway.feeder })}/>
            : playing ? <NetworkOverview game={game} network={stationNetwork} metrics={metrics} guidance={settings.guides}
              create={() => beginLine()} pickLine={selectLine} pickStation={selectStation} start={() => setRate(1)}/>
            : <ModeMenu save={save} choose={choose} resume={resume} game={game} selectLine={(entry) => selectLine(entry.id)}/>}
        </div>
      </aside>
    </main>
    <Footer playing={playing} speed={speed} setSpeed={setRate} game={game} selectLine={selectLine}/>
    {dialog === 'settings' && <SettingsDialog settings={settings} canSave={playing} canLoad={Boolean(save)}
      language={changeLanguage} hints={() => setSettings((value) => ({ ...value, guides: !value.guides }))}
      graphics={(graphics) => setSettings((value) => ({ ...value, graphics }))}
      monitor={() => setSettings((value) => ({ ...value, monitor: !value.monitor }))}
      save={() => { saveCurrent(true); setDialog(undefined) }} load={resume} reset={requestReset} menu={mainMenu}
      close={() => setDialog(undefined)}/>}
    {dialog === 'help' && <HelpDialog close={() => setDialog(undefined)} hongKong={Boolean(game.hongKong)}/>}
    {advancing && <AdvanceDialog game={game} progress={advancing} cancel={stopCalendarAdvance}/>}
    {reportOpen && game.operatingBook?.lastAdvance && <AdvanceReportDialog game={game} report={game.operatingBook.lastAdvance}
      close={() => showReport(false)}/>}
    {constructionReview && <ConstructionForecastDialog request={constructionReview}
      close={() => setConstructionReview(undefined)} cache={(prediction) => {
        if (draftCurrent.current && current.current === constructionReview.game) {
          cachedConstruction.current = { design: draftCurrent.current, game: constructionReview.game, prediction }
        }
      }} build={() => { setConstructionReview(undefined); commitLine() }}/>}
    {completedProject && <ProjectReportDialog game={game} project={completedProject} close={() => setProjectReport(undefined)}/>}
    {openingRequest && <OpeningForecast key={openingRequest.project.id} request={openingRequest} complete={(prediction) => {
      if (advanceRun.current) return
      const state = current.current
      queueOpeningForecast((queue) => queue.filter((job) => job !== opening))
      if (prediction && state.projects?.some((project) => project.id === openingRequest.project.id && !project.forecast)) {
        replaceGame({ ...state, projects: state.projects.map((project) => {
          if (project.id !== openingRequest.project.id) return project
          const { forecastBasis, ...record } = project
          return { ...record, forecast: prediction }
        }) })
      }
    }}/>}
    {confirmation && <ConfirmDialog title={confirmation.title} body={confirmation.body} destructive={confirmation.destructive} confirmLabel={confirmation.confirmLabel}
      alternative={confirmation.alternative && { label: confirmation.alternative.label, action: () => { setConfirmation(undefined); confirmation.alternative!.action() } }}
      close={() => setConfirmation(undefined)} onConfirm={() => { setConfirmation(undefined); confirmation.action() }}/>}
  </div>
}
