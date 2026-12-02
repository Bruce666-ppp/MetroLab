import { advanceGame } from './simulation.ts'
import { runCalendarAdvance } from './calendarAdvance.ts'
import { forecastConstruction, forecastFare, forecastOpening } from './forecast.ts'
import { clockSnapshot } from './simulationMessages.ts'
import type { SimulationRequest, SimulationResponse } from './simulationMessages.ts'
import type { GameState } from './types.ts'

let game: GameState | undefined
const send = (message: SimulationResponse) => self.postMessage(message)
const progress = (fraction: number) => send({ kind: 'forecastProgress', fraction })
const failed = () => send({ kind: 'forecastError' })
self.addEventListener('message', (event: MessageEvent<SimulationRequest>) => {
  const request = event.data
  if ('kind' in request && request.kind === 'forecastFare') {
    void forecastFare(request.game, request.policy, progress)
      .then((comparison) => send(comparison ? { kind: 'fareForecastDone', comparison } : { kind: 'forecastError' }), failed)
    return
  }
  if ('kind' in request && request.kind === 'forecastProject') {
    void forecastConstruction(request.game, request.action, request.months, progress)
      .then((forecast) => send(forecast ? { kind: 'forecastProjectDone', forecast } : { kind: 'forecastError' }), failed)
    return
  }
  if ('kind' in request && request.kind === 'forecastOpening') {
    void forecastOpening(request.game, request.project, progress)
      .then((prediction) => send({ kind: 'forecastOpeningDone', prediction }), failed)
    return
  }
  if ('kind' in request) {
    void runCalendarAdvance(request.game, request.months, { progress: (progress) => send({ kind: 'calendarProgress', progress }) })
      .then((result) => { if (result) send({ kind: 'calendarDone', ...result }) }, () => send({ kind: 'calendarError' }))
    return
  }
  const { game: incoming, minutes } = request
  if (incoming) game = incoming
  if (!game) return
  const before = game
  const start = performance.now()
  game = advanceGame(game, minutes)
  send({ kind: 'advanced', runtime: clockSnapshot(game, before), simulationMs: performance.now() - start })
})
send('ready')
