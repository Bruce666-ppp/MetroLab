# MetroLab 2.0 · Hong Kong

[繁體中文](README.zh-HK.md)

MetroLab is a browser-based railway planning and operations game set on Hong Kong Island and in Kowloon. Design your own network around Victoria Harbour, adapt to the terrain and streets, and set fares and frequency to serve the trips people make. The scenario starts with an empty railway network and uses modern geography with 2021 population and employment controls.

[Play MetroLab](https://bruce666-ppp.github.io/MetroLab/) · [Data, licensing and simulation](docs/HONG-KONG-DATA.md)

![Hong Kong Island, Kowloon and Victoria Harbour in MetroLab](docs/images/hong-kong-city.png)

## Build and operate

1. Start **Career** with HKD 38 billion or **Sandbox** with unlimited construction funding. Explore the city map and the population, employment and travel demand layers. Select a statistical area to see the modelled trips it generates.
2. Choose **Draw line** and click the map to add stations. The map previews the name at the cursor and labels each added station. Choose **Track control points** to shape the route or **Build track only** to add stations after construction. Shift-click adds a station in either mode. Start from an eligible existing terminal to extend its line.
3. Select underground, elevated or at-grade construction. Underground construction can cross Victoria Harbour as a marine tunnel with both ends on land. The preview gives alignment length, engineering constraints and remaining budget. The line editor shows the cost by method, site works, marine tunnel and station works. Confirm the plan to spend the quoted amount.
4. Choose **Build station** for a standalone station or to insert a stop on built track. For a route with fewer than two stops, its details also offer **Add stations to this track**. Near an MTR station, new stops use its official English and Traditional Chinese names. While drawing, move near an existing station to see its services. Click the highlighted station to use it for the new line. In the line editor choose separate track or an existing alignment between stops. Each service keeps its own stop order and train operations.
5. Buy trains and set the dispatch interval and fare. Run the clock, then use the operating dashboard and passenger-flow map to check service, crowding and the daily balance. Each completed journey earns its fare. Active service, trains, tracks and stations introduce operating costs.

Select a line and choose **Edit line** to drag stations or diamond control points, change stops, rename a station, or switch a segment to shared track. Review the construction quote and the list of curves under 400 m before saving. Slow curves can be built and carry speed limits. Click a shared track to see its services.

To build a **loop**, draw at least three stations and click the highlighted first station to close the track. You can also extend an existing line from one terminus back to the other. In the fleet panel, choose a direction when buying a train or use automatic assignment to distribute trains across both directions. Removing a track section opens the loop into a linear route.

To add a **branch**, choose **Draw line → Branch line**, select an existing main line and click its track to set the turnout. Move the cursor to see the calculated lead, permitted running directions, curve radius and cost before placing stops. A yellow curve requires a speed restriction and a red preview needs a geometry adjustment. Build the branch, then buy a train for its service in the main line's fleet panel. The branch shares the main line's name and color. Use **Edit branch → Move turnout** to choose a new junction on the trunk.

![Turnout preview showing the allowed approach, the branch curve and its speed restriction](docs/images/hong-kong-turnout-preview.png)

Built stations have white-centered markers, terminus symbols and larger interchange rings with a colored dot for each serving line. Click a station to highlight its lines and inspect adjacent stops, service status and passenger counts. You can also tab to a marker and press **Enter**. Station markers keep their screen size through zoom and remain visible in both map views.

![A five-stop line and the Wan Chai interchange with both serving lines highlighted](docs/images/hong-kong-station-network.png)

**V** inspects the map, **S** opens the station tool, **L** draws a line, **Space** runs or pauses the clock, and **Esc** cancels. **Ctrl/⌘+Z** undoes an edit and **Ctrl/⌘+Shift+Z** reapplies it. A saved editing session is one step in the main workspace. Drag the map to pan and use the wheel or zoom buttons to zoom.

![A proposed cross-harbour alignment and live construction quotation](docs/images/hong-kong-construction.png)

## City data and save files

The map combines official Lands Department terrain, surveyed building footprints and names with OpenStreetMap roads, shoreline and places. It uses 2021 Census population for 105 playable statistical areas and the Planning Department's 2021 employment estimates for nine districts. Grid allocation and travel demand are model estimates. The demand model follows residential, employment, school, retail, health and leisure patterns calibrated against the Transport Department travel survey. [The data guide](docs/HONG-KONG-DATA.md)

The game uses a single LocalStorage slot with timed autosaves and manual save, load and reset in Settings. Schema 6 stores branches and train assignments and migrates earlier Hong Kong and Marlow saves. English and Hong Kong Traditional Chinese switch independently of the game state.

Settings offers Low, Medium, High and Ultra graphics. High is the default. The optional performance monitor shows frame intervals, Canvas commands, map object counts and simulation timing. [Performance measurements and reproduction](docs/PERFORMANCE.md)

## Development and publishing

Use Node.js 24 or later and npm with the data included in this repository.

```sh
npm ci
npm test
npm run build
npm run preview
```

Run `npm run test:browser` against the preview from another terminal. `METROLAB_CHROME` selects a Chromium executable, `METROLAB_URL` changes the test URL and `METROLAB_SCREENSHOTS` sets the screenshot directory. Use `npm run dev` for the development server. The Vite base path remains `/MetroLab/`. GitHub Actions tests and builds pull requests and publishes the static build from `main`. [Deployment workflow](.github/workflows/pages.yml)

The independent TypeScript engine includes engineering geometry, walk access, passenger routing, trains, finance and save migrations. React and Canvas draw the map, with survey-aligned SVG tracks and station markers. A worker advances the Hong Kong simulation during normal play. [Rebuild the geographic data](docs/HONG-KONG-DATA.md#rebuild-the-published-assets)

The railway uses tangent-connected circular arcs. Hong Kong branches have a 250 m minimum radius and curves below 400 m run at restricted speed. Signal blocks, junction conflicts, vertical track profiles and transition spirals are outside the engineering model. School, retail and clinical capacities come from the activity model. Bus and ferry data are represented through approximate travel alternatives and there is one local save slot per site origin.

The application is MIT-licensed. Map datasets and third-party fonts and icons have separate terms. [Game licence](LICENSE) · [Third-party notices](public/third-party-notices.txt) · [Map attribution](public/data/hong-kong/attribution.html)
