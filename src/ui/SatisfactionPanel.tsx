import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCity } from '../engine/city.ts'
import { borderGateways } from '../engine/borderHistory.ts'
import { fareRiders } from '../engine/fares.ts'
import { operatingReport, previousOperatingReport, reportPeriods } from '../engine/reports.ts'
import { satisfactionFactors, satisfactionScore } from '../engine/satisfaction.ts'
import type { SatisfactionBook } from '../engine/satisfaction.ts'
import type { GameState, ReportPeriod } from '../engine/types.ts'
import { dateLabel, districtLabel, lineLabel, number } from './format.ts'

const scopes = ['network', 'lines', 'districts', 'riders'] as const
type Scope = typeof scopes[number]
function readScope(book: SatisfactionBook | undefined, scope: Scope, id: string) {
  if (!book) return
  if (scope === 'network') return book.network
  if (scope === 'riders') return book.riders[id as keyof typeof book.riders]
  return book[scope][id]
}

export function SatisfactionPanel({ game, focus }: { game: GameState; focus: number }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return <details key={focus} className="section-methods satisfaction-panel" id="satisfaction-analysis" open={focus > 0 || undefined}
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('satisfaction.title')}</summary>
    {(open || focus > 0) && <SatisfactionDetails game={game}/>}
  </details>
}

function SatisfactionDetails({ game }: { game: GameState }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const [scope, setScope] = useState<Scope>('network')
  const [selected, setSelected] = useState('')
  const [period, setPeriod] = useState<ReportPeriod>('day')
  const scoreText = (score: number) => t('satisfaction.score', { score: number(score, locale) })
  const book = operatingReport(game, period).satisfaction
  const districtName = (id: string) => {
    const area = getCity(game.cityId).districts.find((district) => district.id === id)
    const gate = borderGateways.find((entry) => '@' + entry.id === id)
    return area ? districtLabel(area, t) : gate ? t('border.gateway.' + gate.id) :
      id.startsWith('@') ? t('calendar.gateway.' + id.slice(1), { defaultValue: id.slice(1) }) : id
  }
  const options = scope === 'network' ? [] : scope === 'lines' ?
    game.lines.map((line) => [line.id, lineLabel(line, t, false, game)]) : scope === 'riders' ?
      fareRiders.map((rider) => [rider, t('satisfaction.rider.' + rider)]) :
      Object.keys(book?.districts ?? {}).map((id) => [id, districtName(id)]).sort((a, b) => a[1].localeCompare(b[1], locale))
  const id = options.some(([value]) => value === selected) ? selected : options[0]?.[0] ?? ''
  const slice = readScope(book, scope, id)
  const score = satisfactionScore(slice)
  const previous = satisfactionScore(readScope(previousOperatingReport(game, period)?.satisfaction, scope, id))
  const daily = game.operatingBook?.satisfactionDays?.filter((day) => day.count >= 20).slice(-7) ?? []
  return <>
    <div className="operation-inputs">
      <label className="select-field">{t('satisfaction.scope')}
        <select value={scope} onChange={(event) => { setScope(event.target.value as Scope); setSelected('') }}>
          {scopes.map((option) => <option key={option} value={option}>{t('satisfaction.' + option)}</option>)}
        </select>
      </label>
      <label className="select-field">{t('satisfaction.period')}
        <select value={period} onChange={(event) => setPeriod(event.target.value as ReportPeriod)}>
          {reportPeriods.map((option) => <option key={option} value={option}>{t('calendar.periods.' + option)}</option>)}
        </select>
      </label>
    </div>
    {scope !== 'network' && options.length > 0 && <label className="select-field">{t('satisfaction.' + scope)}
      <select value={id} onChange={(event) => setSelected(event.target.value)}>
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>}
    {score !== undefined && slice ? <>
      <p className="satisfaction-score"><strong>{scoreText(score)}</strong> {t('satisfaction.sample', { value: number(slice.count, locale, 0) })}</p>
      {previous !== undefined && <p className="small-hint">{t('satisfaction.previous', { score: scoreText(previous) })}</p>}
      <ol className="satisfaction-factors">
        {satisfactionFactors.map((key, i) => ({ key, value: slice.factors[i] / slice.count }))
          .sort((a, b) => a.value - b.value).map(({ key, value }) => <li key={key}>
            <span>{t('satisfaction.factor.' + key)}</span><meter min="0" max="100" value={value}/><b>{number(value, locale, 0)}</b>
          </li>)}
      </ol>
    </> : <p className="small-hint">{t('satisfaction.insufficient')}</p>}
    {scope === 'network' && daily.length > 0 && <details className="section-methods"><summary>{t('satisfaction.trend')}</summary>
      <ul className="fare-history">{daily.map((day) => <li key={day.minute}>{dateLabel({ ...game, minute: day.minute }, locale)}
        {' · '}{scoreText(day.score / day.count)}</li>)}</ul>
    </details>}
  </>
}
