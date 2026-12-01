# Hong Kong core simulation development

## 2026-12-01

- Development branch: `codex/hong-kong-core-simulation`.
- Starting commit: `12e6073cf19cba6eb138f8ec07acb6318d1b00f7`, the verified GitHub Pages release.
- Current phase: historical data and event effects, following the clock checkpoint.
- The release already includes Gregorian dates, a wall-clock scheduler, measured old and new speeds, cancellable calendar advances, geographic catchments, historical population anchors, aggregated OD demand, a routing and passenger engine, and the drafting and track editing workflows. The preceding release passed 60 engine tests and two Chromium suites.
- The primary open issue is the inaugural fleet. A completed line has no automatic vehicle procurement or service plan, so it can accrue upkeep with an empty fleet and attract no rail trips.
- Data provenance for the baseline is in [Hong Kong historical data](docs/HONG-KONG-HISTORY.md) and [geographic data](docs/HONG-KONG-DATA.md). Published inputs, derived estimates and gameplay assumptions will remain identified.
- The pre-upgrade scheduler at `41f4bd6` dispatched `.25 × speed` simulation minutes every 125 ms. A new Chromium 158 run measured 1.990, 4.009 and 7.986 game minutes per second at old 1×, 2× and 4×. The deployed scheduler measured 7.961 at new 1× and 196.241 at new 24× in short samples. The exact cadence comparison is automated. Old 96× is extrapolated from the old step and cadence, with a 192 game-minute-per-second target.
- The zero counts originate in `actions.ts`: saving a line creates rail and stations but initializes no trains. `servedStationIds` and `lineDetails` then derive coverage, capacity and intervals from a fleet that exists only after a manual purchase. The passenger allocator itself is connected to the routing graph.
- Clock checkpoint changes touch `calendar.ts`, the localized clock and `tests/clock.test.ts`. The opening-year holiday dates now use the gazetted list.
- Tests for this checkpoint: the clock regression suite and TypeScript check passed. The previous calendar-advance engine and browser scenarios remain part of final regression.
- Next work: connect landmark, airport, boundary travel and disruption events to regional activity and OD profiles. Keep the present-day basemap explicit.

Use [the implementation checklist](IMPLEMENTATION_CHECKLIST.md) to resume from the first unchecked requirement. This log distinguishes prior release results from tests run on this branch.
