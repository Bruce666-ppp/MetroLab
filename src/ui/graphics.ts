import type { GraphicsQuality } from '../engine/save.ts'

export const graphics = {
  low: { pixelRatio: .85, buildingDetail: 1.85, streetScale: 1.55, outlines: false, shades: false, night: .76, glow: false, smoothing: 'low' },
  medium: { pixelRatio: 1.3, buildingDetail: 1.3, streetScale: 1.22, outlines: false, shades: true, night: .9, glow: false, smoothing: 'medium' },
  high: { pixelRatio: 2, buildingDetail: 1, streetScale: 1, outlines: true, shades: true, night: 1, glow: true, smoothing: 'medium' },
  ultra: { pixelRatio: 2.6, buildingDetail: .72, streetScale: .8, outlines: true, shades: true, night: 1.15, glow: true, smoothing: 'high' },
} as const satisfies Record<GraphicsQuality, {
  pixelRatio: number; buildingDetail: number; streetScale: number; outlines: boolean; shades: boolean; night: number
  glow: boolean; smoothing: ImageSmoothingQuality
}>
