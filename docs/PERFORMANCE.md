# MetroLab map performance audit

## Findings

During dragging, React updates stayed within the map subtree, where the Canvas repainted Hong Kong at each camera position. The 500-station drag CPU profile was dominated by Canvas fills and transforms. The renderer also rebuilt road paths and building side polygons during these paints. The packaged map contains 29 vector tiles, 50,286 building footprints, 55,984 local road paths and 9,159 major road paths.

The Hong Kong simulation already ran in a Worker. Each tick sent and returned the full game, including stations, tracks and static infrastructure. The baseline Worker test measured that transfer separately from browser frame intervals. Map editing also recalculated immutable track measurements, and a station drag could rebuild the station spatial index while the pointer moved.

Input now coalesces by animation frame. The map batches static road and building paths by area and holds a bounded raster cache around the view. Within that cached area, camera movement transforms the Canvas layer without replaying the vector scene. Plan and 2.5D keep separate surfaces. Road and building detail is reduced when a new preview surface is needed during a gesture. Station symbols stay visible and label layout resumes after movement stops.

Rail sections use arc-aware bounds for visibility and hit testing. Drawing references preserve exact engineering geometry. Station names and route memberships are cached, and moving a station queries the rails incident on that station. The Worker receives a full state at startup or when the game changes outside the Worker, then sends simulation fields and train release times. Geometry, construction transactions, passenger routing and save schema use the existing rules. Paused games retain map interaction and stop dispatching simulation ticks.

## Test conditions

The baseline was commit `80ede0714b3dac4dfea6e6b663f285e606cfaded`. Both variants ran as production builds in headless Chromium 158.0.8127.38 on Windows build 26200. The viewport was 1440 × 900 at device pixel ratio 1, on an Intel Core Ultra 7 255HX with 20 logical processors and 31.4 GiB of RAM. Runs used the default high quality where graphics settings were available. A browser wait primed the map before the drag and wheel tests.

The deterministic sandbox fixture uses six lines, 12 trains and 11 in-service station entities. It adds standalone stations on playable land to reach 100, 300 or 500 total stations. The camera samples cover continuous drag and rapid wheel zoom on the detailed city map. The 500-station case also covers six plan/2.5D switches, a station drag in the editor and approximately 70 seconds at 4× simulation speed starting just before dusk.

Frame intervals come from `requestAnimationFrame`. A long interval exceeds 25 ms. The input driver uses the same timed gestures on both versions. A blocked input operation can extend the sample, which is reflected in the recorded durations. Heap figures come from Chromium DevTools and cover the page’s JavaScript heap. The first and last samples follow an explicit collection. Cached Canvas surfaces and GPU/Worker memory are outside that measurement.

## Measured map interaction

Each cell shows baseline → release build.

| Scenario | Average FPS | Mean interval (ms) | P95 interval (ms) | Longest interval (ms) | Intervals over 25 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 stations, drag | 1.44 → 60.00 | 695.85 → 16.67 | 2249.9 → 16.8 | 2249.9 → 17.3 | 4 → 0 |
| 100 stations, zoom | 2.08 → 59.62 | 481.86 → 16.77 | 2799.9 → 16.9 | 2799.9 → 28.1 | 5 → 1 |
| 300 stations, drag | 1.78 → 40.75 | 562.51 → 24.54 | 3249.8 → 16.8 | 3249.8 → 850.1 | 4 → 2 |
| 300 stations, zoom | 1.35 → 60.00 | 740.00 → 16.67 | 2950.1 → 17.2 | 2950.1 → 20.7 | 3 → 0 |
| 500 stations, drag | 2.09 → 59.63 | 479.17 → 16.77 | 2683.4 → 16.8 | 2683.4 → 33.3 | 6 → 1 |
| 500 stations, zoom | 2.14 → 60.00 | 467.71 → 16.67 | 2833.3 → 16.9 | 2833.3 → 17.5 | 6 → 0 |
| Plan/2.5D switches, 500 stations | 11.51 → 54.48 | 86.91 → 18.35 | 333.4 → 17.3 | 600.1 → 166.6 | 10 → 3 |
| Station editing, 500 stations | 59.64 → 60.00 | 16.77 → 16.67 | 16.8 → 16.8 | 33.3 → 17.5 | 1 → 0 |

The release-build drag and zoom samples reused Canvas surfaces. The 300-station drag had an 850.1 ms interval near the beginning, with zero Canvas raster rebuilds during the sample. A preceding optimized run also recorded an initial 883.3 ms interval in the 100-station drag. Its additional diagnostic repeat recorded 60.00 FPS and no interval over 25 ms. The 60 FPS target is a measured reference for this environment. First-interaction latency still varied across runs.

## Simultaneous operation and memory

| 500-station daylight-to-night run | Baseline | Release build |
| --- | ---: | ---: |
| Sample duration | 71.09 s | 71.05 s |
| Average FPS | 59.97 | 59.87 |
| Mean / P95 frame interval | 16.67 / 16.8 ms | 16.70 / 16.8 ms |
| Longest frame interval | 33.4 ms | 90.1 ms |
| Intervals over 25 ms | 2 | 6 |
| Worker ticks / full-state requests | 563 / 563 | 563 / 1 |
| Mean main-thread time in Worker `postMessage` | 7.27 ms | 0.04 ms |
| Mean / P95 Worker round trip | 49.55 / 64.1 ms | 29.37 / 44.1 ms |
| Mean Worker simulation compute | — | 13.55 ms |
| Main-thread script time during sample | 13.23 s | 7.92 s |
| Page JS heap after GC at start / end | 73.64 / 76.31 MiB | 69.24 / 71.95 MiB |
| Highest periodic page JS heap sample | 196.64 MiB | 159.45 MiB |

Page JS heap fluctuated during both runs. Periodic release-build readings were 113.48, 159.45, 77.83, 122.08 and 111.29 MiB. This sample covers the tested duration and the page heap. The renderer bounds each of its two view surfaces to approximately 5.5 million backing pixels.

## Reproduce

Use `npm ci` and `npm run build`, then start `npm run preview`. Run `npm run test:performance` from another terminal. `METROLAB_URL` specifies the preview address, `METROLAB_CHROME` selects a Chromium executable and `METROLAB_PERF_OUTPUT` saves the JSON measurements. `METROLAB_PERF_COUNTS` selects station totals and `METROLAB_PERF_RUN_SECONDS` sets the sustained simulation window. `METROLAB_PERF_CPU_PROFILE` optionally writes a Chromium CPU profile of the 500-station drag.

Set `METROLAB_PERF_TOPOLOGY=1` to run the same camera and simulation samples with a turnout, a branch service and a loop operating in both directions.

Settings offers Low, Medium, High and Ultra. These presets control Canvas pixel density, image smoothing, roads, building detail, shaded faces, outlines and night lighting. The monitor refreshes independently of the map and simulation. Its Canvas counter measures drawing commands for the latest map update. A transform that reuses the cached surface can show zero commands. The object count covers buildings and railway geometry in the culling area. Page JS heap and Worker round-trip are available when the browser provides their underlying measurements.

## Loop and branch regression

The 500-station repeat used the same viewport and graphics preset with seven lines and 15 trains. The scenario included one branch and one loop. Dragging averaged 59.62 FPS with a mean frame interval of 16.77 ms and a longest interval of 33.3 ms. Rapid zoom averaged 60.00 FPS with a mean interval of 16.67 ms and a longest interval of 19.6 ms. Both camera samples reported zero Canvas surface rebuilds. The six plan and 2.5D switches averaged 54.50 FPS, and the station edit averaged 60.00 FPS.

## Historical simulation and planning tools

The same Chromium 158.0.8127.38, Windows machine, 1440 × 900 viewport and High preset ran the preceding release (`41f4bd6`) and this release. Both fixtures used seven lines, 15 trains, one loop and one branch. Map drag, zoom and station-edit samples were taken with the clock paused. The running sample used old 4× and new 1×, which both target eight game minutes per second.

| Scenario | Previous → current average FPS | Previous → current mean frame interval | Previous → current P95 | Previous → current longest interval |
| --- | ---: | ---: | ---: | ---: |
| 100 stations, drag | 54.27 → 49.30 | 18.43 → 20.29 ms | 17.0 → 16.8 ms | 266.7 → 483.4 ms |
| 100 stations, zoom | 59.99 → 60.00 | 16.67 → 16.67 ms | 17.2 → 17.2 ms | 17.3 → 17.4 ms |
| 300 stations, drag | 50.00 → 49.43 | 20.00 → 20.23 ms | 16.9 → 16.9 ms | 549.7 → 483.3 ms |
| 300 stations, zoom | 60.01 → 59.99 | 16.66 → 16.67 ms | 17.0 → 17.2 ms | 17.4 → 17.4 ms |
| 500 stations, drag | 50.00 → 48.30 | 20.00 → 20.70 ms | 17.0 → 17.0 ms | 549.9 → 516.6 ms |
| 500 stations, zoom | 60.00 → 59.99 | 16.67 → 16.67 ms | 17.1 → 17.2 ms | 17.5 → 17.4 ms |
| 500 stations, plan/2.5D switches | 55.86 → 56.36 | 17.90 → 17.74 ms | 17.1 → 17.3 ms | 149.8 → 133.3 ms |
| 500 stations, station edit | 60.00 → 60.00 | 16.67 → 16.67 ms | 17.0 → 16.8 ms | 17.4 → 17.2 ms |
| 500 stations, running through dusk | 59.97 → 59.97 | 16.68 → 16.68 ms | 16.9 → 16.9 ms | 33.4 → 33.3 ms |

All drag and zoom samples reused the cached Canvas surfaces. Both versions had a long frame at the beginning of each drag. The 500-station drag had one interval over 25 ms previously and two in this release. The running samples lasted about 31 seconds, with one full-state Worker message per run. The current Worker averaged 14.21 ms of simulation per tick. The page heap after garbage collection began at 70.40 MiB and ended at 73.37 MiB. These are measurements from individual runs on this machine.

For a comparison against the schema 6 bundle, use `METROLAB_PERF_LEGACY=1` and `METROLAB_PERF_SPEED=4`. The current bundle defaults to 1× for the running sample.

## Core simulation upgrade

The comparison uses the same Windows build 26200 machine with a Core Ultra 7 255HX, 31.43 GiB RAM, Chromium 158.0.8127.38, a 1440 × 900 viewport and High graphics. The recorded `12e6073` run and the core upgrade each used seven lines, 15 trains, one branch, one loop and 16 served stations among the map station totals. Camera samples ran with the clock paused. The 500-station fixture also ran from daylight into night for roughly 31 seconds at 1×. Comparisons describe these runs on this machine.

| Scenario | Average FPS before → after | Mean frame time before → after | P95 after | Longest frame before → after |
| --- | ---: | ---: | ---: | ---: |
| 100 stations, drag | 49.30 → 54.52 | 20.29 → 18.34 ms | 16.8 ms | 483.4 → 283.3 ms |
| 300 stations, drag | 49.43 → 53.00 | 20.23 → 18.87 ms | 16.8 ms | 483.3 → 366.6 ms |
| 500 stations, drag | 48.30 → 53.50 | 20.70 → 18.69 ms | 16.8 ms | 516.6 → 300.0 ms |
| 100 stations, zoom | 60.00 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 17.4 → 16.8 ms |
| 300 stations, zoom | 59.99 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 17.4 → 18.6 ms |
| 500 stations, zoom | 59.99 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 17.4 → 16.9 ms |
| 500 stations, plan and 2.5D switches | 56.36 → 57.93 | 17.74 → 17.26 ms | 16.8 ms | 133.3 → 83.0 ms |
| 500 stations, station edit | 60.00 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 17.2 → 16.9 ms |
| 500 stations, running through dusk | 59.97 → 60.00 | 16.68 → 16.67 ms | 16.8 ms | 33.3 → 18.0 ms |

Drag and zoom reused the Canvas surface in all three fixtures. Each drag still had an initial frame over 25 ms. In the 500-station running sample, mean Worker computation moved from 14.21 to 11.01 ms and P95 from 23.0 to 18.7 ms. It sent one full game state in 242 clock batches. Page heap after collection was 70.63 MiB before play and 73.64 MiB after play. The highest sampled heap before collection was 167.56 MiB.

With `METROLAB_PERF_AUTO=1`, the same 500-station geography held 38 vehicles. Drag averaged 54.83 FPS and zoom averaged 60.00 FPS. The 46.01 seconds of active play averaged 58.65 FPS with a 17.05 ms mean, a 16.8 ms P95 and a 433.5 ms longest frame. Mean Worker computation was 10.22 ms and P95 was 19.0 ms. Page heap moved from 70.69 to 73.28 MiB after collection, with a highest interim sample of 193.62 MiB. The sustained runs measure short-session behaviour on these fixtures.

## Fares and cross-border demand

Measured on the same Windows and Chromium configuration and seven-line, 15-train fixture as the preceding table. The 100- and 300-station values come from the initial run of this upgrade. The 500-station values come from the release-candidate repeat with on-demand caching of alternative route costs.

| Scenario | Core → current average FPS | Core → current mean frame time | Current P95 | Current longest frame |
| --- | ---: | ---: | ---: | ---: |
| 100 stations, drag | 54.52 → 53.55 | 18.34 → 18.67 ms | 16.8 ms | 333.3 ms |
| 300 stations, drag | 53.00 → 50.21 | 18.87 → 19.92 ms | 16.8 ms | 533.4 ms |
| 500 stations, drag | 53.50 → 53.66 | 18.69 → 18.63 ms | 16.8 ms | 333.3 ms |
| 500 stations, rapid zoom | 60.00 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 17.1 ms |
| 500 stations, plan and 2.5D switches | 57.93 → 56.90 | 17.26 → 17.58 ms | 16.8 ms | 116.6 ms |
| 500 stations, station edit | 60.00 → 60.00 | 16.67 → 16.67 ms | 16.8 ms | 16.9 ms |
| 500 stations, running through dusk | 60.00 → 59.94 | 16.67 → 16.68 ms | 16.8 ms | 33.6 ms |

At 500 stations, the initial drag run was 47.17 FPS with one 583.3 ms interval. A second run measured 53.93 FPS and a 316.6 ms longest interval. These runs show the sensitivity of short drag samples to their first long frame. All zoom runs reported zero changes to the displayed Canvas surface dimensions.

The final 31.55-second operating sample sent one full state in 245 Worker batches. Worker computation averaged 18.44 ms with a 35.7 ms P95, compared with 11.01 ms and 18.7 ms in the earlier core run. The slowest initial new-model batch was 267.2 ms and the repeat with lazy alternative-cost caching peaked at 144.1 ms. Page heap after collection was 71.15 MiB before play and 74.27 MiB after play. The highest interim sample was 126.01 MiB. These are short-session measurements on the tested fixture.
