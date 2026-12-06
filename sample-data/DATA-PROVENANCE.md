# Sample Dataset Provenance

The sample files in this directory (`sonoma-synthetic-sample.csv` and `sonoma-synthetic-sample.market-project.json`) are **100% synthetic market records** created for demonstration and testing of MarketsLab.

## What Is Real vs. Synthetic

| Component | Source | Rights / License |
|---|---|---|
| **Street Addresses & Coordinates** | Sonoma County Open GIS Public Address Points (`BASEPublic/Addresses_Public`, queried directly from `socogis.sonomacounty.ca.gov`) | Public government open geospatial data |
| **Sale Prices, Dates, Living Area, Lot Size, Year Built, DOM, Original List Price, Statuses** | **100% synthetically generated** by `scripts/generate-sample.mjs` using a deterministic PRNG | MIT (no real MLS or transaction records) |
| **Streets & Aerial Basemaps** | USGS National Map (`USGSTopo`) & USDA NAIP Imagery via USGS (`USGSImageryOnly`) | U.S. federal public domain |
| **Road Overlay** | U.S. Census Bureau TIGERweb (`Transportation`) | U.S. federal public domain |

**Disclaimer:** None of the sale prices, closing dates, listing statuses, or property characteristics in the sample files correspond to actual MLS listings or real estate transactions. They exist solely to demonstrate MarketsLab's trend regressions, distributions, maps, and comparable ranking on authentic street geometry.
