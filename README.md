# MetroLab 2.0 · Hong Kong

[繁體中文](README.zh-HK.md)

MetroLab is a browser-based railway planning and operations game set on Hong Kong Island and in Kowloon. Design a network around Victoria Harbour, adapt to the terrain and streets, and set fares and frequency to serve the trips people make. The railway starts empty on 1 October 1979. The modern basemap shows where you can build, while population, employment and travel demand change with the calendar. [Historical data and simulation](docs/HONG-KONG-HISTORY.md)

[Play MetroLab](https://bruce666-ppp.github.io/MetroLab/) · [Data, licensing and simulation](docs/HONG-KONG-DATA.md)

![Hong Kong Island, Kowloon and Victoria Harbour in MetroLab](docs/images/hong-kong-city.png)

## Build and operate

1. Start **Career** with HKD 38 billion or **Sandbox** with unlimited construction funding. Explore the city map and the population, employment and travel demand layers. Select a statistical area to see the modelled trips it generates.
2. Choose **Draw line** and click the map to add stations. The map previews the name at the cursor and labels each planning stop. Choose **Track control points** to shape the route or draw a track-only alignment and add stations later. Shift-click adds a station in either mode. Start from an eligible existing terminal to extend its line.
3. Choose **Finish drawing** or press **Enter** to keep the plan for review. **Esc** leaves the tool and keeps the draft. Click a problem to locate it on the map, use **Modify** to fix the section, or continue drawing from a terminus. **Confirm construction** spends the quoted amount after validation. Over-water stretches use subsea tunnel and approaches. Optional scheduled works open on their game date.
4. Choose **Build station** for a standalone station or to insert a stop on built track. For a route with fewer than two stops, its details also offer **Add stations to this track**. Near an MTR station, new stops use its official English and Traditional Chinese names. While drawing, move near an existing station to see its services. Click the highlighted station to use it for the new line. In the line editor choose separate track or an existing alignment between stops. Each service keeps its own stop order and train operations.
5. An eligible completed line buys its opening fleet against the budget. Resume the clock to run the timetable. Open **Operations management** in the line inspector to preview and set vehicles, reserves, first and last departures, service patterns and headways. Blank fields let the automatic planner manage those settings.
6. In **Analytics**, compare day, month, quarter and year reports. The map offers activity, travel directions, train movements, coverage and passenger-flow views. The calendar offers cancellable jumps of one month, three months or one year with an operating report.

![In-service trains on two connected lines in October 1979](docs/images/hong-kong-dispatch.png)

Select a line and choose **Edit line** to drag stations or diamond control points, change stops, rename a station, or switch a segment to shared track. Review the construction quote and the list of curves under 400 m before saving. Slow curves can be built and carry speed limits. Click a shared track to see its services.

Use **Modify** to select a station or a single track section on the map. Drag controls, draw the section between its existing ends or change its construction method. **Demolish** has separate actions for a stop, station facility, track section, branch and line. Draft sections can be removed and repaired independently. Cutting built track can split a service while the part with its original origin keeps the original identity. Use **Through running** to build a physical link and then decide whether to combine the two services, including which identity to retain.

To build a **loop**, draw at least three stations and click the highlighted first station to close the track. You can also extend an existing line from one terminus back to the other. In the fleet panel, choose a direction when buying a train or use automatic assignment to distribute trains across both directions. Removing a track section opens the loop into a linear route.

To add a **branch**, choose **Draw line**, click existing track and choose **Branch line**. Move the cursor to see the permitted running directions, curve radius and cost before placing stops. A yellow curve requires a speed restriction. A red preview needs a geometry adjustment. The branch shares the main line's name and colour, and its service appears in the line's operating plan. Use **Edit branch → Move turnout** to choose a new junction on the trunk.

![Turnout preview showing the allowed approach, the branch curve and its speed restriction](docs/images/hong-kong-turnout-preview.png)

Built stations have white-centered markers, terminus symbols and a single interchange glyph. Click a station to highlight its lines and inspect adjacent stops, service status and passenger counts. You can also tab to a marker and press **Enter**. Station markers keep their screen size through zoom and remain visible in both map views.

![A five-stop line and the Wan Chai interchange with both serving lines highlighted](docs/images/hong-kong-station-network.png)

**V** inspects, **S** opens the station tool, **L** draws, **M** modifies, **D** demolishes and **T** opens through running. **Space** runs or pauses the clock. **Ctrl/⌘+Z** undoes an edit and **Ctrl/⌘+Shift+Z** reapplies it. A committed operation is one step in the main workspace. Drag the map to pan and use the wheel or zoom buttons to zoom.

![A proposed cross-harbour alignment and live construction quotation](docs/images/hong-kong-construction.png)

## Fares, forecasts and border passengers

- Open **Analytics → Fare management** to set a single fare, a distance fare or a fare with progressive distance bands and surcharges. **Preview fare impact** compares passenger journeys, average fares, satisfaction, monthly accounts and fleet needs. **Confirm fare policy** applies the change. A flat fare covers a continuous paid journey through all transfers.
- Click **Passenger satisfaction** to view scores and their causes by line, origin area and passenger group. The score reflects simulated fares, waiting, travel times, crowding, transfers and reliability. The panel shows when the sample is too small to score.
- After **Finish drawing**, open **Construction forecast** for itemised engineering, opening vehicles and operating forecasts at 1, 3, 12 or 60 months. The line's **Construction reports** keep the opening forecast and show operating results from the first month. Operating net and investment cash flow have separate entries.
- Click either northern gateway to see today's expected flows and operating hours. **Locate local feeder** centres the map on Kowloon Tong for Lo Wu or Lai Chi Kok for Lok Ma Chau. An operating station within walking reach connects border travellers to the metro. **Cross-border traffic** and the border map layers show directional flows, coverage, congestion and optional challenges. [Sources and model scope](docs/HONG-KONG-BORDER.md)

![Recorded inbound and outbound border demand on the MetroLab map](docs/images/hong-kong-border-flows.png)

## City data and save files

The map combines official Lands Department terrain, surveyed building footprints and names with OpenStreetMap roads, shoreline and places. It uses 2021 Census population for 105 playable statistical areas and the Planning Department's 2021 employment estimates for nine districts. Grid allocation and travel demand are model estimates. The demand model follows residential, employment, school, retail, health and leisure patterns calibrated against the Transport Department travel survey. [The data guide](docs/HONG-KONG-DATA.md)

The game uses a single LocalStorage slot with timed autosaves and manual save, load and reset in Settings. Schema 9 records the fare history, project forecasts, ratings, border queues, challenges and period accounts. Earlier Hong Kong saves keep their line fares until the player confirms a network policy. The loader also imports Marlow saves. English and Hong Kong Traditional Chinese switch independently of the game state.

Settings offers Low, Medium, High and Ultra graphics. High is the default. The optional performance monitor shows frame intervals, Canvas commands, map object counts and simulation timing. [Performance measurements and reproduction](docs/PERFORMANCE.md)

## Development and publishing

Use Node.js 24 or later and npm with the data included in this repository.

```sh
npm ci
npm test
npm run build
npm run preview
```

Run `npm run test:browser`, `npm run test:workspace` and `npm run test:border` against the preview from another terminal. `METROLAB_CHROME` selects a Chromium executable, `METROLAB_URL` changes the test URL and `METROLAB_SCREENSHOTS` sets the screenshot directory. Use `npm run dev` for the development server. The Vite base path is `/MetroLab/`. GitHub Actions tests and builds pull requests and publishes the static build from `main`. [Deployment workflow](.github/workflows/pages.yml)

The independent TypeScript engine includes engineering geometry, walk access, passenger routing, trains, finance and save migrations. React and Canvas draw the map, with survey-aligned SVG tracks and station markers. A worker advances the Hong Kong simulation during normal play. [Rebuild the geographic data](docs/HONG-KONG-DATA.md#rebuild-the-published-assets)

The railway uses tangent-connected circular arcs. Hong Kong branches have a 250 m minimum radius and curves below 400 m run at restricted speed. The timetable uses directional blocks and terminal recovery. Engineering uses a two-dimensional alignment with estimated approach allowances. School, retail and clinical capacities come from the activity model. Bus and ferry travel times and fares are model inputs. The game has one local save slot per site origin.

The application is MIT-licensed. Map datasets and third-party fonts and icons have separate terms. [Game licence](LICENSE) · [Third-party notices](public/third-party-notices.txt) · [Map attribution](public/data/hong-kong/attribution.html)
