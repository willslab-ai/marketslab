import { usablePoint, parseCsv } from './csv.js';
import { distanceInMiles } from './stats.js';

export const mapWidth = 1440;
export const mapHeight = 900;

export const streetWords = {
  avenue: 'ave', boulevard: 'blvd', circle: 'cir', court: 'ct', drive: 'dr', highway: 'hwy',
  lane: 'ln', place: 'pl', road: 'rd', street: 'st', terrace: 'ter', trail: 'trl',
  parkway: 'pkwy', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  apartment: '#', apt: '#', unit: '#', suite: '#', ste: '#'
};

export const expandedStreetWords = Object.fromEntries(
  Object.entries(streetWords).map(([word, short]) => [short, word])
);

export function addressZip(address) {
  return /\b(\d{5})(?:-\d{4})?\s*$/.exec(address || '')?.[1] || '';
}

export function streetKey(street) {
  return (street || '')
    .toLowerCase()
    .replace(/\b(?:apt|apartment|unit|ste|suite)(?:\.\s*|\s*#\s*|\s+|(?=\d))(?=[a-z0-9])/g, '#')
    .replace(/[^a-z0-9#/]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((word) => (Object.hasOwn(streetWords, word) ? streetWords[word] : word))
    .join('');
}

export function addressKey(address, zip = addressZip(address)) {
  const parts = String(address || '').split(',').map(part => part.trim()).filter(Boolean);
  let street = (parts.shift() || '').replace(/\s+(?:[A-Z]{2}\s+)?\d{5}(?:-\d{4})?\s*$/i, '');
  if (/^(?:apt\.?|apartment|unit|ste\.?|suite|#)\s*#?\s*[\w-]+$/i.test(parts[0] || '')) street += ' ' + parts.shift();
  const normalized = streetKey(street);
  if (!/^\d/.test(normalized)) return '';
  if (/^\d{5}$/.test(zip)) return zip + '|' + normalized;
  const place = parts.join(' ').trim().toLowerCase();
  const state = /(?:^|\s)([a-z]{2})$/.exec(place);
  const city = (state ? place.slice(0, state.index) : place).replace(/[^a-z0-9]/g, '');
  return ['addr',normalized,city,state?.[1] || ''].join('|');
}

export function restoreProjectGeocodes(saved, addresses) {
  const restored = Object.create(null);
  const legacy = new Map();
  for (const [key, point] of Object.entries(saved || {})) {
    if (!usablePoint(point)) continue;
    if (/^addr\|[^|]+$/.test(key)) legacy.set(key,point);
    else if (/^(?:\d{5}\|[^|]+|addr\|[^|]+\|[^|]*\|[^|]*)$/.test(key)) restored[key] = point;
  }
  if (!legacy.size) return restored;
  const candidates = new Map();
  for (const address of addresses) {
    const full = addressKey(address);
    if (!full.startsWith('addr|')) continue;
    const [,street,city,state] = full.split('|');
    // Old comma-separated apartment fields could disappear from the street-only key.
    const keys = new Set(['addr|' + street, 'addr|' + street.split('#')[0]]);
    for (const key of keys) {
      if (!legacy.has(key)) continue;
      const existing = candidates.get(key);
      const unique = city && state && (existing === undefined || existing === full);
      candidates.set(key, unique ? full : null);
    }
  }
  for (const [key, full] of candidates) {
    if (full && !restored[full]) restored[full] = legacy.get(key);
  }
  return restored;
}

export function formatSubjectAddress(street, city, state, postalCode, unit) {
  street = String(street ?? '').trim();
  city = String(city ?? '').trim();
  state = String(state ?? '').trim();
  const zip = addressZip(String(postalCode ?? ''));
  if (!street || !city) return '';
  const unitNumber = String(unit ?? '').trim();
  if (unitNumber && !streetKey(street).includes('#')) street += ' #' + unitNumber;
  const tail = [state, zip].filter(Boolean).join(' ');
  return tail ? `${street}, ${city}, ${tail}` : `${street}, ${city}`;
}

export function lookupAddressKey(value, words, keepDirections) {
  const wordChars = /[^a-z0-9#/]+/g;
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(wordChars, ' ')
    .trim()
    .split(/\s+/)
    .map((word) =>
      keepDirections && /^(north|south|east|west)/.test(word)
        ? word
        : Object.hasOwn(words, word)
          ? words[word]
          : word
    )
    .join('');
}

export function lookupAddressParts(address) {
  const zip = addressZip(address);
  const withoutZip = String(address || '').replace(/\s+\d{5}(?:-\d{4})?\s*$/, '');
  // Strip trailing 2-letter US state abbreviation (when preceded by comma or space)
  const withoutState = withoutZip.replace(/(?:,\s*|\s+)[A-Za-z]{2}\s*$/, '');
  const [street, ...place] = withoutState.split(',').map((part) => part.trim()).filter(Boolean);
  return { street: street ?? '', place: place.join(' '), full: withoutState, zip };
}

export function addressStartsWith(value, prefix) {
  return [streetWords, expandedStreetWords].some((words) =>
    [true, false].some((keepDirections) =>
      lookupAddressKey(value, words, keepDirections).startsWith(lookupAddressKey(prefix, words, keepDirections))
    )
  );
}

export function matchesAddressLookup(address, query, house) {
  const candidate = lookupAddressParts(address);
  if (
    (query.zip && candidate.zip && candidate.zip !== query.zip) ||
    candidate.street.split(/\s+/, 1)[0].toUpperCase() !== house
  ) {
    return false;
  }
  return query.place
    ? addressStartsWith(candidate.street, query.street) && addressStartsWith(candidate.place, query.place)
    : addressStartsWith(candidate.full, query.full);
}

export function mercator([lon, lat]) {
  const radians = Math.PI / 180;
  return [6378137 * lon * radians, 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * radians) / 2))];
}

export function insideExtent(point, extent) {
  const [x, y] = mercator(point);
  return x >= extent.xmin && x <= extent.xmax && y >= extent.ymin && y <= extent.ymax;
}

export function extentFor(points) {
  const bounds = points
    .map(mercator)
    .reduce(
      ([left, bottom, right, top], [x, y]) => [
        Math.min(left, x),
        Math.min(bottom, y),
        Math.max(right, x),
        Math.max(top, y)
      ],
      [Infinity, Infinity, -Infinity, -Infinity]
    );
  const [left, bottom, right, top] = bounds;
  const width = Math.max(3600, (right - left) * 1.25, (((top - bottom) * mapWidth) / mapHeight) * 1.25);
  const height = (width * mapHeight) / mapWidth;
  return {
    xmin: (left + right - width) / 2,
    xmax: (left + right + width) / 2,
    ymin: (bottom + top - height) / 2,
    ymax: (bottom + top + height) / 2
  };
}

export function putMatch(matches, key, point) {
  if (!key || !usablePoint(point)) return;
  if (!matches.has(key)) {
    matches.set(key, point);
    return;
  }
  const old = matches.get(key);
  if (old && distanceInMiles(old, point) > 0.02) matches.set(key, null);
}

export function createTimeoutSignal(parentSignal, ms) {
  if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
    return parentSignal ? AbortSignal.any([parentSignal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), ms);
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer);
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', () => {
        clearTimeout(timer);
        controller.abort(parentSignal.reason);
      }, { once: true });
    }
  }
  return controller.signal;
}

// Fast open-data county GIS address endpoints (automatically used for matching ZIP ranges)
export const countyAddresses = [
  {
    name: 'Sonoma',
    zipPrefixes: ['949', '954'],
    url: 'https://socogis.sonomacounty.ca.gov/map/rest/services/BASEPublic/Addresses_Public/FeatureServer/0/query',
    fields: 'ObjectID,Label,ZipCode,Unit',
    order: 'ObjectID',
    zipField: 'ZipCode',
    address: (row) => [row.Label, String(row.ZipCode || '').slice(0, 5)],
    lookupField: 'Label',
    lookupFields: 'Label,City,ZipCode,Unit',
    fullAddress: (row) => formatSubjectAddress(row.Label, row.City, 'CA', row.ZipCode, row.Unit)
  },
  {
    name: 'Marin',
    zipPrefixes: ['949'],
    url: 'https://services6.arcgis.com/T8eS7sop5hLmgRRH/arcgis/rest/services/Situs_Address_Points/FeatureServer/0/query',
    fields: 'OBJECTID,Formatted,ZipCode,Unit',
    order: 'OBJECTID',
    zipField: 'ZipCode',
    address: (row) => [row.Formatted, String(row.ZipCode || '').slice(0, 5)],
    lookupField: 'Formatted',
    lookupFields: 'Formatted,MailCity,ZipCode,Unit',
    fullAddress: (row) => formatSubjectAddress(row.Formatted, row.MailCity, 'CA', row.ZipCode, row.Unit)
  },
  {
    name: 'Napa',
    zipPrefixes: ['945'],
    url: 'https://gis.napacounty.gov/arcgis/rest/services/Hosted/MasterSearch_Public/FeatureServer/0/query',
    fields: 'objectid,streetaddr,fulladdress_long',
    order: 'objectid',
    zipField: 'fulladdress_long',
    address: (row) => [row.streetaddr, addressZip(row.fulladdress_long)],
    lookupField: 'streetaddr',
    lookupFields: 'fulladdress_long',
    fullAddress: (row) => String(row.fulladdress_long || '').trim()
  }
];

// Universal OpenStreetMap Nominatim lookup for single subject address search (CORS-enabled)
export const nominatimSearchUrl = 'https://nominatim.openstreetmap.org/search';
export async function nominatimSubjectAddresses(queryText, signal) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: '8',
    q: queryText
  });
  const response = await fetch(nominatimSearchUrl + '?' + params, {
    signal,
    headers: { Accept: 'application/json' }
  });
  if (!response.ok) throw new Error('OpenStreetMap lookup returned HTTP ' + response.status);
  const rows = await response.json();
  if (!Array.isArray(rows)) return [];
  const results = [];
  for (const row of rows) {
    const lon = Number(row.lon), lat = Number(row.lat);
    if (!usablePoint([lon, lat])) continue;
    const addr = row.address || {};
    const street = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
    const city = addr.city || addr.town || addr.village || addr.hamlet || addr.suburb || '';
    const state = addr['ISO3166-2-lvl4']?.split('-')[1] || addr.state || '';
    const postcode = addr.postcode || '';
    const formatted =
      street && city
        ? formatSubjectAddress(street, city, state.length === 2 ? state : '', postcode, '')
        : String(row.display_name || '').split(',').slice(0, 4).join(',').trim();
    if (formatted) results.push({ address: formatted, point: [lon, lat] });
  }
  return results;
}

// Census batch IDs are opaque outside the active export. The suffix is the original data-row position.
function censusId(batch, sale) {
  return batch + '-' + sale.rowId.split('-').at(-1);
}

function censusCsvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
}

export function makeCensusChunks(sales, batch, limits = {rows:10000, bytes:5000000}) {
  const encoder = new TextEncoder();
  const chunks = [];
  let lines = [], bytes = 0;
  for (const sale of sales) {
    if (usablePoint(sale.location) || !sale.street) continue;
    const street = [sale.street, sale.unit && '#' + sale.unit].filter(Boolean).join(' ');
    const line = [censusId(batch,sale),street,sale.city,sale.state,sale.zip].map(censusCsvCell).join(',') + '\r\n';
    const lineBytes = encoder.encode(line).length;
    if (lineBytes > limits.bytes) throw new Error('One address exceeds the Census batch file size limit.');
    if (lines.length >= limits.rows || bytes + lineBytes > limits.bytes) {
      chunks.push(lines.join('')); lines = []; bytes = 0;
    }
    lines.push(line); bytes += lineBytes;
  }
  if (lines.length) chunks.push(lines.join(''));
  return chunks;
}

export function readCensusResults(text) {
  // Sales files can have an identical file extension. Use the headerless Census status column to identify results.
  const first = text.trimStart().split(/[\n\r]/,1)[0];
  if (!/,(?:"?)(?:Match|No[ _]Match|Tie)"?(?:,|$)/i.test(first)) return null;
  const rows = parseCsv(text, ',');
  const results = [];
  for (const [id,echoed,status,matchType,,coords] of rows) {
    const label = String(status || '').trim().toLowerCase();
    let quality;
    if (label === 'match') quality = /^exact$/i.test(matchType?.trim()) ? 'Exact' : 'Non-Exact';
    else if (/^no[ _]match$/.test(label)) quality = 'No Match';
    else if (label === 'tie') quality = 'Tie';
    else return null;
    const fields = coords?.split(',').map(s => s.trim());
    const point = fields?.map(s=> s ? Number(s) : NaN);
    if (label === 'match' && !usablePoint(point)) quality = 'No Match';
    results.push({id:id.trim(), echoed, quality, point:label === 'match' && usablePoint(point) ? point : null});
  }
  return results.length ? results : null;
}

export function unmatchedCensusSales(missing, outcomes) {
  return missing.filter(sale => ['No Match', 'Tie'].includes(outcomes?.[sale.rowId]));
}

export function joinCensusResults(sales, results, batch) {
  const batches = new Set(Array.isArray(batch) ? batch : [batch]);
  const byRow = new Map(sales.map(s => [s.rowId.split('-').at(-1),s]));
  const byAddress = new Map();
  for (const sale of sales) {
    const key = addressKey(sale.address);
    if (key) byAddress.set(key, byAddress.has(key) ? null : sale);
  }
  const matches = Object.create(null), outcomes = Object.create(null);
  const quality = {Exact:0, 'Non-Exact':0, Tie:0, 'No Match':0};
  let skipped = 0;
  for (const result of results) {
    const echoedKey = addressKey(result.echoed);
    const [prefix,row] = result.id.split('-');
    const idSale = prefix && batches.has(prefix) ? byRow.get(row) : null;
    const sale = idSale || byAddress.get(echoedKey);
    if (!sale || usablePoint(sale.location)) {
      skipped++; continue;
    }
    outcomes[sale.rowId] = result.quality;
    if (result.point) matches[sale.rowId] = result.point;
  }
  for (const outcome of Object.values(outcomes)) quality[outcome]++;
  return {matches, outcomes, quality, skipped};
}
