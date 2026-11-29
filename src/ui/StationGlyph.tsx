import { memo } from 'react'
import type { StationKind } from '../engine/stations.ts'

export const stationGlyphRadius: Record<StationKind, number> = {
  standalone: 6.8, ordinary: 8.3, terminal: 9.1, shared: 9.1, interchange: 13.4,
}

export const StationGlyph = memo(function StationGlyph({ kind, colors }: { kind: StationKind; colors: readonly string[] }) {
  const color = colors[0] || '#44736c'
  const radius = stationGlyphRadius[kind]
  if (kind === 'interchange') {
    const count = colors.length
    const orbit = count === 2 ? 4.8 : 6
    const dot = count <= 4 ? 3 : Math.min(2.7, (Math.PI * orbit) / count * 0.66)
    return <g className="station-glyph" aria-hidden="true">
      <circle r={radius} fill="#233c3b" stroke="#fffffa" strokeWidth="2.8"/>
      {colors.map((rim, index) => {
        const angle = (count === 2 ? Math.PI : -Math.PI / 2) + index * 2 * Math.PI / count
        return <circle key={index} cx={Math.cos(angle) * orbit} cy={Math.sin(angle) * orbit} r={dot}
          fill="#fffffa" stroke={rim} strokeWidth={Math.min(2.5, dot * .9)}/>
      })}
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
