# ncs-benchmarking

Benchmark fields on the Norwegian and UK continental shelves: production, recovery, wells, cost, economics and company equity.
This is a rebuild of [sodir_app](https://github.com/miroine/sodir_app) with a Java backend and a plain HTML, CSS and JavaScript page. It contains no Python and no Streamlit.

New to the app? Choose **Tutorial video** in the top bar. The video is [in this repository](src/main/resources/web/media/tutorial.mp4).

## Run it

You need Java 21 or newer.

```
java -jar dist/ncs-benchmarking.jar
```

From a fresh git clone, run `./build.sh` once first to create the jar.

Open http://localhost:8080. On Windows you can double-click `run.bat`; on macOS or Linux use `./run.sh`.

| Option | Use |
|---|---|
| `--demo` | Invented sample data, no network needed |
| `--port 9000` | Another port (the `PORT` environment variable also works) |
| `--host 0.0.0.0` | Let other machines connect. There is no login, so do this only on a network you trust |
| `--save folder` | Download what the opening views need into a folder, then stop. The Dockerfile does this while it builds |
| `--saved folder` | Start from that folder at once and load newer data in the background |
| `--data folder` | Read SODIR tables from CSV files you exported, for example `field.csv` or `field_production_yearly.csv` |

Behind a company proxy, start with `java -Dhttps.proxyHost=proxy.example.com -Dhttps.proxyPort=8080 -jar dist/ncs-benchmarking.jar`.

The server needs to reach `factpages.sodir.no`, `factmaps.sodir.no` and `services-eu1.arcgis.com`. The browser needs `unpkg.com` and the map tile services for the interactive map only; without them the map falls back to a plain outline.

## Use the plots

Every plot except the small volume bars has the same tools: zoom, move and select, then minus, plus and reset.

- Zoom: drag a box, turn the mouse wheel over the plot, or use minus and plus. On a phone, pinch. Wide flat boxes zoom only sideways, tall narrow ones only upwards.
- Move: choose the arrows and drag. Shift and drag does the same while the zoom tool is on.
- Select: drag a box or click marks. The rest fades, and a line below names what you caught. In Benchmark, three or more fields can become the peer group.
- Reset: the last button, or double-click.

At the head of Benchmark you choose what it is about: a Norwegian or UK field, an open discovery, or a case of your own. A discovery's profile, wells and investment are modelled on its best host. You can instead make the profile from similar fields: choose which fields count and how much, the drainage strategy, and the number of producers and injectors.

## Host it on Render

`render.yaml` and the `Dockerfile` describe a free web service in Frankfurt. Free services sleep after a period without visitors, so the first visit then takes longer. If SODIR or NSTA does not answer while a new version is built, the build stops and the running version stays up. The image holds a copy of the public data from the day it was built, so a server that wakes up can answer at once; the page says when it shows that copy. The page has no login: anyone with the address can use it.

## Build and test

```
./build.sh        # needs only the JDK
./build.sh test   # also runs the self-test
```

`pom.xml` is there for Maven and IDEs. The self-test compares the Java calculations with reference results from the original Python code on the same sample data.

## What is where

| Path | Content |
|---|---|
| `App.java`, `Api.java` | Web server and the requests the page makes |
| `Sodir.java`, `Nsta.java`, `Geo.java`, `Web.java`, `Cache.java`, `Answers.java` | Loading, cleaning and caching SODIR, NSTA and map data |
| `Extract.java`, `Pressure.java`, `Reservoir.java` | Facts from SODIR descriptions, pressure and temperature, reservoir observations |
| `Shelf.java`, `Analogues.java`, `Tieback.java`, `Value.java` | Positions, discoveries and platforms; field similarity; host screening; rough cost and breakeven |
| `Benchmark.java`, `Investments.java`, `Economics.java`, `Portfolio.java` | The calculations |
| `web/js/benchmark.js`, `fields.js`, `tieback.js`, `value.js`, `portfolio.js`, `analogues.js`, `check.js`, `schedule.js`, `brief.js`, `map.js`, `shelfmap.js`, `layers.js` | One file per workspace, plus the map and its SODIR layer panel |
| `web/js/charts.js`, `web/app.css` | Chart library and visual design |
| `data/` | Curated pressure, temperature and reservoir tables. Edit these to add values |

## Differences from the Streamlit app

- New in the charts: drag to zoom, select a legend entry to hide it, full screen, PNG and SVG export, 12-month averages, and oil or gas rate against cumulative production.
- New: the analogue finder (Fields, Analogues). It ranks Norwegian fields on eight traits with weights you set, and can send the closest ones to Benchmark as the peer group.
- New: tieback screening. It lists discoveries SODIR shows without a development decision and ranks processing platforms by distance, room and reserves left. Room compares the host field's latest full year with its best year. It is a hint, not a capacity.
- New: rough investment, after-tax value and breakeven for every open discovery and host. All 25 assumptions can be changed on the page, each with its reason. The four cost rates were chosen by hand to land near published Norwegian projects, which the page lists beside the result. For ranking only.
- New in Benchmark: open Norwegian discoveries and your own cases beside the fields. Own cases are typed in, pasted from Excel or read from .csv and .xlsx files. They are read in the browser and never sent to the server. Neither counts in a median or percentile. Discovery profiles and investment are modelled and drawn as such.
- New: a low-to-high range on breakeven and value, and the chance that a discovery pays, from 500 cases in which volume, investment and prices vary between limits you can set.
- New: joint projects. Neighbouring discoveries share a line network and one host. The app finds the sets that gain most, and you can choose partners and host yourself.
- New in Benchmark: a reality check of your own case against its closest analogues, worked out in the browser, and the history of SODIR's yearly estimates for each field.
- P90 is now the low case and P10 the high case, as is usual in petroleum work. The Streamlit app had them the other way round.
- New in Benchmark: a schedule view, from discovery to approved plan to first production, by size, area and whether the field is a subsea tieback.
- Investment is adjusted for inflation with Statistics Norway's consumer prices by default (`data/consumer_prices.csv`, table 14709). You can choose the price year, add extra cost growth, use a fixed rate or your own index, or switch it off. Subsea tiebacks can be compared on their own.
- New: sliders that scale resources, investment and operating cost of discoveries and your own cases up or down.
- New: recoverable volume by discovery year, and the running total found over time.
- Breakeven is an oil price in USD per bbl, with the gas price moved by the same share.
- New: a one-page A4 field brief (Fields, Brief) to print or save as PDF.
- New on the map: every layer SODIR publishes in FactMaps, with sets, search, order, opacity and symbols, and a click on the map to see what is there.
- New: the aurora overview of the shelf, the Field position view, links you can share for a field and section, and a demo mode.
- Charts with two vertical axes are now separate charts. Investment and tax are drawn below the line in the cash-flow chart.
- Old `.xls` files are not read. Save them as `.xlsx` or `.csv`.
- Uploads stay in the browser tab and are sent only with calculations that use them. Reloading the page clears them.
- The map keeps your drawings until you change field or reload. Use Export drawings to save them.

The methods are otherwise unchanged. Each view has a "How this is calculated" section, and the original README documents the full method.

## Technology

Java 21 using only the JDK: virtual threads, `HttpClient`, records, pattern matching and the built-in HTTP server.
On the page: D3 7.9 (bundled), Leaflet 1.9 and Leaflet.draw (from unpkg), Montserrat and Roboto (bundled, SIL Open Font License).

Screening tool only. Economics are scenarios, not actual profit, tax or official forecasts.

## License

Made by Merouane Hamdani for educational, non-commercial purposes. The code is free for non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Personal project, not affiliated with or endorsed by any company. The bundled D3 library and fonts keep their own licenses, in `src/main/resources/web/vendor`. The data belongs to SODIR, NSTA and Statistics Norway and follows their terms.
