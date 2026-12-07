# Synthetic scenario provenance

Every listing number, transaction date, price, status and property characteristic in these scenarios is simulated. A real address identifies a public geographic point only.

| Scenario | Public geometry and synthetic attributes |
| --- | --- |
| Sonoma Mixed Market | `sonoma-synthetic-sample.csv` contains 456 public Sonoma County address points with deterministic synthetic records, including 400 closed sales. The original generator uses seed 20261206. The companion `.market-project.json` includes the subject point and federal map imagery. |
| Boom-to-Cooling Inflection | `inflection-turn.csv` reuses 380 address/latitude/longitude triples from the Sonoma CSV snapshot. Seed 42107 generates new property and transaction attributes. Prices follow a quadratic rise and decline with simulated size effects and noise over 729 elapsed days. |
| Rural Acreage & Outliers | `rural-acreage.csv` reuses 380 triples from the same snapshot. Seed 90431 generates synthetic homes on simulated 0.15–15 acre lots. ACR-77 and ACR-276 are deliberately priced at $75,000 and $2,250,000 and marked as simulated non-arm’s-length transfers in the CSV. The parcel sizes and transfer types are fictional. |

The original point query used the Sonoma County public address layer, the geographic envelope `-122.735,38.430,-122.625,38.498` (WGS84), ZIP prefixes 95404 and 95409, and records without a unit. The generator uses the public street label, city, ZIP and point geometry. The two derived cases reuse these fields from the committed snapshot and require no network connection to regenerate. [Sonoma County address layer](https://socogis.sonomacounty.ca.gov/map/rest/services/BASEPublic/Addresses_Public/FeatureServer/0)

Run `npm run generate-sample` to regenerate the two derived CSVs. To refresh the original public point query and its prefetched imagery as well, run `npm run generate-sample -- --refresh-sonoma`. The public services can change between refreshes.

Map imagery comes from U.S. federal public-domain sources. The street layer is USGS National Map Topo, the aerial layer is USGS ImageryOnly (including USDA NAIP), and the road overlay is Census TIGERweb Transportation. [USGS](https://basemap.nationalmap.gov/arcgis/rest/services) · [U.S. Census Bureau](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer)
