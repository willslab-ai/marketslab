# MarketsLab Guide

The full reference for importing, locating, analyzing and exporting a market in MarketsLab. Back to the [README](../README.md) · [Open MarketsLab](https://willslab.ai/marketslab/)

## Import a market

On **Import**, choose or drop a CSV, TSV or TXT file, or paste a table copied from Excel or an MLS. The parser detects commas, tabs and semicolons. It recognizes RESO fields such as `CloseDate`, `ClosePrice`, `LivingArea`, `YearBuilt` and `LotSizeAcres`, split street addresses, separate or combined coordinates, and inline acre or square-foot values.

The **Column & Status Mapper** opens when a date, price, status or lot unit needs a decision. Choose which statuses count as closed, or explicitly identify a file of all closed sales. Check the preview and included count before applying. **Edit Column Mapping** reopens it. A saved `.market-project.json` carries the source data, mapping, subject, filters and saved map together. The browser remembers confirmed column choices for matching headers.

## Locate sales and compare properties

Native CSV coordinates take precedence. For missing locations, export a **U.S. Census batch** address file, upload it on the linked Census form and drop the returned `GeocodeResults.csv` into MarketsLab. Each batch contains an opaque row identifier and postal address fields. The app splits large exports at the Census row and byte limits. Review exact, non-exact, tied and unmatched results, or download the unmatched records. Census points are **address-range estimates**. [Census batch form](https://geocoding.geo.census.gov/geocoder/locations/addressbatch?form)

The map plots available locations offline. **Load basemap** enables viewport requests for an imported market. Topo and aerial imagery come from USGS and the aerial road overlay comes from Census TIGERweb. Use **Save pack** to reuse imagery offline. Switch between **Market Sales** and **Comparables** on the same map. Both modes keep the date and price filters, basemap, zoom and position. Use the fit button to frame the current pins. The **S** pin marks the subject when its location is available.

**Comparables** shows coordinate coverage and ranks filtered sales using available distance, recency and living-area evidence. Check the active factors before interpreting a score. Select **Results** to jump to the ranked cards or **Filters** to return. Hover over a card to highlight its marker, or select a numbered marker to reveal the corresponding card. A sale without a location still appears in the list.

## Adjust the view

Trends, Shape and Map have a shared **Controls** button on desktop. Hide the panel to give the chart or map more room. On small screens, tap the bottom bar or drag it upward to open, then use **Expand** or **Half** to change its height. Map **Expand** enlarges the map itself. Choose **Restore** or press Escape to return.

## Trends, distributions and workfiles

The two Trend cards show sale price and price per square foot. Compare the full market with a competitive segment, set date and price ranges, then choose a linear or order 2–5 polynomial fit. Cards report fitted rates and R². **Verify Trends** independently recomputes the fit using Householder reflections and lists its input sales.

Use **Print / Save Exhibit** to produce a market conditions exhibit through your browser’s print dialog. **Copy Narrative** prepares a deterministic summary for your workfile. Chart controls copy 2× PNGs. Shape charts support central 95% or full-range distributions, subject and median markers, and automatic logarithmic lot-size bins for skewed markets.

## Explore a synthetic scenario

| Demo | What to examine |
| --- | --- |
| [Sonoma Mixed Market](https://willslab.ai/marketslab/?case=sonoma-mixed) | Compare the sale-price linear rate for all 400 closed sales (+0.45%/month) with the preset competitive segment (+0.33%/month). |
| [Boom-to-Cooling Inflection](https://willslab.ai/marketslab/?case=inflection-turn) | Compare the linear and quadratic fits across a simulated rise, peak and decline. |
| [Rural Acreage & Outliers](https://willslab.ai/marketslab/?case=rural-acreage) | Inspect the full price distribution, two simulated non-arm’s-length transfers and 0.15–15 acre lots. |

Switch cases on Import or open a case link. Demo edits stay in that session. **Resume your project** returns to the saved local draft. Every bundled transaction and property attribute is synthetic. The address points come from Sonoma County Open GIS. [Dataset provenance and reproduction](../sample-data/DATA-PROVENANCE.md)

## Privacy and network access

Imports, fits and project storage run in your browser. Exploring a synthetic demo map can load federal imagery. Enabling the basemap in a user project reveals the viewport area to USGS and, in aerial view, Census. Find Address looks for project matches and can search a matching Sonoma, Marin or Napa public GIS. The separately labeled OpenStreetMap action sends the entered subject address to Nominatim. Census batch geocoding uses the file you upload on the Census website. The built HTML includes a Content Security Policy derived from the app’s service registries.

## Run offline or host it

Use Node.js 20 or newer. The project has zero npm dependencies.

```sh
npm test
npm run build
```

Open `dist/marketslab.html` directly from disk in a modern browser. It embeds its scripts, styles and three compressed datasets and opens with zero external requests. The build enforces an uncompressed limit of 500,000 bytes. For web hosting, publish `dist/index.html` with `dist/sample/`. Run `npm run dev` for local development.

