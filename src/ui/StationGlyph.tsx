import { memo } from 'react'
import type { StationKind } from '../engine/stations.ts'

export const stationGlyphRadius: Record<StationKind, number> = {
  standalone: 6.8, ordinary: 8.3, terminal: 9.1, shared: 9.1, interchange: 13.4,
}

export const StationGlyph = memo(function StationGlyph({ kind, colors }: { kind: StationKind; colors: readonly string[] }) {
  const color = colors[0] || '#44736c'
  const radius = stationGlyphRadius[kind]
  if (kind === 'interchange') {
    return <g className="station-glyph" data-testid="interchange-glyph" aria-hidden="true">
      <circle r={radius} fill="#233c3b" stroke="#fffffa" strokeWidth="2.8"/>
      <path d="M-6-3.4H6L2.7-6.5M6 3.4H-6l3.3 3.1" fill="none" stroke="#fffffa"
        strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
  }
  return <g className="station-glyph" aria-hidden="true">
    <circle r={radius + .65} fill="#fffffa"/>
    <circle r={radius - 1.25} fill="#fffffa" stroke={color} strokeWidth={kind === 'terminal' ? '3.4' : '3'}/>
    {kind === 'terminal' && <path d="M-2.5 0H2.5" stroke={color} strokeWidth="2.4" strokeLinecap="round"/>}
    {kind === 'shared' && <circle r="2.7" fill={colors[1] ?? color}/>}
    {kind === 'standalone' && <circle r="1.4" fill={color}/>}
  </g>
})
