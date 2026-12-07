export function positiveNumber(value) {
  const number = Number(String(value ?? '').replace(/[$,\s]/g, '').trim());
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function usablePoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 180 &&
    Math.abs(point[1]) < 85 &&
    (point[0] !== 0 || point[1] !== 0)
  );
}

const delimiters = [',', '\t', ';'];

function sniffDelimiter(text) {
  const counts = [0, 0, 0];
  let quoted = false, start = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"' && start) {
      quoted = true;
    } else if (delimiters.includes(c)) {
      counts[delimiters.indexOf(c)]++;
      start = true;
    } else {
      if (c === '\n' || c === '\r') break;
      start = false;
    }
  }
  return delimiters[counts.indexOf(Math.max(...counts))];
}

export function parseCsv(text, delimiter = null) {
  text = text.replace(/^\uFEFF/, '');
  delimiter ??= sniffDelimiter(text);
  if (!delimiters.includes(delimiter)) throw new Error('Choose comma, tab or semicolon as the delimiter.');
  const rows = [];
  let row = [], field = '', quoted = false, fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === delimiter || c === '\r' || c === '\n') {
      row.push(field);
      field = '';
      fieldStart = true;
      if (c !== delimiter) {
        if (c === '\r' && text[i + 1] === '\n') i++;
        if (row.length > 1 || row[0].trim()) rows.push(row);
        row = [];
      }
    } else if (c === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
    } else {
      field += c;
      fieldStart = false;
    }
  }
  if (quoted) throw new Error('An opening quote is missing its closing quote.');
  if (row.length || field.trim()) rows.push([...row, field]);
  return rows;
}

export function sellingDate(value) {
  const s = String(value ?? '').trim();
  let year, month, day;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) [, year, month, day] = m;
  else if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})(?:\s+.*)?$/.exec(s))) {
    [, month, day, year] = m;
    if (year.length === 2) year = '20' + year;
  } else if ((m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s))) {
    const months = 'january february march april may june july august september october november december'.split(' ');
    const name = m[1].toLowerCase();
    month = months.findIndex(word => word === name || word.slice(0,3) === name) + 1;
    day = m[2]; year = m[3];
  } else return null;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  return date.getUTCFullYear() === +year && date.getUTCMonth() + 1 === +month && date.getUTCDate() === +day
    ? date.toISOString().slice(0, 10) : null;
}

const normalizeHeader = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const importAliases = {
  date: 'Sale Date|selling date|close date|closed date|sold date|closing date|settlement date',
  price: 'Sale Price|selling price|sell price display|close price|closed price|sold price|closing price',
  status: 'Status|status display|status desc|standard status|mls status|listing status',
  id: 'Listing Number|listing id|mls number|mls #|mls id|id',
  address: 'Address|street full address|full address|property address|street address|unparsed address',
  street: 'Street|street number name direction',
  streetNumber: 'Street Number|house number', dirPrefix: 'Street Dir Prefix|street direction prefix',
  streetName: 'Street Name', streetSuffix: 'Street Suffix|street type', dirSuffix: 'Street Dir Suffix',
  unit: 'Unit Number|apartment|unit', city: 'City|municipality', state: 'State|state or province|st',
  zip: 'Postal Code|address - zip|zip|zip code',
  living: 'Living Area|living area sf|square footage|gla|sqft|building area|finished sqft|approx sqft|square footage and source',
  lot: 'Lot Size|lot area|lot area sf|lot size sqft|lot sqft|lot size square feet|lot size acres|lot acres|acres|lot area acres|lot size and source',
  lotAcres: 'Alternate lot (acres)|lot size acres|lot acres|acres|lot area acres',
  livingSource: 'Alternate living area and source|square footage and source',
  lotSource: 'Alternate lot size and source|lot size and source',
  domCombined: 'Alternate DOM/CDOM|dom/cdom',
  listDisplay: 'Alternate original price display|original price display',
  year: 'Year Built|yr built', dom: 'Days On Market|dom|cdom|cumulative days on market|dom/cdom',
  originalListPrice: 'Original List Price|orig list price|original price|list price|original price display',
  lat: 'Latitude|lat', lon: 'Longitude|lon|lng|long', coordinates: 'Lat/Lon|lat lng|latitude longitude|coordinates|lat long|latlon'
};
export const importFieldLabels = Object.fromEntries(Object.entries(importAliases).map(([key,value])=>[key,value.split('|')[0]]));
const closedStatus = /^(?:closed|sold|clsd|cls)$/i;
const excludedStatus = /^(?:sold off mls|active|active under contract|pending|contingent|expired|cancell?ed|withdrawn|coming soon|hold|incomplete|leased|temporarily off market)$/i;

function lotValue(value, unit) {
  const match = /^([\d,.]+)\s*(?:approx lot size\s*)?(ac(?:re)?s?|sf|sq\.?\s*(?:ft|feet))?\b/i.exec(value);
  if (!match) return null;
  const n = positiveNumber(match[1]);
  if (!n) return null;
  const acres = match[2] ? /^ac/i.test(match[2]) : unit === 'acres';
  return acres ? Math.round(n * 43560) : n;
}

function livingValue(value) {
  return positiveNumber(value) ?? positiveNumber(/^([\d,.]+)\s+Approx SqFt\b/i.exec(value)?.[1]);
}

function parsedAddress(get) {
  const parts = get('address').split(',').map(s => s.trim()).filter(Boolean);
  const fullStreet = parts.shift() || '';
  let street = get('street') || [get('streetNumber'), get('dirPrefix'), get('streetName'), get('streetSuffix'), get('dirSuffix')].filter(Boolean).join(' ') || fullStreet;
  let unit = get('unit');
  const unitRe = /(?:\s+(?:apt\.?|unit|ste\.?|suite|apartment)\s*#?\s*|\s+#\s*)([\w-]+)$/i;
  const unitInStreet = unitRe.exec(street);
  if (unitInStreet) { unit ||= unitInStreet[1]; street = street.slice(0, unitInStreet.index); }
  if (/^(?:apt\.?|unit|#|suite|ste\.?|apartment)\s*#?\s*[\w-]+$/i.test(parts[0] || '')) {
    const unitPart = parts.shift();
    unit ||= unitPart.replace(/^(?:apt\.?|unit|#|suite|ste\.?|apartment)\s*#?\s*/i, '');
  }
  const place = parts.join(' ').replace(/\s+/g, ' ').trim();
  const region = /(?:^|\s)([A-Z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/i.exec(place);
  const city = get('city') || (region ? place.slice(0, region.index) : place);
  const state = get('state') || region?.[1] || '';
  const zip = get('zip') || region?.[2] || '';
  unit = unit.replace(/^#\s*/, '');
  const address = [[street, unit && '#' + unit].filter(Boolean).join(' '), city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return {street, unit, city, state, zip, address};
}

export function mappingForHeaders(initial, cached, text) {
  if (!cached?.mapping || !Array.isArray(cached.statuses)) return null;
  const seen = new Set(cached.statuses);
  const selected = new Set(cached.mapping.includedStatuses);
  const columns = cached.mapping.columns;
  const observed = text && columns?.status !== initial.mapping.columns.status
    ? inspectCsv(text, {columns, delimiter:initial.mapping.delimiter}).statuses
    : initial.statuses;
  const includedStatuses = [...observed.keys()].filter(status =>
    seen.has(status) ? selected.has(status) : closedStatus.test(status)
  );
  return {...cached.mapping, delimiter:initial.mapping.delimiter, includedStatuses};
}

// Saved v1 drafts and project files predate the mapper. They resolved fields by
// exact alias priority, even when another matching header appeared earlier.
const legacyAliases = {
  status: 'status|status display|status desc|standardstatus|mls status|listing status',
  date: importAliases.date, price: importAliases.price,
  id: 'listing number|listing id|mls number|mls #|mls#|mls id|id',
  street: 'street number name direction|street|street name',
  address: importAliases.address, city: importAliases.city, state: importAliases.state,
  zip: 'address - zip|zip|zip code|zipcode|postal code|postalcode',
  living: 'living area sf|square footage|living area|gla|sqft|sq ft|building area|finished sqft|approx sqft|square footage and source',
  lot: 'lot area sf|lot size - sqft|lot size sqft|lot sqft|lot size|lot area|lot size acres|lot acres|acres|lot area acres|lot size and source',
  lotAcres: 'lot size acres|lot acres|acres|lot area acres', year: importAliases.year,
  dom: importAliases.dom, originalListPrice: importAliases.originalListPrice,
  lat: importAliases.lat, lon: importAliases.lon
};

export function inspectCsv(text, mapping = null, scope = '', legacyProject = false) {
  if (!scope) {
    // Callers without a stored import UUID still get repeatable, source-scoped row IDs.
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    scope = (hash >>> 0).toString(36) + text.length.toString(36);
  }
  const delimiter = delimiters.includes(mapping?.delimiter) ? mapping.delimiter : sniffDelimiter(text.replace(/^\uFEFF/, ''));
  const [header, ...rows] = parseCsv(text, delimiter);
  if (!header) throw new Error('The file is empty.');
  if (!rows.length) throw new Error('The file contains headers but no listings.');
  const normalized = header.map(normalizeHeader);
  const legacyHeaders = legacyProject ? header.map(name => name.trim().toLowerCase()) : null;
  const signature = JSON.stringify(normalized);
  const columns = {}, ambiguousFields = [], missingRequired = [];
  for (const [key, labels] of Object.entries(importAliases)) {
    const aliases = labels.split('|').map(normalizeHeader);
    const hits = normalized.flatMap((h,i)=>aliases.includes(h) ? [i] : []);
    if (key === 'lot') {
      // Prefer labeled square feet when both units are supplied, as in existing projects.
      const rank = i => /(?:sf|sqft|squarefeet)$/.test(normalized[i]) ? 0 : /acres?$/.test(normalized[i]) ? 2 : 1;
      hits.sort((a,b) => rank(a) - rank(b));
    }
    const legacyIndex = legacyHeaders && legacyAliases[key]
      ? legacyAliases[key].toLowerCase().split('|').map(name => legacyHeaders.indexOf(name)).find(index => index >= 0)
      : undefined;
    const explicit = mapping?.columns?.[key] ?? legacyIndex;
    const required = key === 'date' || key === 'price' || (key === 'status' && mapping?.statusMode !== 'all');
    columns[key] = Number.isInteger(explicit) && explicit >= -1 && explicit < header.length ? explicit : hits[0] ?? -1;
    if (required && hits.length > 1 && !Number.isInteger(explicit)) {
      columns[key] = -1;
      ambiguousFields.push(importFieldLabels[key]);
    } else if (required && columns[key] === -1) missingRequired.push(importFieldLabels[key]);
  }
  for (const [primary, alternate] of [
    ['living', 'livingSource'], ['lot', 'lotAcres'], ['lot', 'lotSource'],
    ['dom', 'domCombined'], ['originalListPrice', 'listDisplay']
  ]) {
    if (columns[primary] < 0 || columns[primary] === columns[alternate]) columns[alternate] = -1;
  }
  const lotHeading = normalized[columns.lot] || '';
  const implicitUnit = /acres?$/.test(lotHeading) ? 'acres' : /(?:sf|sqft|squarefeet)$/.test(lotHeading) ? 'sf' : '';
  const numericLots = rows.map(r => r[columns.lot]?.trim()).filter(s => /^[\d,.]+$/.test(s || '')).map(positiveNumber).filter(Boolean).sort((a,b)=>a-b);
  const mid = Math.floor(numericLots.length / 2);
  const medianLot = numericLots.length % 2 ? numericLots[mid] : (numericLots[mid-1] + numericLots[mid]) / 2;
  const suggestedLotUnit = implicitUnit || (medianLot < 500 ? 'acres' : 'sf');
  const lotUnit = ['acres','sf'].includes(mapping?.lotUnit) ? mapping.lotUnit : implicitUnit || (legacyProject ? 'sf' : '');
  const lotAmbiguous = Boolean(numericLots.length && !lotUnit);
  const statusMode = mapping?.statusMode === 'all' ? 'all' : 'selected';
  const statuses = new Map(), dates = [], ids = new Set(), closedSales = [], preview = [];
  const included = Array.isArray(mapping?.includedStatuses) ? new Set(mapping.includedStatuses) : null;
  let ragged = 0, badPrices = 0, badDates = 0, repeatedIds = 0;
  // The row position survives arbitrary status/column remaps and duplicate or missing MLS IDs.
  rows.forEach((row,i) => {
    const get = key => (row[columns[key]] ?? '').trim();
    if (row.length !== header.length) ragged++;
    const label = get('status') || '(Blank)';
    statuses.set(label,(statuses.get(label) || 0) + 1);
    const id = get('id');
    if (id && ids.has(id)) repeatedIds++;
    if (id) ids.add(id);
    const selected = statusMode === 'all' || (included ? included.has(label) : closedStatus.test(label));
    if (!selected && i >= 5) return;
    const date = sellingDate(get('date'));
    const rawPrice = get('price');
    const price = /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(rawPrice) ? positiveNumber(rawPrice) : null;
    const addressParts = parsedAddress(get);
    const lot = lotValue(get('lot'), lotUnit || suggestedLotUnit) ?? lotValue(get('lotAcres'), 'acres') ?? lotValue(get('lotSource'), 'sf');
    if (i < 5) preview.push({date, price, lot, address:addressParts.address, status:label, included:Boolean(selected && date && price)});
    if (!selected) return;
    if (date) dates.push(date); else badDates++;
    if (!price) badPrices++;
    if (!date || !price) return;
    const pair = get('coordinates').split(',').map(v=>v.trim());
    const lat = get('lat') || pair[0], lon = get('lon') || pair[1];
    const point = [lon,lat].map(v => v ? Number(v) : NaN);
    const dom = (get('dom') || get('domCombined')).split('/')[0].trim();
    closedSales.push({
      ...addressParts, rowId: scope + '-r' + (i+1).toString(36), listing:id || 'row-' + i,
      date:Date.parse(date), price, lot, year:positiveNumber(get('year')),
      living: livingValue(get('living')) ?? livingValue(get('livingSource')),
      dom:/^\d+$/.test(dom) && Number.isSafeInteger(Number(dom)) ? Number(dom) : null,
      originalListPrice: positiveNumber(get('originalListPrice') || get('listDisplay')), location:usablePoint(point) ? point : null
    });
  });
  const includedStatuses = [...statuses.keys()].filter(s=>included ? included.has(s) : closedStatus.test(s));
  const unrecognizedStatuses = columns.status < 0 ? [] : [...statuses.keys()].filter(s=>!closedStatus.test(s) && !excludedStatus.test(s));
  const needsMapping = Boolean(missingRequired.length || ambiguousFields.length || lotAmbiguous || (!included && statusMode !== 'all' && unrecognizedStatuses.length));
  const warnings = [[ragged,'row(s) with a different column count than the header'],[badDates,'included row(s) without a usable sale date'],[badPrices,'included row(s) without a positive sale price'],[repeatedIds,'additional row(s) with a repeated listing number']].filter(([n])=>n);
  return {count:rows.length, header, signature, statuses, dates:dates.sort(), warnings, closedSales, preview,
    ambiguousFields, missingRequired, suggestedLotUnit, lotAmbiguous, unrecognizedStatuses, needsMapping,
    excludedStatuses:statusMode === 'all' ? [] : [...statuses.keys()].filter(s=>!includedStatuses.includes(s)),
    mapping:{delimiter, columns, statusMode, includedStatuses, lotUnit}};
}
