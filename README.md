# MarketsLab

**Local-first, zero-dependency real estate market analysis in a single HTML file.**

Built through collaboration with coding agents by **Will Cunningham** ([WillsLab](https://willslab.ai)) — originally created for REAA (Real Estate Appraisers Association) practical AI classes and packaged as an MIT-licensed open-source tool.

- **Try it live:** [willslab.ai/marketslab](https://willslab.ai/marketslab/) *(one-click synthetic sample dataset included)*
- **Offline single-file app:** Download `dist/marketslab.html` and open it directly in any modern browser — zero install, zero login, zero cloud upload of your MLS CSV.
- **License:** MIT

---

## Why MarketsLab?

Real estate appraisers and analysts routinely need defensible market trend analysis, competitive-segment filtering, distribution histograms, spatial maps, and auditable math — without paying per-seat SaaS subscriptions or uploading sensitive client/MLS files to third-party servers.

MarketsLab runs **100% locally in your browser**:
- **Import & Data Quality Audit:** Drop any MLS CSV (`Status`, `Sale Date`, and `Sale Price` required; `Living Area SF`, `Lot Area SF`, `Year Built`, `Days on Market`, `Original List Price`, and `Latitude`/`Longitude` optional). Supports common MLS/RESO headers and both `MM/DD/YYYY` and `YYYY-MM-DD` dates.
- **Market Area vs. Competitive Segment Trends:** Dual stacked **Sale Price** and **Sale Price/SF** charts with shared collapsible date/price range sliders, asymmetric ±% living area and lot size sliders, and Linear / Polynomial (order 2–5) / Both fits in `%/mo` or `$/mo`.
- **Independent Trend Verification:** Open **Verify Trends** to inspect every included sale row, R², and an independently recomputed regression solved via Householder reflections (verifying the main chart's Gram-Schmidt QR fit).
- **Market Shape Distributions:** Four interactive histograms (Sale Price, Price/SF, Living Area, and Lot Size with automatic logarithmic binning on skewed lots), Central 95% vs. Full Range, plus Median and Subject markers.
- **Interactive USGS Street & Aerial Map:** Color closed sales across 7 measures in quintile bands over public-domain **USGS National Map Streets**, **USDA NAIP Aerial**, and **U.S. Census TIGERweb** road overlays. Pan, zoom, and save offline map bundles.
- **Weighted Comp Suggester:** Rank candidate comparable sales by **Distance**, **Recency**, and **Living Area** similarity with live priority sliders and numbered map pins.
- **Offline Project Files:** Save your CSV, subject, filters, and downloaded basemaps into a single `.market-project.json` file and reopen offline anytime.

---

## Quick Start

### Option 1: Use Online (Instant Demo)
Visit **[willslab.ai/marketslab](https://willslab.ai/marketslab/)** and click **Load Sample Market** to explore 400 synthetic closed sales with pre-loaded public-domain USGS Streets & Aerial maps.

### Option 2: Run Locally / Offline (Zero Dependencies)
```bash
git clone https://github.com/willslab-ai/marketslab.git
cd marketslab
npm run build      # Builds dist/marketslab.html (standalone offline file) + dist/index.html
npm run dev        # Starts local dev server at http://localhost:4173
npm test           # Runs built-in Node unit tests (CSV, regression parity, geocoding)
```

No `npm install` is required — MarketsLab uses pure vanilla HTML/CSS/SVG/JS and Node's built-in modules (`Node >= 20`).

---

## Supported CSV Columns

| Field | Required | Accepted Header Aliases (case-insensitive) |
|---|---|---|
| Status | Yes | `Status`, `Status Display`, `Status Desc`, `StandardStatus`, `MLS Status`, `Listing Status` |
| Sale Date | Yes | `Sale Date`, `Selling Date`, `Close Date`, `Closed Date`, `Sold Date`, `Closing Date` |
| Sale Price | Yes | `Sale Price`, `Selling Price`, `Sell Price Display`, `Close Price`, `Sold Price` |
| Coordinates | Optional* | `Latitude` / `Lat`, `Longitude` / `Lon` / `Lng` |
| Living Area | Optional | `Living Area SF`, `Square Footage`, `Living Area`, `GLA`, `SqFt` |
| Lot Size | Optional | `Lot Area SF`, `Lot Size - SqFt`, `Lot Size`, `Lot Acres`, `Acres` |
| Year Built | Optional | `Year Built`, `Yr Built`, `YearBuilt` |
| Days on Market | Optional | `Days on Market`, `DOM`, `CDOM`, `DOM/CDOM` |
| Original List Price | Optional | `Original List Price`, `Orig List Price`, `Original Price`, `List Price` |
| Address | Optional | `Address`, `Street Full Address`, `Property Address` (or `Street` + `City` + `State` + `Zip`) |

*\*Include `Latitude` and `Longitude` in your MLS export to map sales anywhere in the U.S. with zero geocoding setup.*

---

## Sample Data Provenance

The bundled sample (`sample-data/sonoma-synthetic-sample.csv` and `.market-project.json`) uses **real public open-data address coordinates** queried from Sonoma County GIS (`Addresses_Public`) paired with **100% synthetically generated** sale prices, dates, square footages, lot sizes, and listing statuses, plus **U.S. federal public-domain** USGS and Census basemaps. See [sample-data/DATA-PROVENANCE.md](sample-data/DATA-PROVENANCE.md).

---

## Project Structure

```text
marketslab/
├── src/
│   ├── index.html          # Semantic HTML shell
│   ├── styles.css          # Editorial ivory/navy/terracotta UI styles
│   ├── app.js              # Interactive dashboard controller
│   └── lib/
│       ├── csv.js          # RFC-4180 CSV & multi-MLS parser
│       ├── stats.js        # Linear OLS, Gram-Schmidt QR, Householder verification, histograms, comp ranking
│       └── geocode.js      # Address normalization, projections, county GIS & Nominatim lookup
├── scripts/
│   ├── build.mjs           # Zero-dependency single-file HTML & web build
│   ├── dev.mjs             # Local dev server
│   └── generate-sample.mjs # Reproducible synthetic sample + public-domain basemap generator
├── sample-data/            # Synthetic sample CSV, pre-baked offline project & provenance doc
└── test/                   # Native node:test suite verifying parser, regression parity & geocoding
```
