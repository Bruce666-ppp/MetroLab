import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { number } from './format.ts'
import type { PerformanceStats } from './performanceStats.ts'

type Reading = PerformanceStats & { fps: number; averageFps: number; frameMs: number; heapMiB?: number }

export const PerformancePanel = memo(function PerformancePanel({ stats }: { stats: PerformanceStats }) {
  const { t, i18n } = useTranslation()
  const [reading, setReading] = useState<Reading>()
  useEffect(() => {
    let previous: number | undefined
    let samples = 0, elapsed = 0, allSamples = 0, allElapsed = 0
    let frame = 0
    const update = (now: number) => {
      if (previous !== undefined) {
        const delta = now - previous
        samples++
        elapsed += delta
        allSamples++
        allElapsed += delta
        if (elapsed >= 750) {
          const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
          setReading({ ...stats, fps: samples * 1000 / elapsed, averageFps: allSamples * 1000 / allElapsed,
            frameMs: elapsed / samples, heapMiB: memory?.usedJSHeapSize ? memory.usedJSHeapSize / 2 ** 20 : undefined })
          samples = elapsed = 0
        }
      }
      previous = now
      frame = requestAnimationFrame(update)
    }
    const reset = () => { previous = undefined; samples = elapsed = 0 }
    document.addEventListener('visibilitychange', reset)
    frame = requestAnimationFrame(update)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', reset)
    }
  }, [stats])
  const format = (value?: number) => value === undefined ? '—' : number(value, i18n.resolvedLanguage ?? 'en')
  const ms = (value?: number) => value === undefined ? '—' : t('performance.ms', { value: format(value) })
  const count = (key: 'visible' | 'total') => reading?.railway ?
    format(reading.railway[key] + (reading.canvas?.[key] ?? 0)) : '—'
  const entries = [
    ['fps', format(reading?.fps)], ['averageFps', format(reading?.averageFps)], ['frameTime', ms(reading?.frameMs)],
    ['drawCalls', format(reading?.canvas?.drawCalls)], ['visible', count('visible')], ['total', count('total')],
    ['simulation', ms(reading?.simulation?.duration)], ['roundTrip', ms(reading?.simulation?.roundTrip)],
    ['heap', reading?.heapMiB === undefined ? '—' : t('performance.mib', { value: format(reading.heapMiB) })],
  ]
  return <section className="performance-panel" aria-label={t('performance.title')} data-testid="performance-panel">
    <h2>{t('performance.title')}</h2>
    <dl>{entries.map(([key, value]) => <div key={key}><dt>{t('performance.' + key)}</dt><dd>{value}</dd></div>)}</dl>
  </section>
})
