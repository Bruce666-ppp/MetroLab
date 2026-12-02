import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Action } from '../engine/actions.ts'
import { activeFare, defaultFarePolicy, discountRiders, fareCents, fareModes, validFarePolicy } from '../engine/fares.ts'
import type { Discounts, FareMode, FarePolicy, Rounding } from '../engine/fares.ts'
import type { GameState } from '../engine/types.ts'
import { dateLabel, lineLabel, number } from './format.ts'
import { FareForecastDialog } from './ForecastPanel.tsx'
import type { ForecastRequest } from './ForecastPanel.tsx'

const distances = [2, 5, 10, 20, 40]

export function FarePanel({ game, apply, onPreview }: { game: GameState; apply: (action: Action) => boolean; onPreview: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? 'en'
  const current = activeFare(game)
  const suggested = defaultFarePolicy(game)
  const [draft, setDraft] = useState<FarePolicy>(() => current ?? suggested)
  const [open, setOpen] = useState(false)
  const [request, setRequest] = useState<Extract<ForecastRequest, { kind: 'forecastFare' }>>()
  const valid = validFarePolicy(draft)
  const changed = JSON.stringify(current) !== JSON.stringify(draft)
  const money = (cents: number) => t('fare.hkd', { value: number(cents / 100, locale, 2) })
  const field = (key: string, value: number, update: (value: number) => void, cents = true, max = cents ? 1000 : 200) =>
    <label className="input-field">{t('fare.' + key)}
      <input type="number" value={cents ? value / 100 : value} min="0" max={max} step={cents ? '.01' : '.1'}
        onChange={(event) => update(cents ? Math.round(Number(event.target.value) * 100) : Number(event.target.value))}/>
    </label>
  const concessions = (rules: Discounts | undefined, update: (value?: Discounts) => void) => <fieldset className="fare-group">
    <legend>{t('fare.discounts')}</legend>
    <label className="fare-check"><input type="checkbox" checked={!!rules} onChange={(event) => update(event.target.checked ? {} : undefined)}/>
      {t('fare.enableDiscounts')}</label>
    {rules && <div className="operation-inputs">{discountRiders.map((rider) => <div key={rider}>
      {field(rider, rules[rider] ?? 0, (value) => update({ ...rules, [rider]: value }), false, 100)}
    </div>)}</div>}
  </fieldset>
  const limits = (mode: 'distance' | 'tiered') => {
    const rule = draft[mode]
    const update = (patch: Partial<typeof rule>) => setDraft({ ...draft, [mode]: { ...rule, ...patch } })
    return <>
      {field('min', rule.min, (min) => update({ min }))}
      {field('max', rule.max, (max) => update({ max }))}
      <label className="select-field">{t('fare.round')}
        <select value={rule.round} onChange={(event) => update({ round: Number(event.target.value) as Rounding })}>
          {[1, 10, 50, 100].map((amount) => <option key={amount} value={amount}>{money(amount)}</option>)}
        </select>
      </label>
    </>
  }
  return <><details className="section-methods fare-manager" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('fare.title')} · {t('fare.mode.' + (current?.mode ?? 'legacy'))}</summary>
    {open && <form data-testid="fare-management" onSubmit={(event) => {
      event.preventDefault()
      if (valid && changed) {
        onPreview()
        setRequest({ kind: 'forecastFare', game, policy: draft })
      }
    }}>
      <p className="small-hint">{t('fare.recommended', { fare: money(suggested.flat.cents) })}</p>
      <label className="select-field">{t('fare.modeLabel')}
        <select aria-label={t('fare.modeLabel')} value={draft.mode} onChange={(event) => setDraft({ ...draft, mode: event.target.value as FareMode })}>
          {fareModes.map((mode) => <option key={mode} value={mode}>{t('fare.mode.' + mode)}</option>)}
        </select>
      </label>
      {draft.mode === 'flat' && <>
        {field('fixed', draft.flat.cents, (cents) => setDraft({ ...draft, flat: { ...draft.flat, cents } }))}
        {concessions(draft.flat.discounts, (discounts) => setDraft({ ...draft, flat: { ...draft.flat, discounts } }))}
        <p className="small-hint">{t('fare.flatRule')}</p>
      </>}
      {draft.mode === 'distance' && <div className="operation-inputs">
        {field('base', draft.distance.base, (base) => setDraft({ ...draft, distance: { ...draft.distance, base } }))}
        {field('included', draft.distance.includedKm, (includedKm) => setDraft({ ...draft, distance: { ...draft.distance, includedKm } }), false)}
        {field('perKm', draft.distance.perKm, (perKm) => setDraft({ ...draft, distance: { ...draft.distance, perKm } }))}
        {limits('distance')}
      </div>}
      {draft.mode === 'tiered' && <>
        <div className="operation-inputs">
          {field('base', draft.tiered.base, (base) => setDraft({ ...draft, tiered: { ...draft.tiered, base } }))}
          {field('harbour', draft.tiered.harbour, (harbour) => setDraft({ ...draft, tiered: { ...draft.tiered, harbour } }))}
          {field('airport', draft.tiered.airport, (airport) => setDraft({ ...draft, tiered: { ...draft.tiered, airport } }))}
          {limits('tiered')}
        </div>
        <fieldset className="fare-group">
          <legend>{t('fare.bands')}</legend>
          {draft.tiered.bands.map((band, i) => {
            const update = (patch: Partial<typeof band>) => setDraft({ ...draft, tiered: { ...draft.tiered,
              bands: draft.tiered.bands.map((row, index) => index === i ? { ...row, ...patch } : row) } })
            return <div key={i} className="operation-inputs">
              {band.throughKm === null ? <span className="small-hint">{t('fare.remainingDistance')}</span> :
                field('through', band.throughKm, (throughKm) => update({ throughKm }), false)}
              {field('perKm', band.perKm, (perKm) => update({ perKm }))}
            </div>
          })}
        </fieldset>
        <fieldset className="fare-group">
          <legend>{t('fare.lineSurcharges')}</legend>
          {game.lines.map((line) => <div key={line.id} className="fare-line">
            <strong>{lineLabel(line, t, false, game)}</strong>
            {field('surcharge', draft.tiered.surcharges[line.id] ?? 0, (value) => setDraft({ ...draft, tiered: {
              ...draft.tiered, surcharges: { ...draft.tiered.surcharges, [line.id]: value },
            } }))}
            <label className="fare-check"><input type="checkbox" checked={draft.tiered.airportLines.includes(line.id)} onChange={(event) =>
              setDraft({ ...draft, tiered: { ...draft.tiered, airportLines: event.target.checked ?
                [...draft.tiered.airportLines, line.id] : draft.tiered.airportLines.filter((id) => id !== line.id) } })}/>
              {t('fare.airportLine')}</label>
          </div>)}
        </fieldset>
        {concessions(draft.tiered.discounts, (discounts) => setDraft({ ...draft, tiered: { ...draft.tiered, discounts } }))}
      </>}
      {valid && <table className="fare-comparison">
        <thead><tr><th>{t('fare.km')}</th><th>{t('fare.current')}</th><th>{t('fare.proposed')}</th></tr></thead>
        <tbody>{distances.map((km) => {
          const path = { km, harbour: false, lines: {} }
          return <tr key={km}><th scope="row">{km}</th><td>{current ? money(fareCents(current, path)) : '—'}</td>
            <td>{money(fareCents(draft, path))}</td></tr>
        })}</tbody>
      </table>}
      {!valid && <p role="status" className="inline-warning">{t('fare.invalid')}</p>}
      <button type="submit" className="action-button primary" disabled={!valid || !changed}>{t('forecast.fareReview')}</button>
      {(game.fareBook?.changes.length ?? 0) > 1 && <details className="section-methods"><summary>{t('fare.history')}</summary>
        <ul className="fare-history">{game.fareBook?.changes.slice().reverse().map((record, i) => <li key={i}>
          {dateLabel({ ...game, minute: record.minute }, locale)} · {t('fare.mode.' + record.policy.mode)}
        </li>)}</ul></details>}
    </form>}
  </details>{request && <FareForecastDialog request={request} close={() => setRequest(undefined)}
    apply={() => apply({ type: 'setFarePolicy', policy: request.policy })}/>}</>
}
