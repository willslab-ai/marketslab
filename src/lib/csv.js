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

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', state = 'start';
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        state = 'closed';
      } else {
        field += char;
      }
      continue;
    }
    if (char === ',' || char === '\r' || char === '\n') {
      row.push(field);
      field = '';
      state = 'start';
      if (char !== ',') {
        if (char === '\r' && text[i + 1] === '\n') i++;
        if (row.length > 1 || row[0].trim()) rows.push(row);
        row = [];
      }
    } else if (char === '"' && state === 'start') {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      throw new Error('Unexpected quote or text in CSV record ' + (rows.length + 1) + '.');
    } else {
      field += char;
      state = 'plain';
    }
  }
  if (state === 'quoted') throw new Error('An opening quote is missing its closing quote.');
  if (row.length || field.trim()) rows.push([...row, field]);
  return rows;
}

export function sellingDate(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;

  // ISO 8601: YYYY-MM-DD (optionally followed by T... or space time)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (iso) {
    const [, year, month, day] = iso;
    const y = Number(year), m = Number(month), d = Number(day);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d
      ? date.toISOString().slice(0, 10)
      : null;
  }

  // US slash format: M/D/YY or MM/DD/YYYY (optionally followed by time)
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+.*)?$/.exec(trimmed);
  if (!slash) return null;
  const [, month, day, year] = slash;
  const y = Number(year) + (year.length === 2 ? 2000 : 0);
  const m = Number(month), d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10)
    : null;
}

export function inspectCsv(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('The file is empty.');
  const columns = header.map((name) => name.trim().toLowerCase());
  const find = (...options) => options.map((option) => columns.indexOf(option)).find((index) => index >= 0) ?? -1;

  const statusIndex = find('status', 'status display', 'status desc', 'standardstatus', 'mls status', 'listing status');
  const dateIndex = find('sale date', 'selling date', 'close date', 'closed date', 'sold date', 'closing date', 'settlement date');
  const priceIndex = find('sale price', 'selling price', 'sell price display', 'close price', 'closed price', 'sold price', 'closing price');

  const requiredSpecs = [
    [statusIndex, 'Status'],
    [dateIndex, 'Sale Date'],
    [priceIndex, 'Sale Price']
  ];
  const missing = requiredSpecs.filter(([idx]) => idx < 0).map(([, label]) => label);
  if (missing.length) throw new Error('Missing required columns: ' + missing.join(', ') + '.');

  for (const [idx] of requiredSpecs) {
    const colName = columns[idx];
    if (columns.filter((column) => column === colName).length > 1) {
      throw new Error('Repeated column: ' + header[idx].trim() + '.');
    }
  }
  if (!rows.length) throw new Error('The file contains headers but no listings.');

  const idIndex = find('listing number', 'listing id', 'mls number', 'mls #', 'mls#', 'mls id', 'id');
  const streetIndex = find('street number name direction', 'street', 'street name');
  const addressIndex = find('address', 'street full address', 'full address', 'property address', 'street address');
  const cityIndex = find('city', 'municipality');
  const stateIndex = find('state', 'state or province', 'st');
  const zipIndex = find('address - zip', 'zip', 'zip code', 'zipcode', 'postal code', 'postalcode');
  const livingIndex = find('living area sf', 'square footage', 'living area', 'gla', 'sqft', 'sq ft', 'building area', 'finished sqft', 'approx sqft');
  const yearIndex = find('year built', 'yr built', 'yearbuilt');
  const domIndex = find('days on market', 'dom', 'cdom', 'cumulative days on market');
  const originalListIndex = find('original list price', 'orig list price', 'original price', 'list price');
  const lotIndex = find('lot area sf', 'lot size - sqft', 'lot size sqft', 'lot sqft', 'lot size', 'lot area');
  const lotAcresIndex = find('lot size acres', 'lot acres', 'acres', 'lot area acres');
  const livingAndSource = find('square footage and source');
  const lotAndSource = find('lot size and source');
  const domCombined = find('dom/cdom');
  const listPriceDisplay = find('original price display');
  const latIndex = find('latitude', 'lat');
  const lonIndex = find('longitude', 'lon', 'lng', 'long');

  const ids = new Set(), statuses = new Map(), dates = [], closedSales = [];
  let missingStatus = 0, badDates = 0, badPrices = 0, repeatedIds = 0;

  rows.forEach((row, index) => {
    if (row.length !== header.length) {
      throw new Error('Listing record ' + (index + 2) + ' has ' + row.length + ' columns. Expected ' + header.length + '.');
    }
    const label = row[statusIndex].trim();
    if (!label) missingStatus++;
    statuses.set(label || '(Blank)', (statuses.get(label || '(Blank)') || 0) + 1);

    const id = idIndex < 0 ? '' : row[idIndex].trim();
    if (id && ids.has(id)) repeatedIds++;
    if (id) ids.add(id);

    const isClosedMls = /^(closed|sold|clsd|cls)$/i.test(label);
    const isSoldOffMls = /^sold off mls$/i.test(label);
    if (!isClosedMls && !isSoldOffMls) return;

    const date = sellingDate(row[dateIndex]);
    if (date) dates.push(date);
    else badDates++;

    const price = row[priceIndex].trim();
    const amount = Number(price.replace(/[$,]/g, ''));
    const validPrice = /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(price) && amount > 0 && Number.isFinite(amount);
    if (!validPrice) badPrices++;

    if (validPrice && date && isClosedMls) {
      const dom = (row[domIndex] || row[domCombined]?.split('/')[0] || '').trim();
      const livingMatch = /^([\d,.]+)\s+Approx SqFt\b/i.exec(row[livingAndSource] || '');
      const lotMatch = /^([\d,.]+)\s+Approx Lot Size (SqFt|Acres)\b/i.exec(row[lotAndSource] || '');
      const lotMatchAmount = lotMatch ? positiveNumber(lotMatch[1]) : null;
      const rawLotAcres = positiveNumber(row[lotAcresIndex]);

      const stateZip = [row[stateIndex]?.trim(), row[zipIndex]?.trim()].filter(Boolean).join(' ');
      const composedAddress = [row[streetIndex]?.trim(), row[cityIndex]?.trim(), stateZip].filter(Boolean).join(', ');
      const address = row[addressIndex]?.trim() || composedAddress;
      const point = [row[lonIndex]?.trim(), row[latIndex]?.trim()].map((value) => (value ? Number(value) : NaN));

      const lotSf =
        positiveNumber(row[lotIndex]) ??
        (rawLotAcres ? Math.round(rawLotAcres * 43560) : null) ??
        (lotMatchAmount && /^acres$/i.test(lotMatch[2]) ? Math.round(lotMatchAmount * 43560) : lotMatchAmount);

      closedSales.push({
        date: Date.parse(date),
        price: amount,
        listing: id || 'row-' + index,
        year: positiveNumber(row[yearIndex]),
        street: (row[streetIndex] || address.split(',')[0] || '').trim(),
        address,
        location: usablePoint(point) ? point : null,
        living: positiveNumber(row[livingIndex]) ?? positiveNumber(livingMatch?.[1]),
        lot: lotSf,
        dom: /^\d+$/.test(dom) && Number.isSafeInteger(Number(dom)) ? Number(dom) : null,
        originalListPrice: positiveNumber(row[originalListIndex] || row[listPriceDisplay] || '')
      });
    }
  });

  dates.sort();
  const warnings = [
    [missingStatus, 'listing(s) with a blank status'],
    [badDates, 'sold listing(s) without a usable sale date. Exclude from monthly sales charts'],
    [badPrices, 'sold listing(s) without a positive sale price. Exclude from price charts'],
    [repeatedIds, 'additional listing row(s) with a repeated listing number']
  ].filter(([count]) => count);

  return { count: rows.length, statuses, dates, warnings, closedSales };
}
