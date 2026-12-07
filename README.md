<p align="center">
  <a href="https://willslab.ai/marketslab/">
    <img src="./docs/assets/hero.jpg" alt="MarketsLab: see what the market is really doing. A sales map and a fitted price trend." width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://willslab.ai/marketslab/"><strong>Open the App ↗</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/willslab-ai/marketslab/releases/latest/download/marketslab.html"><strong>Download the HTML file ↓</strong></a>
  &nbsp;·&nbsp;
  <a href="https://willslab.ai/marketslab/?case=inflection-turn">Try a demo ↗</a>
  &nbsp;·&nbsp;
  <a href="./docs/GUIDE.md">Guide</a>
</p>

<p align="center">
  <a href="https://github.com/willslab-ai/marketslab/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/willslab-ai/marketslab?style=flat-square&color=2563eb&labelColor=0e1420&label=release"></a>
  <img alt="One HTML file" src="https://img.shields.io/badge/one-HTML_file-2563eb?style=flat-square&labelColor=0e1420">
  <img alt="Works offline" src="https://img.shields.io/badge/works-offline-2563eb?style=flat-square&labelColor=0e1420">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-2563eb?style=flat-square&labelColor=0e1420">
  <a href="https://github.com/willslab-ai/marketslab/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/willslab-ai/marketslab/ci.yml?branch=main&style=flat-square&labelColor=0e1420&label=tests"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2563eb?style=flat-square&labelColor=0e1420"></a>
</p>

**Paste in your MLS export and see what the market is really doing.** Fit price trends, double check the math, spot the outliers, rank your comps and print a market conditions exhibit. MarketsLab is one HTML file, and your sales data stays in your browser.

Built by **Will Cunningham** ([WillsLab.ai](https://willslab.ai)) through collaboration with coding agents.

## What you get

<table>
<tr>
<td width="50%" valign="top">
<img src="./docs/assets/screen-trends.jpg" alt="Sale price trend with a fitted line and monthly rate" width="100%">
<p><strong>Price trends you can defend.</strong> Fit a linear or polynomial trend to sale price and price per square foot. Read the monthly rate and R². Then press <em>Verify Trends</em> to recompute the fit with an independent solver.</p>
</td>
<td width="50%" valign="top">
<img src="./docs/assets/screen-map-light.jpg" alt="Closed sales on a USGS topo basemap, colored by price, in Light mode" width="100%">
<p><strong>See the whole market on a map.</strong> Color every closed sale by price, price per SF, lot size, year built or days on market. Load USGS topo or aerial imagery when you want it, and save it for offline use.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="./docs/assets/screen-comps.jpg" alt="Comp Suggester ranking six sales around a subject" width="100%">
<p><strong>Rank your comps.</strong> The Comp Suggester weighs distance, recency and living area however you choose, then pins the best matches around your subject.</p>
</td>
<td width="50%" valign="top">
<img src="./docs/assets/screen-shape-light.jpg" alt="Distributions for price, price per SF, living area and lot size, in Light mode" width="100%">
<p><strong>Know the shape of the market.</strong> Histograms for price, price per SF, living area and lot size, with your subject and the median marked.</p>
</td>
</tr>
</table>

**Pick your look.** Dark, Light and Cyber themes, all in the same file.

<table>
<tr>
<td width="33%"><img src="./docs/assets/screen-trends.jpg" alt="Trend chart in Dark mode" width="100%"><p align="center"><sub>DARK</sub></p></td>
<td width="33%"><img src="./docs/assets/screen-trends-light.jpg" alt="Trend chart in Light mode" width="100%"><p align="center"><sub>LIGHT</sub></p></td>
<td width="33%"><img src="./docs/assets/screen-trends-cyber.jpg" alt="Trend chart in Cyber mode" width="100%"><p align="center"><sub>CYBER</sub></p></td>
</tr>
</table>

**Then take it to the workfile.** Print or save a market conditions exhibit, copy a plain-language narrative, or copy any chart as a 2× PNG.

## Try a demo in one click

Every demo uses synthetic sales. No real MLS data ships with MarketsLab.

<table>
<tr>
<td width="33%" valign="top">
<a href="https://willslab.ai/marketslab/?case=sonoma-mixed"><img src="./docs/assets/demo-sonoma.jpg" alt="Sonoma Mixed Market trend" width="100%"></a>
<p><a href="https://willslab.ai/marketslab/?case=sonoma-mixed"><strong>Sonoma Mixed Market ↗</strong></a><br>400 closed sales. Compare the whole market (+0.45%/month) with a competitive segment (+0.33%/month).</p>
</td>
<td width="33%" valign="top">
<a href="https://willslab.ai/marketslab/?case=inflection-turn"><img src="./docs/assets/demo-inflection.jpg" alt="Boom-to-Cooling linear versus quadratic fit" width="100%"></a>
<p><a href="https://willslab.ai/marketslab/?case=inflection-turn"><strong>Boom to Cooling ↗</strong></a><br>A market that rises, peaks and turns. Watch a straight line miss what a curve catches.</p>
</td>
<td width="33%" valign="top">
<a href="https://willslab.ai/marketslab/?case=rural-acreage"><img src="./docs/assets/demo-rural-light.jpg" alt="Rural Acreage sales with two outliers, in Light mode" width="100%"></a>
<p><a href="https://willslab.ai/marketslab/?case=rural-acreage"><strong>Rural Acreage & Outliers ↗</strong></a><br>Spot two non-arm’s-length transfers hiding in a flat market of 0.15 to 15 acre lots.</p>
</td>
</tr>
</table>

## Bring your own market

1. **Open** [the app](https://willslab.ai/marketslab/) or the [downloaded HTML file](https://github.com/willslab-ai/marketslab/releases/latest/download/marketslab.html). The file works straight from your desktop.
2. **Import** a CSV, TSV or TXT export, or paste a table copied from Excel or your MLS. MarketsLab recognizes common MLS and RESO columns and asks only when a column or status needs a decision.
3. **Analyze** on the Trends, Shape, Map and Comp Suggester tabs, then print your exhibit.

Missing coordinates? MarketsLab prepares a U.S. Census batch geocoding file for you. The [Guide](./docs/GUIDE.md) walks through every step.

## Your data stays yours

Imports, trend fits and saved projects all run in your browser, and your sales data is never uploaded. Map imagery and optional address lookups contact public services (USGS, Census, county GIS) only when you use them. [Full privacy and network details](./docs/GUIDE.md#privacy-and-network-access)

## For developers

Node.js 20 or newer, zero npm dependencies.

```sh
npm test        # unit tests, including independent regression verification
npm run build   # dist/marketslab.html (offline) + dist/index.html and dist/sample/ (web)
npm run dev     # local development server
```

The build embeds every script, style and sample dataset into one file that opens with zero external requests, and enforces a 500,000 byte limit. See [AGENTS.md](AGENTS.md) for project boundaries and [sample-data/DATA-PROVENANCE.md](sample-data/DATA-PROVENANCE.md) for how the synthetic data is made.

## More from WillsLab

- **[Botlings](https://github.com/willslab-ai/botlings)**: bring your AI agent to life with a 3D avatar that follows your cursor.
- **[AppraiserLab](https://appraiserlab.ai)**: next generation appraisal software from the same lab.
- **[willslab.ai](https://willslab.ai)**: builds, games and talks by Will Cunningham.

MIT licensed. If MarketsLab helps your work, a ⭐ helps other appraisers find it.
