# Changelog

## 2026-12-02

- Added network-wide flat, distance and progressive tariffs with historical defaults and a saved fare-policy history. Track distance and surcharges follow the completed paid journey across transfers.
- Integrated affordability, observed passenger satisfaction and isolated fare previews with mode choice and fleet planning.
- Added construction cost breakdowns, opening fleet budgets, four operating forecast horizons and first-month comparisons.
- Added historically timed Lo Wu and Lok Ma Chau passenger flows, walkable metro connections, gate queues, directional map layers, period accounts and optional challenges.
- Added schema 9 support and a browser scenario for construction, fares, border passengers, calendar advances and save restoration.

## 2026-12-01

- Added paid automatic opening fleets, historical train models and compatible formations, spare trains, per-period schedules and adjustable operating plans.
- Linked verified Hong Kong milestones to city activity and travel. Added official annual population controls, age profiles, purpose-filtered directional OD and historical modal competition.
- Connected timetables to departures, directional shared blocks, train movements, boarding, transfer, station gate counts and fare collection.
- Itemised capital and operational accounts and added coverage, fleet and line comparisons to period reports. Added activity, travel direction and in-service train layers and schema 8 migration.
- Added persistent planning drafts, separate drawing and construction confirmation, local error inspection and section repair.
- Added local station and track editing, selective demolition and line splitting. Added physical track links and explicit through-running approvals, with archived identities and atomic undo and redo.
- Added the 1979 opening calendar, historically varying city and travel demand, six wall-time speed settings, scheduled construction and cancellable calendar advances with operating reports.
- Classified marine, deep, mountain and portal works in construction quotes. Added station boarding, track flow and underserved demand layers.
- Added direct construction mode selection when clicking an existing railway and a single interchange symbol for any number of serving lines.
- Updated schema 7 migrations, the English and Hong Kong Traditional Chinese interface, and engine and browser regression coverage.

## 2026-11-30

- Added single-circuit loop construction with station snapping, two travel directions and the ability to reopen a loop by removing a section.
- Added main-line branches with physical turnout nodes, dynamic tangent-consistent previews, separate building quotations and editable track.
- Separated train assignments and passenger boarding by service route. Schema 6 saves branch topology and service assignments and imports schema 5 and earlier saves.
- Batched and cached Hong Kong terrain, street and building rendering. Coalesced camera input by frame and culled railway geometry against the visible map.
- Kept simulation geometry resident in the Worker and sent clock updates separately. Cached station labels and track measurements across view changes.
- Added four graphics presets, a performance monitor and a reproducible browser benchmark.

## 2026-11-29

- Restored station placement on ordinary clicks when drawing a new Hong Kong line. Added explicit track controls, a stop count and an add-stations action for unfinished routes.
- Added screen-sized station symbols for ordinary stops, termini and multicolor interchanges, with viewport culling, label collision handling and night visibility.
- Added station selection that highlights every serving line, plus a station inspector with adjacent stops, service state and simulated passenger counts.
- Unified station membership across map selection, transfer routing and station details. Existing save schemas retain their station IDs, names and track geometry.

## 2026-11-28

- Added shared physical track and independent service stop patterns, interchange previews and zero construction cost for reused track and stations.
- Added station service badges, selected-line highlighting and curve annotations with the Hong Kong 400 m speed restriction threshold.
- Added official MTR names for new stations near real station locations, station and control dragging, transactional line edits and undo/redo. Schema 5 migrates existing Hong Kong tracks to physical track IDs.
- Blocked construction when an alignment ends in water. Marked offshore ends in older saves so they can be moved onto land in the line editor.
- Checked the actual click location as well as the final station position before coastal station placement and track snapping.
- Distinguished HKU and Shek Tong Tsui in station suggestions and planned labels using the local MTR station, campus exits and market as geographic references.
- Required new, inserted and relocated stations to be outside water, parks, scenic sites and protected areas in Hong Kong.

## 2.0.0 — 2026-11-27

- Set new games in Hong Kong Island and Kowloon with a real coastline, terrain, buildings, streets and bilingual names. Added zoom-dependent city rendering and geographic layer attribution.
- Added free track planning without stations, at-grade, elevated and underground construction, marine tunnel supplements and HKD construction quotes. Extended track and station editing to approach tracks on lines without service.
- Added Census population, TPEDM job estimates, road-based access, gravity demand calibrated to the local travel survey, fare-sensitive route choice and non-rail alternatives.
- Added line fares, suspension and HKD operating accounts, passenger-flow and employment layers, regional desire lines and network, station and line statistics.
- Added Hong Kong Traditional Chinese, schema-four saves, a simulation worker, deterministic geographic and operations tests and a Hong Kong browser smoke test.

## 1.1.0 — 2026-11-25

- Added the V0.2 cityscape and rail engineering update with switchable 2.5D and plan views, mixed-use buildings, named landmarks and school trips.
- Added direct map-based construction with planned stations, track control points, terminal extensions, automatic interchanges and a live engineering quote.
- Added exact circular rail geometry, the 250 m minimum construction radius, curve speed limits and acceleration and braking profiles shared by trains and passenger routing.
- Added station insertion on one or multiple matching alignments, preserving in-service train positions and passenger groups.
- Added the track engineering layer and geographic naming. Migrated version-one and version-two saves with legacy alignments and active operations intact.

## 1.0.0 — 2026-11-24

- Added Marlow's river city map, seven land uses, bridges, future development areas and a real operating example network.
- Added Career and Sandbox modes, station construction and upgrades, map-based line drawing, interchange construction, loops and configurable fleets.
- Added time-dependent origin–destination demand, Dijkstra routing, walking access, boarding, transfers, fares and timed city growth.
- Added six map layers, operating charts, financial milestones, bilingual guidance and versioned local saves.
- Added deterministic engine tests, a Chromium gameplay test, bilingual documentation and a GitHub Pages deployment workflow.
