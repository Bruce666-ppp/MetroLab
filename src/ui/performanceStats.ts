export interface PerformanceStats {
  canvas?: { drawCalls: number; visible: number; total: number }
  railway?: { visible: number; total: number }
  simulation?: { duration: number; roundTrip?: number }
}
