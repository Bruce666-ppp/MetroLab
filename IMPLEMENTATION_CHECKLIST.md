# Hong Kong core simulation checklist

An item is complete after implementation and its stated validation. The working branch starts at `12e6073`.

## 1. Clock and calendar (§1–3, §33)

- [x] Reproduce old 1×, 2× and 4× and compare new 1× and 24× to the original 4× and extrapolated 96×.
- [x] Regression-test wall time independently of frame cadence. Verify the opening date, weekdays, holidays and month-end rollover.
- [x] Verify months, quarters and years, operating ledgers, progress, cancellation and save migration.

## 2. City history (§4–7, §34)

- [x] Document official population and employment anchors, the modern map extent, and the historical estimates.
- [x] Add verified geographically scoped development and disruption events that change simulation inputs.
- [x] Show historical dates, effects, affected areas and sources, with a map location where applicable.
- [x] Verify development ramps, airport relocation, historical mode availability and no duplication of the player's railway.

## 3. Residents, trips and alternatives (§8–11, §34, §36)

- [x] Verify spatial population and employment distributions and regional totals.
- [x] Expose time- and purpose-specific OD, commuting direction, accessibility and alternative modes.
- [x] Verify demand without rail, a dense and a sparse corridor, cross-harbour mode shift, parallel routing, service reductions and demolition.

## 4. Fleet planning and operations controls (§12–18, §35)

- [x] Automatically offer or fund a viable opening fleet at eligible Hong Kong lines, with budget reporting and a safe legacy policy.
- [x] Model historical rolling stock, formations, capacity, speed, acceleration, costs and infrastructure requirements with source notes.
- [x] Size fleets from potential OD, directional journeys, full running cycles and shared track.
- [x] Schedule first and last trains and peak, off-peak and night operations. Reassess on material changes.
- [x] Validate saved manual controls and allow restoration or selective locking of automation.

## 5. Moving trains and passenger outcomes (§19–23, §35)

- [x] Observe purchased trains moving and stopping on their actual lines. Check train details, terminal reversals, both loop directions, branch assignments and shared blocks.
- [x] Verify boarding, capacity, transfers, alighting, completed journeys, fare accounting and refused boardings.
- [x] Distinguish geometric catchment coverage from coverage by a running or scheduled service.

## 6. Finance and reporting (§24–25, §29)

- [x] Verify marine engineering and priced construction, purchases, upkeep, energy and station costs.
- [x] Show the financial and service effects in daily, monthly, quarterly and yearly reports.

## 7. Map and interaction (§26–28)

- [x] Revalidate draft repair, branch colour and turnout limits, interchange symbols, demolition, physical links and explicit through running.
- [x] Expose modelled population, jobs, activity, OD, coverage, station and segment flows, crowding, unmet demand and operating trains.
- [x] Check current train, line and station details and both locales.

## 8. Integration and release (§30–32, §37–41)

- [x] Preserve old saves and round-trip new vehicle, line, historical, passenger, finance and reporting fields without duplicate charges.
- [x] Run engine and browser tests, capture gameplay, and measure real timing and memory.
- [x] Record independently verified checkpoints in Git.
- [x] Verify the tested release on GitHub Pages with matching assets and actual new-line dispatch. [Verified run](https://github.com/Bruce666-ppp/MetroLab/actions/runs/46675529300)
- [x] List remaining modelling and verification gaps in the final record.

## Fares, forecasting and Shenzhen border upgrade

- [x] Build the flat, distance and progressive distance-band tariffs with independent settings, fare history, historical defaults and actual collection across transfers.
- [x] Measure affordability, satisfaction and mode choice by group. Compare price changes with isolated forecasts.
- [ ] Quote planned works and opening vehicles. Forecast 1, 3, 12 and 60 months. Preserve the first operating report and compare actual results.
- [ ] Verify Lo Wu and Lok Ma Chau road and railway milestones, historical volumes, restrictions, reopening and source provenance.
- [ ] Allocate timed cross-boundary OD through finite-capacity gateways and actual rail or alternative modes. Conserve local population and avoid double counting.
- [ ] Add visible gateway access, directional flows, operational layers, period reports and optional challenges.
- [ ] Recheck migration, both locales, recorded browser operations, frame performance and the published build.
