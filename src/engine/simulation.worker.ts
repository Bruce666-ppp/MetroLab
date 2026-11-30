import { advanceGame } from './simulation.ts'
import { clockSnapshot } from './simulationMessages.ts'
import type { SimulationRequest, SimulationResponse } from './simulationMessages.ts'
import type { GameState } from './types.ts'

let game: GameState | undefined
const send = (message: SimulationResponse) => self.postMessage(message)
self.addEventListener('message', (event: MessageEvent<SimulationRequest>) => {
  const { game: incoming, minutes } = event.data
  if (incoming) game = incoming
  if (!game) return
  const start = performance.now()
  game = advanceGame(game, minutes)
  send({ kind: 'advanced', runtime: clockSnapshot(game), simulationMs: performance.now() - start })
})
send('ready')
