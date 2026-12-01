# Hong Kong core simulation development

## 2026-12-01

- Development branch: `codex/hong-kong-core-simulation`.
- Starting commit: `12e6073cf19cba6eb138f8ec07acb6318d1b00f7`, the verified GitHub Pages release.
- Current phase: vehicle catalogue, fleet planning and paid commissioning, following the OD checkpoint.
- The release already includes Gregorian dates, a wall-clock scheduler, measured old and new speeds, cancellable calendar advances, geographic catchments, historical population anchors, aggregated OD demand, a routing and passenger engine, and the drafting and track editing workflows. The preceding release passed 60 engine tests and two Chromium suites.
- The primary open issue is the inaugural fleet. A completed line has no automatic vehicle procurement or service plan, so it can accrue upkeep with an empty fleet and attract no rail trips.
- Data provenance for the baseline is in [Hong Kong historical data](docs/HONG-KONG-HISTORY.md) and [geographic data](docs/HONG-KONG-DATA.md). Published inputs, derived estimates and gameplay assumptions will remain identified.
- The pre-upgrade scheduler at `41f4bd6` dispatched `.25 × speed` simulation minutes every 125 ms. A new Chromium 158 run measured 1.990, 4.009 and 7.986 game minutes per second at old 1×, 2× and 4×. The deployed scheduler measured 7.961 at new 1× and 196.241 at new 24× in short samples. The exact cadence comparison is automated. Old 96× is extrapolated from the old step and cadence, with a 192 game-minute-per-second target.
- The zero counts originate in `actions.ts`: saving a line creates rail and stations but initializes no trains. `servedStationIds` and `lineDetails` then derive coverage, capacity and intervals from a fleet that exists only after a manual purchase. The passenger allocator itself is connected to the routing graph.
- Clock checkpoint changes touch `calendar.ts`, the localized clock and `tests/clock.test.ts`. The opening-year holiday dates now use the gazetted list.
- Tests for this checkpoint: the clock regression suite and TypeScript check passed. The previous calendar-advance engine and browser scenarios remain part of final regression.
- History checkpoint: `hkHistoryData.ts`, `hkHistory.ts` and the operating reports timeline add official annual population controls, age anchors, verified event sources and localised effects. Added separate airport, tourism and border feeders, mapped timeline locations and event-specific jobs, education, healthcare and visitor weights. The game continues to use the modern basemap.
- History verification: `node --test tests/history.test.ts tests/clock.test.ts` passed 5 tests and `npm run typecheck` passed. The suite checks territory and scenario population, new-town ramps, dated event effects, valid map locations and an empty player network at the start. The traffic effects and fleet unlocks need their own integration tests.
- OD checkpoint: `hongKongDemand.ts` uses historical age, disruption, road and boundary conditions. The district inspector shows purpose-filtered directional OD, competing travel costs, local age estimates and physical catchment. The forecast estimates directional hourly trips and the busiest segment before a railway runs.
- History and OD verification: six targeted history, demand, mode-shift and fare tests passed and TypeScript passed. The forecast showed the west Island corridor at 98 forward and 4 reverse trips in the modelled morning hour, compared with 5 and 5 on the shorter Kowloon test corridor at the same assumed run time and frequency. These are game estimates. The official control test still reproduces the local weekday and peak totals.
- Next work: size and fund an era-appropriate fleet from the route forecast, geometry and actual service patterns. Preserve legacy player-managed fleets.

Use [the implementation checklist](IMPLEMENTATION_CHECKLIST.md) to resume from the first unchecked requirement. This log distinguishes prior release results from tests run on this branch.
