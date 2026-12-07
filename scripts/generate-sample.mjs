import { parseCsv } from '../src/lib/csv.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const sampleDir = join(rootDir, 'sample-data');
mkdirSync(sampleDir, { recursive: true });

// Seeded PRNG (Mulberry32) for deterministic, reproducible synthetic data
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function csvEscape(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const mapWidth = 1440;
const mapHeight = 900;

function mercator([lon, lat]) {
  const rad = Math.PI / 180;
  return [6378137 * lon * rad, 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2))];
}

function extentFor(points) {
  const bounds = points
    .map(mercator)
    .reduce(
      ([l, b, r, t], [x, y]) => [Math.min(l, x), Math.min(b, y), Math.max(r, x), Math.max(t, y)],
      [Infinity, Infinity, -Infinity, -Infinity]
    );
  const [left, bottom, right, top] = bounds;
  const width = Math.max(3600, (right - left) * 1.22, ((top - bottom) * mapWidth) / mapHeight * 1.22);
  const height = (width * mapHeight) / mapWidth;
  return {
    xmin: (left + right - width) / 2,
    xmax: (left + right + width) / 2,
    ymin: (bottom + top - height) / 2,
    ymax: (bottom + top + height) / 2
  };
}

const streetWords = {
  avenue: 'ave', boulevard: 'blvd', circle: 'cir', court: 'ct', drive: 'dr', highway: 'hwy',
  lane: 'ln', place: 'pl', road: 'rd', street: 'st', terrace: 'ter', trail: 'trl',
  parkway: 'pkwy', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  apartment: '#', apt: '#', unit: '#', suite: '#', ste: '#'
};

function streetKey(street) {
  return (street || '')
    .toLowerCase()
    .replace(/[^a-z0-9#/]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => (Object.hasOwn(streetWords, w) ? streetWords[w] : w))
    .join('');
}

function addressKey(address, zip) {
  const street = String(address || '').split(',', 1)[0];
  return zip + '|' + streetKey(street);
}

// 1. Fetch public residential address points from Sonoma County Open GIS (NE Santa Rosa area)
async function fetchPublicAddresses() {
  const url =
    'https://socogis.sonomacounty.ca.gov/map/rest/services/BASEPublic/Addresses_Public/FeatureServer/0/query';
  // Bounding box covering NE Santa Rosa (valley floor + Rincon Valley + Fountaingrove hills)
  const bbox = '-122.735,38.430,-122.625,38.498';
  const collected = [];
  const pageSize = 2000;

  for (let offset = 0; offset < 8000; ) {
    const params = new URLSearchParams({
      f: 'json',
      where: "(ZipCode LIKE '95404%' OR ZipCode LIKE '95409%') AND (Unit IS NULL OR Unit = '')",
      geometry: bbox,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outFields: 'ObjectID,Label,City,ZipCode,Unit',
      orderByFields: 'ObjectID',
      outSR: '4326',
      returnGeometry: 'true',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize)
    });

    const res = await fetch(url + '?' + params, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error('Sonoma County GIS returned HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data.features)) {
      throw new Error('Unexpected GIS response: ' + JSON.stringify(data.error || data).slice(0, 200));
    }

    for (const f of data.features) {
      const a = f.attributes || {};
      const g = f.geometry || {};
      const label = String(a.Label || '').trim();
      const city = String(a.City || 'Santa Rosa').trim();
      const zip = String(a.ZipCode || '').slice(0, 5);
      if (!label || !/^\d{1,5}\s+[A-Za-z]/.test(label)) continue;
      if (!/^\d{5}$/.test(zip)) continue;
      if (!Number.isFinite(g.x) || !Number.isFinite(g.y)) continue;
      // Filter out obvious commercial highways/freeways/numbered boxes
      if (/\b(hwy|highway|fwy|freeway|suite|ste|apt|bldg|unit|#)\b/i.test(label)) continue;
      collected.push({
        street: label,
        city,
        state: 'CA',
        zip,
        address: `${label}, ${city}, CA ${zip}`,
        lon: g.x,
        lat: g.y
      });
    }

    offset += data.features.length;
    if (!data.features.length || (!data.exceededTransferLimit && data.features.length < pageSize)) break;
  }

  // Deduplicate by normalized street+zip
  const byKey = new Map();
  for (const item of collected) {
    const k = addressKey(item.address, item.zip);
    if (!byKey.has(k)) byKey.set(k, item);
  }
  return [...byKey.values()];
}

// 2. Fetch public-domain federal basemap tiles (USGS Topo Streets, USGS NAIP Aerial, Census TIGERweb Roads)
async function fetchTile(baseUrl, layer, extent, x, y, width, height, pixels) {
  const dx = (extent.xmax - extent.xmin) / mapWidth;
  const dy = (extent.ymax - extent.ymin) / mapHeight;
  const bounds = [
    extent.xmin + x * dx,
    extent.ymax - (y + height) * dy,
    extent.xmin + (x + width) * dx,
    extent.ymax - y * dy
  ];
  const overlay = layer === 'roads';
  const query = new URLSearchParams({
    bbox: bounds.join(','),
    bboxSR: '3857',
    imageSR: '3857',
    f: 'image',
    size: pixels + ',' + Math.round((pixels * height) / width),
    format: overlay ? 'png32' : 'jpg',
    ...(overlay ? { transparent: 'true', layers: 'show:2,6,8' } : {})
  });
  const res = await fetch(baseUrl + '?' + query, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`${layer} returned HTTP ${res.status}`);
  const type = res.headers.get('content-type') || (overlay ? 'image/png' : 'image/jpeg');
  const buf = Buffer.from(await res.arrayBuffer());
  const mime = type.includes('png') ? 'image/png' : 'image/jpeg';
  return [x, y, width, height, `data:${mime};base64,${buf.toString('base64')}`];
}

async function fetchAerialTiles(extent) {
  const world = 40075016.68557849;
  // Cap at <= 32 tiles so the bundled sample project stays snappy (< 3 MB) while staying sharp
  let zoom = 15;
  let span, left, right, top, bottom;
  do {
    span = world / 2 ** zoom;
    left = Math.floor((extent.xmin + world / 2) / span);
    right = Math.ceil((extent.xmax + world / 2) / span) - 1;
    top = Math.floor((world / 2 - extent.ymax) / span);
    bottom = Math.ceil((world / 2 - extent.ymin) / span) - 1;
    if ((right - left + 1) * (bottom - top + 1) <= 36) break;
    zoom--;
  } while (zoom >= 0);

  const dx = mapWidth / (extent.xmax - extent.xmin);
  const dy = mapHeight / (extent.ymax - extent.ymin);
  const jobs = [];
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) jobs.push([row, col]);
  }
  const limit = 2 ** zoom;
  const source = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/';
  const tiles = [];

  for (let i = 0; i < jobs.length; i += 8) {
    const batch = await Promise.all(
      jobs.slice(i, i + 8).map(async ([row, col]) => {
        const wrappedCol = ((col % limit) + limit) % limit;
        const res = await fetch(source + [zoom, row, wrappedCol].join('/'), {
          signal: AbortSignal.timeout(20000)
        });
        if (!res.ok) throw new Error(`Aerial tile ${zoom}/${row}/${wrappedCol} HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        return [
          (col * span - world / 2 - extent.xmin) * dx,
          (extent.ymax - world / 2 + row * span) * dy,
          span * dx,
          span * dy,
          `data:image/jpeg;base64,${buf.toString('base64')}`
        ];
      })
    );
    tiles.push(...batch);
  }
  return tiles;
}

async function fetchBasemaps(extent) {
  const streetsUrl = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export';
  const roadsUrl = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/export';
  const halfW = mapWidth / 2;
  const halfH = mapHeight / 2;
  const quadrants = [
    [0, 0],
    [halfW, 0],
    [0, halfH],
    [halfW, halfH]
  ];

  console.log('Fetching USGS Streets overview + 4 close-up quadrants...');
  const streets = [
    await fetchTile(streetsUrl, 'streets', extent, 0, 0, mapWidth, mapHeight, 1280),
    ...(await Promise.all(
      quadrants.map(([x, y]) => fetchTile(streetsUrl, 'streets', extent, x, y, halfW, halfH, 1024))
    ))
  ];

  console.log('Fetching Census TIGERweb Roads overview + 4 close-up quadrants...');
  const roads = [
    await fetchTile(roadsUrl, 'roads', extent, 0, 0, mapWidth, mapHeight, 1280),
    ...(await Promise.all(
      quadrants.map(([x, y]) => fetchTile(roadsUrl, 'roads', extent, x, y, halfW, halfH, 1024))
    ))
  ];

  console.log('Fetching USGS NAIP Aerial tiles...');
  const aerial = await fetchAerialTiles(extent);

  return { streets, roads, aerial };
}

function formatDateIso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function refreshSonoma() {
  console.log('Querying Sonoma County public GIS address points...');
  const allAddresses = await fetchPublicAddresses();
  console.log(`Fetched ${allAddresses.length} unique public address points.`);
  if (allAddresses.length < 500) {
    throw new Error('Not enough public address points returned: ' + allAddresses.length);
  }

  const rng = createRng(20261206);
  // Deterministic Fisher-Yates shuffle
  for (let i = allAddresses.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [allAddresses[i], allAddresses[j]] = [allAddresses[j], allAddresses[i]];
  }

  // Pick a central subject near Rincon Valley / Brush Creek
  const targetLon = -122.676;
  const targetLat = 38.463;
  allAddresses.sort((a, b) => {
    const da = (a.lon - targetLon) ** 2 + (a.lat - targetLat) ** 2;
    const db = (b.lon - targetLon) ** 2 + (b.lat - targetLat) ** 2;
    return da - db;
  });
  const subjectAddr = allAddresses[0];
  const remaining = allAddresses.slice(1);

  // Re-shuffle remaining for spatial distribution across the whole bbox
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }

  const sampleCount = 456;
  const picked = remaining.slice(0, sampleCount);

  // Status mix: 400 Closed, 22 Active, 16 Pending, 10 Withdrawn, 8 Sold Off MLS
  const statuses = [
    ...Array(400).fill('Closed'),
    ...Array(22).fill('Active'),
    ...Array(16).fill('Pending'),
    ...Array(10).fill('Withdrawn'),
    ...Array(8).fill('Sold Off MLS')
  ];

  // Time span: 24 months (2024-12-01 to 2026-11-30)
  const startMs = Date.UTC(2024, 11, 1);
  const endMs = Date.UTC(2026, 10, 30);
  const spanDays = Math.round((endMs - startMs) / 86400000);

  const rows = [];
  const geocodes = Object.create(null);
  geocodes[addressKey(subjectAddr.address, subjectAddr.zip)] = [subjectAddr.lon, subjectAddr.lat];

  picked.forEach((loc, idx) => {
    const status = statuses[idx];
    // Spatial premium: northern foothills (Fountaingrove / Hidden Valley) & east Rincon Valley command higher prices & larger homes
    const northFactor = clamp((loc.lat - 38.432) / (38.496 - 38.432), 0, 1);
    const eastFactor = clamp((loc.lon - -122.732) / (-122.628 - -122.732), 0, 1);
    const hillIndex = clamp(0.65 * northFactor + 0.35 * eastFactor, 0, 1);

    // Living area: 1,100 to 4,300 SF, skewed larger in hills
    const baseLiving = 1480 + hillIndex * 1350 + gaussian(rng) * 440;
    const living = Math.round(clamp(baseLiving, 960, 4450) / 5) * 5;

    // Lot size: mostly suburban 5,200–16,000 SF, with ~7% hillside/estate lots 0.5–2.2 acres to show log scaling
    let lot;
    if (hillIndex > 0.62 && rng() < 0.16) {
      lot = Math.round(clamp(22000 + rng() * 76000, 18000, 108900) / 50) * 50;
    } else {
      lot = Math.round(clamp(6200 + hillIndex * 5400 + gaussian(rng) * 2100, 3600, 21500) / 25) * 25;
    }

    // Year built: valley older (1950–1985), foothills newer (1985–2023)
    const yearBuilt = Math.round(
      clamp(1962 + hillIndex * 42 + gaussian(rng) * 14, 1938, 2025)
    );

    // Sale date with gentle spring/summer volume seasonality
    let dayOffset;
    if (status === 'Closed' || status === 'Sold Off MLS') {
      // Slight seasonal weighting toward spring/summer
      dayOffset = Math.floor(rng() * (spanDays + 1));
    } else {
      dayOffset = null;
    }
    const saleMs = dayOffset !== null ? startMs + dayOffset * 86400000 : null;
    const monthsElapsed = dayOffset !== null ? dayOffset / 30.436875 : 23.5;

    // Synthetic pricing model:
    // - Base $/SF declines slightly with size (diminishing marginal $/SF)
    // - Positive neighborhood/hill premium
    // - Clear ~+0.38%/mo upward trend + subtle seasonal sine wave (~1.8% amplitude)
    const sizeAdjustment = (2100 - living) * 0.042;
    const agePremium = (yearBuilt - 1980) * 0.85;
    const lotPremium = Math.log2(Math.max(lot, 4000) / 7000) * 18;
    const basePsf = 435 + hillIndex * 145 + sizeAdjustment + agePremium + lotPremium;
    const trendMultiplier =
      1 + 0.0038 * monthsElapsed + 0.016 * Math.sin(((monthsElapsed - 2) / 12) * 2 * Math.PI);
    const noise = 1 + gaussian(rng) * 0.075;
    const syntheticPrice = Math.round(clamp(living * basePsf * trendMultiplier * noise, 415000, 2950000) / 1000) * 1000;

    // Original list price & DOM
    const dom = Math.round(clamp(Math.exp(2.7 + gaussian(rng) * 0.85), 3, 185));
    const listRatio = clamp(1.015 - (dom / 185) * 0.075 + gaussian(rng) * 0.025, 0.88, 1.12);
    const origListPrice = Math.round((syntheticPrice / listRatio) / 1000) * 1000;

    const listingNumber = 'SYN-' + String(10001 + idx);
    geocodes[addressKey(loc.address, loc.zip)] = [loc.lon, loc.lat];

    rows.push({
      listingNumber,
      address: loc.address,
      status,
      saleDate: saleMs !== null ? formatDateIso(saleMs) : '',
      salePrice: saleMs !== null ? syntheticPrice : '',
      living,
      lot,
      yearBuilt,
      dom,
      origListPrice,
      lat: loc.lat.toFixed(6),
      lon: loc.lon.toFixed(6)
    });
  });

  // Sort closed rows nicely by date descending, non-closed at end
  rows.sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || ''));

  const headers = [
    'Listing Number',
    'Address',
    'Status',
    'Sale Date',
    'Sale Price',
    'Living Area SF',
    'Lot Area SF',
    'Year Built',
    'Days on Market',
    'Original List Price',
    'Latitude',
    'Longitude'
  ];

  const csvLines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        r.listingNumber,
        r.address,
        r.status,
        r.saleDate,
        r.salePrice,
        r.living,
        r.lot,
        r.yearBuilt,
        r.dom,
        r.origListPrice,
        r.lat,
        r.lon
      ]
        .map(csvEscape)
        .join(',')
    )
  ];
  const csvText = csvLines.join('\n') + '\n';
  const csvPath = join(sampleDir, 'sonoma-synthetic-sample.csv');


  // Build map extent from all closed sales + subject
  const closedPoints = [
    [subjectAddr.lon, subjectAddr.lat],
    ...picked.slice(0, 400).map((p) => [p.lon, p.lat])
  ];
  const extent = extentFor(closedPoints);
  const layers = await fetchBasemaps(extent);

  // Build ready-to-open v2 .market-project.json
  const importId = 'sample-sonoma-synthetic-2026';
  const closedRows = rows.filter((r) => r.status === 'Closed');
  const minDateDay = Math.min(...closedRows.map((r) => Date.parse(r.saleDate) / 86400000));
  const maxDateDay = Math.max(...closedRows.map((r) => Date.parse(r.saleDate) / 86400000));
  const maxPrice = Math.max(...closedRows.map((r) => Number(r.salePrice)));
  const maxPsf = Math.max(...closedRows.map((r) => Number(r.salePrice) / Number(r.living)));

  const project = {
    kind: 'market-analysis-project',
    version: 2,
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Sonoma Synthetic Demo',
    modified: Date.now(),
    subject: {
      living: 2240,
      lot: 8600,
      price: 1185000,
      address: subjectAddr.address,
      segmentRanges: {
        living: [-15, 15],
        lot: [-25, 25]
      }
    },
    chart: {
      importId,
      view: 'map',
      segment: false,
      model: 'both',
      degree: '3',
      unit: 'percent',
      showSubject: true,
      showMedian: true,
      shapeRange: 'central',
      mapMetric: 'price',
      mapLayer: 'streets',
      mapView: { x: 0, y: 0, width: mapWidth, height: mapHeight },
      cutoffs: [minDateDay, maxDateDay, 0, maxPrice, 0, maxPsf],
      segmentPriceCutoffs: [minDateDay, maxDateDay, 0, maxPrice, 0, maxPsf],
      compCount: 6,
      compWeights: [33, 33, 33]
    },
    filtersCollapsed: false,
    geocodes,
    fileName: 'sonoma-synthetic-sample.market-project.json',
    hasWork: true,
    csv: {
      name: 'sonoma-synthetic-sample.csv',
      importId,
      text: csvText
    },
    map: {
      kind: 'market-analysis-map',
      version: 1,
      extent,
      layers,
      matches: {}
    }
  };

  const projectJson = JSON.stringify(project);
  const projectPath = join(sampleDir, 'sonoma-synthetic-sample.market-project.json');
  writeFileSync(csvPath, csvText, 'utf8');
  console.log(`Wrote ${csvPath} (${rows.length} rows, ${Buffer.byteLength(csvText)} bytes).`);
  writeFileSync(projectPath, projectJson, 'utf8');
  console.log(
    `Wrote ${projectPath} (${(Buffer.byteLength(projectJson) / 1024 / 1024).toFixed(2)} MB, subject: ${subjectAddr.address}).`
  );

}

// Derive the two teaching cases from the checked-in public point snapshot.
// Only address and geometry cross over. All market attributes are simulated here.
function generateTeachingCases() {
  const [header, ...pool] = parseCsv(readFileSync(join(sampleDir, 'sonoma-synthetic-sample.csv'), 'utf8'));
  for (const [scenario, seed] of [['inflection-turn', 42107], ['rural-acreage', 90431]]) {
    const rng = createRng(seed);
    const rural = scenario === 'rural-acreage';
    const count = 380;
    const lines = [[...header, 'Transaction Type'].join(',')];
    for (let i = 0; i < count; i++) {
      const source = pool[(37 * i + (rural ? 41 : 13)) % pool.length];
      const t = i / (count - 1);
      const living = Math.round(1450 + rng() * 1000);
      const acres = i === 0 ? 0.15 : i === count - 1 ? 15 : 0.15 * 100 ** rng();
      const lot = Math.round(rural ? acres * 43560 : 4500 + rng() * 7500);
      const normalPrice = rural
        ? 290000 + living * 180 + Math.sqrt(acres) * 44000 + gaussian(rng) * 33000
        : 580000 + 1150000 * t - 900000 * t ** 2 + (living - 1900) * 95 + gaussian(rng) * 16000;
      const outlier = rural && (i === 76 || i === 275);
      const price = outlier ? (i === 76 ? 75000 : 2250000) : Math.round(normalPrice / 500) * 500;
      const row = [
        (rural ? 'ACR-' : 'TURN-') + (i + 1), source[1], 'Closed',
        formatDateIso(Date.UTC(2024, 11, 1) + 86400000 * Math.round(t * 729)), price,
        living, lot, 1950 + Math.floor(rng() * 74), 5 + Math.floor(rng() * 72),
        Math.round(normalPrice * (1.01 + 0.03 * rng()) / 500) * 500, source[10], source[11],
        outlier ? 'Simulated non-arm’s-length' : 'Simulated market sale'
      ];
      lines.push(row.map(csvEscape).join(','));
    }
    writeFileSync(join(sampleDir, scenario + '.csv'), lines.join('\n') + '\n');
    console.log('Generated ' + scenario + ' (' + count + ' synthetic closed sales).');
  }
}

if (process.argv.includes('--refresh-sonoma')) await refreshSonoma();
generateTeachingCases();
