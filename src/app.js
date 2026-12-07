import {
  THEME_MODES,
  getStoredThemeMode,
  saveThemeMode,
  applyThemeMode,
  getChartColors
} from './lib/theme.js';
import { positiveNumber, usablePoint, inspectCsv } from './lib/csv.js';
import {
  dayMs,
  pricePerSF,
  priceScale,
  fitSales,
  fitPolynomial,
  verificationFit,
  histogram,
  distanceInMiles,
  rankCompCandidates
} from './lib/stats.js';
import {
  mapWidth,
  mapHeight,
  addressZip,
  streetKey,
  addressKey,
  lookupAddressParts,
  matchesAddressLookup,
  mercator,
  insideExtent,
  extentFor,
  putMatch,
  createTimeoutSignal,
  countyAddresses,
  nominatimSubjectAddresses
} from './lib/geocode.js';

const picker = document.querySelector('#csv');
const chooseCsv = document.querySelector('#choose-csv');
const activeCsvName = document.querySelector('#active-csv-name');
const status = document.querySelector('#status');
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('marketslab-db', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('imports');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const key = 'marketslab:v1:local';

const trendTab = document.querySelector('#trend-tab');
const importTab = document.querySelector('#import-tab');
const trendPanel = document.querySelector('#trend-panel');
const importPanel = document.querySelector('#import-panel');
const unit = document.querySelector('#trend-unit');
const model = document.querySelector('#trend-model');
const trendStack = document.querySelector('#trend-stack');
const secondaryPlot = document.querySelector('#trend-secondary-plot');
const degree = document.querySelector('#trend-degree');
let sales = [];

const plot = document.querySelector('#trend-plot');
const filterDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const limits = [];
const cutoffs = [];
const segmentPriceCutoffs = [];
let pendingDraw = false;
let preferredView = 'import';
let activeTheme = applyThemeMode(getStoredThemeMode());
const themeButtons = [...document.querySelectorAll('[data-theme-choice]')];

function syncThemeSwitcher() {
  for (const button of themeButtons) {
    const selected = button.dataset.themeChoice === activeTheme;
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
}

function setTheme(mode) {
  activeTheme = applyThemeMode(mode);
  saveThemeMode(activeTheme);
  syncThemeSwitcher();
  if (sales.length) {
    if (preferredView === 'trend') drawTrend();
    if (preferredView === 'shape') drawMarketShape();
    if (preferredView === 'map' || preferredView === 'comps') {
      compSceneLayer = undefined;
      drawMarketMap();
    }
  }
  if (verificationDialog?.open && verificationSnapshot) renderTrendVerification();
}

syncThemeSwitcher();
for (const button of themeButtons) {
  button.addEventListener('click', () => setTheme(button.dataset.themeChoice));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = THEME_MODES.indexOf(activeTheme);
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? THEME_MODES.length - 1
          : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + THEME_MODES.length) % THEME_MODES.length;
    setTheme(THEME_MODES[nextIndex]);
    themeButtons[nextIndex]?.focus();
  });
}

const subjectPanel = document.querySelector('#subject-panel');
const subjectTab = document.querySelector('#subject-tab');
const segmentTab = document.querySelector('#segment-tab');
const marketTab = document.querySelector('#market-tab');
const livingInput = document.querySelector('#subject-living');
const lotInput = document.querySelector('#subject-lot');
const subjectPriceInput = document.querySelector('#subject-price');
const subjectAddressInput = document.querySelector('#subject-address');
const findSubjectAddressButton = document.querySelector('#find-subject-address');
const subjectAddressStatus = document.querySelector('#subject-address-status');
const subjectAddressResults = document.querySelector('#subject-address-results');
let subjectLookup = null;
const segmentOptions = document.querySelector('#segment-options');
const segmentRanges = [
  ['living', livingInput, 15],
  ['lot', lotInput, 25]
].map(([field, subject, fallback]) => {
  const group = segmentOptions.querySelector('#' + field + '-tolerance');
  return {
    field,
    subject,
    fallback,
    track: group.querySelector('.filter-track'),
    selectedRange: group.querySelector('.segment-selected-range'),
    inputs: [...group.querySelectorAll('input')],
    outputs: [...group.querySelectorAll('output')]
  };
});
const segmentMessage = document.querySelector('#segment-message');
let segmentView = false;

// Safari/WebKit caps maximumFractionDigits at 20 (ECMA-402 safe bound)
const subjectNumberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

function subjectNumber(value) {
  const clean = String(value ?? '').replace(/,/g, '').trim();
  return /^\d*(?:\.\d*)?$/.test(clean) ? positiveNumber(clean) : null;
}

function setSubjectNumber(input, value) {
  const number = typeof value === 'number' ? positiveNumber(value) : subjectNumber(String(value ?? ''));
  input.value = number === null ? '' : subjectNumberFormat.format(number);
  input.setCustomValidity('');
}

function formatSubjectNumberInput(event) {
  const input = event.currentTarget;
  const raw = input.value;
  const clean = raw.replace(/[,\s]/g, '').replace(/^\$/, '');
  const valid = /^\d*(?:\.\d*)?$/.test(clean);
  input.setCustomValidity(valid ? '' : 'Enter a number using digits and a decimal point.');
  if (valid) {
    const [whole, fraction] = clean.split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const formatted = fraction === undefined ? grouped : grouped + '.' + fraction;
    if (raw !== formatted) {
      const charsBeforeCaret = raw.slice(0, input.selectionStart).replace(/[$,\s]/g, '').length;
      let caret = 0;
      for (let count = 0; count < charsBeforeCaret && caret < formatted.length; caret++) {
        if (formatted[caret] !== ',') count++;
      }
      if (event.inputType === 'deleteContentForward' && formatted[caret] === ',') caret++;
      input.value = formatted;
      input.setSelectionRange(caret, caret);
    }
  }
  saveSubject();
}

function segmentOffsets({ inputs }) {
  return [Math.min(0, inputs[0].valueAsNumber), Math.max(0, inputs[1].valueAsNumber)];
}

function syncSegmentRange(range) {
  const [low, high] = segmentOffsets(range);
  [low, high].forEach((value, index) => {
    const label = (value > 0 ? '+' : '') + value + '%';
    range.inputs[index].value = value;
    range.inputs[index].setAttribute('aria-valuetext', label);
    range.outputs[index].textContent = label;
  });
  range.track.style.setProperty('--low', (low + 100) / 2 + '%');
  range.track.style.setProperty('--high', (high + 100) / 2 + '%');
  range.track.toggleAttribute('data-overlap', high - low <= 12);
}

function subjectCriteria() {
  return segmentRanges
    .map((range) => {
      const [low, high] = segmentOffsets(range);
      return { field: range.field, value: subjectNumber(range.subject.value), low, high };
    })
    .filter((item) => item.value !== null);
}

function inCompetitiveSegment(sale, criteria) {
  return criteria.every(({ field, value, low, high }) => {
    if (sale[field] === null) return false;
    const difference = sale[field] - value;
    return difference >= (value * low) / 100 && difference <= (value * high) / 100;
  });
}

function saveSubject() {
  updateProjectControls();
  writeProjectDraft();
}

function restoreSubject(state) {
  if (!state) return;
  setSubjectNumber(livingInput, state.living);
  setSubjectNumber(lotInput, state.lot);
  const priorDemo = Number(state.livingTolerance) === 20 && Number(state.lotTolerance) === 30;
  for (const range of segmentRanges) {
    const saved = state.segmentRanges?.[range.field];
    const old = state[range.field + 'Tolerance'];
    const symmetric = !priorDemo && Number.isFinite(old) && old >= 0 && old <= 100 ? Math.round(old) : range.fallback;
    const [low, high] =
      Array.isArray(saved) && saved.length === 2 && saved.every(Number.isFinite) ? saved : [-symmetric, symmetric];
    range.inputs[0].value = Math.max(-100, Math.min(0, Math.round(low)));
    range.inputs[1].value = Math.min(100, Math.max(0, Math.round(high)));
    syncSegmentRange(range);
  }
}

function selectSegment(showSegment) {
  segmentView = showSegment;
  trendStack.scrollTop = 0;
  marketTab.setAttribute('aria-pressed', String(!showSegment));
  segmentTab.setAttribute('aria-pressed', String(showSegment));
  segmentOptions.hidden = !showSegment;
  saveChartState();
  drawTrend();
}

marketTab.onclick = () => selectSegment(false);
segmentTab.onclick = () => selectSegment(true);
document.querySelector('#go-to-subject').onclick = () => selectPanel('subject');
for (const field of [livingInput, lotInput, subjectPriceInput]) {
  field.addEventListener('input', formatSubjectNumberInput);
}
for (const range of segmentRanges) {
  syncSegmentRange(range);
  for (const input of range.inputs) {
    input.addEventListener('input', () => {
      syncSegmentRange(range);
      saveSubject();
      drawTrend();
    });
  }
}

let importId = null;
let currentImportName = '';

function trendState() {
  return {
    importId,
    view: preferredView,
    segment: segmentView,
    model: model.value,
    degree: degree.value,
    unit: unit.value,
    showSubject: showSubject.checked,
    showMedian: showMedian.checked,
    shapeRange: shapeRange.value,
    mapMetric: mapMetric.value,
    mapLayer,
    mapView: { ...mapView },
    cutoffs: [...cutoffs],
    segmentPriceCutoffs: [...segmentPriceCutoffs],
    compCount: requestedCompCount(),
    compWeights: compWeights.map((input) => input.valueAsNumber)
  };
}

function saveChartState() {
  writeProjectDraft();
}

function restoreChartState(state) {
  if (!state || state.importId !== importId) return;
  if (['trend', 'import', 'subject', 'shape', 'map', 'comps'].includes(state.view)) preferredView = state.view;
  if (Number.isInteger(state.compCount) && state.compCount >= 1 && state.compCount <= 30) compCount.value = state.compCount;
  compWeights.forEach((input, index) => {
    const points = state.compWeights?.[index];
    if (Number.isInteger(points) && points >= 0 && points <= 100) input.value = points;
  });
  segmentView = state.segment === true;
  if (['price', 'per-sf', 'lot', 'year', 'living', 'dom', 'original-list-ratio'].includes(state.mapMetric)) {
    mapMetric.value = state.mapMetric;
  }
  if (currentMap?.layers[state.mapLayer]) setMapLayer(state.mapLayer);
  const view = state.mapView;
  if (view && [view.x, view.y, view.width].every(Number.isFinite) && view.width >= minMapWidth && view.width <= mapWidth) {
    setMapView(view.x, view.y, view.width);
  }
  showSubject.checked = state.showSubject !== false;
  showMedian.checked = state.showMedian !== false;
  if (['central', 'full'].includes(state.shapeRange)) shapeRange.value = state.shapeRange;
  marketTab.setAttribute('aria-pressed', String(!segmentView));
  segmentTab.setAttribute('aria-pressed', String(segmentView));
  segmentOptions.hidden = !segmentView;
  if (['linear', 'polynomial', 'both'].includes(state.model)) model.value = state.model;
  if (['2', '3', '4', '5'].includes(state.degree)) degree.value = state.degree;
  if (['percent', 'dollars'].includes(state.unit)) unit.value = state.unit;
  document.querySelector('#degree-control').hidden = model.value === 'linear';
  if (!sales.length || !Array.isArray(state.cutoffs)) return;
  const restored = limits.map((limit, index) =>
    Number.isFinite(state.cutoffs[index]) && state.enabled?.[index] !== false ? state.cutoffs[index] : limit
  );
  for (let index = 0; index < limits.length; index += 2) {
    cutoffs[index] = limits[index];
    cutoffs[index + 1] = limits[index + 1];
    setCutoff(index + 1, restored[index + 1]);
    setCutoff(index, restored[index]);
  }
  for (let index = 2; index < limits.length; index += 2) {
    segmentPriceCutoffs[index] = limits[index];
    segmentPriceCutoffs[index + 1] = limits[index + 1];
    const saved = state.segmentPriceCutoffs;
    setCutoff(index + 1, Number.isFinite(saved?.[index + 1]) ? saved[index + 1] : cutoffs[index + 1], segmentPriceCutoffs);
    setCutoff(index, Number.isFinite(saved?.[index]) ? saved[index] : cutoffs[index], segmentPriceCutoffs);
  }
}

function readImportRecord(db, recordKey) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('imports').objectStore('imports').get(recordKey);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function resetBounds() {
  if (!sales.length) return;
  limits[0] = Math.min(...sales.map((point) => point.date)) / dayMs;
  limits[1] = Math.max(...sales.map((point) => point.date)) / dayMs;
  limits[2] = 0;
  limits[3] = Math.max(...sales.map((point) => point.price));
  limits[4] = 0;
  limits[5] = sales.reduce((max, point) => Math.max(max, pricePerSF(point) ?? 0), 0) || 1;
  cutoffs.splice(0, cutoffs.length, ...limits);
  segmentPriceCutoffs.splice(0, segmentPriceCutoffs.length, ...limits);
}

function setCutoff(index, value, ranges = cutoffs) {
  const lower = index & 1 ? ranges[index - 1] : limits[index];
  const upper = index & 1 ? limits[index] : ranges[index + 1];
  ranges[index] = Math.max(lower, Math.min(upper, value));
}

const sharedFilters = document.querySelector('#shared-filters');
const sharedFilterGrid = document.querySelector('#shared-filter-grid');
const sharedFilterToggle = document.querySelector('#shared-filter-toggle');
sharedFilterToggle.addEventListener('click', () => {
  const collapsed = sharedFilters.toggleAttribute('data-collapsed');
  sharedFilterToggle.setAttribute('aria-expanded', String(!collapsed));
  saveChartState();
});
const sharedFilterControls = [];
const sharedDateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const sharedPriceFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
});

function addSharedRange(parent, title, first, ranges, market = '') {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = title;
  const values = document.createElement('div');
  values.className = 'filter-values';
  const track = document.createElement('div');
  track.className = 'filter-track';
  group.append(legend, values, track);
  const names = first === 0 ? ['Start', 'End'] : ['Min', 'Max'];
  for (const [offset, name] of names.entries()) {
    const index = first + offset;
    const output = document.createElement('output');
    const input = document.createElement('input');
    input.type = 'range';
    input.step = first === 0 ? '1' : 'any';
    input.setAttribute('aria-label', [market, title, name].filter(Boolean).join(' '));
    values.append(output);
    track.append(input);
    sharedFilterControls.push({ input, output, index, ranges, track });
    input.oninput = () => {
      const value = input.valueAsNumber;
      setCutoff(index, first === 4 ? Math.round(value * 100) / 100 : Math.round(value), ranges);
      syncSharedFilterControls();
      scheduleDraw();
    };
  }
  parent.append(group);
}

addSharedRange(document.querySelector('#shared-date-column'), 'Sale date', 0, cutoffs);
for (const [title, ranges] of [
  ['Market Area', cutoffs],
  ['Competitive Segment', segmentPriceCutoffs]
]) {
  const group = document.createElement('div');
  group.className = 'filter-column';
  const heading = document.createElement('div');
  heading.className = 'filter-heading';
  const label = document.createElement('h3');
  label.textContent = title;
  heading.append(label);
  const fields = document.createElement('div');
  fields.className = 'filter-market';
  group.append(heading, fields);
  addSharedRange(fields, 'Sale Price', 2, ranges, title);
  addSharedRange(fields, 'Sale Price/SF', 4, ranges, title);
  sharedFilterGrid.append(group);
}

function syncSharedFilterControls() {
  for (const { input, output, index, ranges, track } of sharedFilterControls) {
    input.min = limits[index & ~1];
    input.max = limits[index | 1];
    input.value = ranges[index];
    const value = index < 2 ? sharedDateFormat.format(ranges[index] * dayMs) : sharedPriceFormat.format(ranges[index]);
    output.textContent = value;
    input.setAttribute('aria-valuetext', value);
    const first = index & ~1;
    const span = limits[first + 1] - limits[first];
    const percent = span ? ((ranges[index] - limits[first]) / span) * 100 : 0;
    track.style.setProperty(index % 2 ? '--high' : '--low', percent + '%');
    track.toggleAttribute('data-overlap', Math.abs(ranges[first + 1] - ranges[first]) <= span * 0.06);
  }
}

function scheduleDraw() {
  if (pendingDraw) return;
  pendingDraw = true;
  requestAnimationFrame(() => {
    pendingDraw = false;
    saveChartState();
    if (preferredView === 'trend') drawTrend();
    if (preferredView === 'shape') drawMarketShape();
    if (preferredView === 'map' || preferredView === 'comps') drawMarketMap();
  });
}

document.querySelector('#reset-trend').onclick = () => {
  resetBounds();
  syncSharedFilterControls();
  scheduleDraw();
};

const shapeTab = document.querySelector('#shape-tab');
const shapePanel = document.querySelector('#shape-panel');
const showSubject = document.querySelector('#shape-show-subject');
const showMedian = document.querySelector('#shape-show-median');
const shapeRange = document.querySelector('#shape-range');
showSubject.onchange = showMedian.onchange = shapeRange.onchange = () => {
  saveChartState();
  drawMarketShape();
};
shapeTab.onclick = () => selectPanel('shape');

function passesDateCutoffs(sale) {
  return sale.date >= cutoffs[0] * dayMs && sale.date <= cutoffs[1] * dayMs;
}

function drawHistogram(id, values, { label, unit: histUnit, subject }) {
  const svg = document.querySelector('#' + id + '-plot');
  const summary = document.querySelector('#' + id + '-summary');
  svg.replaceChildren();
  svg.toggleAttribute('hidden', !values.length);
  const full = new Intl.NumberFormat('en-US', {
    style: histUnit === 'SF' ? 'decimal' : 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  });
  const format = (value) => full.format(value) + (histUnit === 'SF' ? ' SF' : histUnit === '$/SF' ? '/SF' : '');
  const marker = showSubject.checked && Number.isFinite(subject) ? ' · Subject ' + format(subject) : '';
  if (!values.length) {
    summary.textContent = 'No usable sales for this distribution.' + marker;
    return;
  }
  const { step, counts, median, shown, boundary, log } = histogram(values, shapeRange.value === 'central', id === 'shape-lot');

  const short = new Intl.NumberFormat('en-US', {
    style: histUnit === 'SF' ? 'decimal' : 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2
  });
  const outside = values.length - shown;
  const count = shown.toLocaleString() + (outside ? ' of ' + values.length.toLocaleString() : '') + ' sales shown';
  summary.textContent =
    count +
    (outside ? ' · ' + outside.toLocaleString() + ' outside display' : '') +
    (log ? ' · Bins double in size' : ' · Bin width ' + format(step)) +
    ' · Median ' +
    format(median) +
    marker;
  function mark(tag, attributes, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, value] of Object.entries(attributes)) node.setAttribute(k, value);
    if (text !== undefined) node.textContent = text;
    svg.append(node);
    return node;
  }
  const colors = getChartColors(activeTheme);
  const low = boundary(0), high = boundary(counts.length);
  const x = (value) => 48 + 390 * (log ? Math.log2(value / low) / counts.length : (value - low) / (high - low));
  const width = 390 / counts.length;
  const peak = Math.max(...counts);
  const tick = Math.max(1, Math.ceil(peak / 4 / 5) * 5);
  const top = Math.ceil(peak / tick) * tick;
  for (let c = 0; c <= top; c += tick) {
    const y = 172 - (143 * c) / top;
    mark('line', { x1: 48, x2: 438, y1: y, y2: y, stroke: colors.grid });
    mark('text', { x: 41, y: y + 4, 'text-anchor': 'end' }, String(c));
  }
  counts.forEach((c, index) => {
    const height = (c / top) * 143;
    if (!c) return;
    const bar = mark('rect', {
      x: x(boundary(index)),
      y: 172 - height,
      width: Math.max(0.5, width - Math.min(2, width / 4)),
      height,
      rx: 1.5,
      fill: colors.bar
    });
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = format(boundary(index)) + '–' + format(boundary(index + 1)) + ': ' + c + ' sales';
    bar.append(title);
  });
  const labelEvery = Math.max(1, Math.ceil(counts.length / 4));
  for (let i = 0; i <= counts.length; i++) {
    if (i !== counts.length && (i % labelEvery || counts.length - i < labelEvery)) continue;
    mark('text', { x: x(boundary(i)), y: 193, 'text-anchor': 'middle' }, short.format(boundary(i)));
  }
  mark('text', { transform: 'translate(13 98) rotate(-90)', 'text-anchor': 'middle' }, 'Closed sales');
  mark('text', { x: 243, y: 214, 'text-anchor': 'middle' }, label + (log ? ' · logarithmic scale' : ''));
  function reference(value, title, color, y, dash = 'none') {
    const position = x(Math.max(low, Math.min(high, value)));
    const isOutside = value < low || value > high;
    if (isOutside) {
      const arrow = value < low ? '← ' + title : title + ' →';
      mark(
        'text',
        { x: position, y, 'text-anchor': value < low ? 'start' : 'end', style: 'fill:' + color + ';font-weight:700' },
        arrow
      );
      return;
    }
    mark('line', {
      x1: position,
      x2: position,
      y1: y + 3,
      y2: 172,
      stroke: color,
      'stroke-width': 2.5,
      'stroke-dasharray': dash,
      'data-reference': title
    });
    const anchor = position > 400 ? 'end' : position < 86 ? 'start' : 'middle';
    mark('text', { x: position, y, 'text-anchor': anchor, style: 'fill:' + color + ';font-weight:700' }, title);
  }
  if (showMedian.checked) reference(median, 'Median', colors.median, 16, '5 3');
  if (marker) reference(subject, 'Subject', colors.subject, showMedian.checked ? 29 : 16);
}

function drawMarketShape() {
  const market = sales.filter((sale) => passesDateCutoffs(sale) && sale.price >= cutoffs[2] && sale.price <= cutoffs[3]);
  const perSF = market.map(pricePerSF).filter((value) => value !== null);
  const living = market.map((sale) => sale.living).filter((value) => value !== null);
  const lot = market.map((sale) => sale.lot).filter((value) => value !== null);
  const subjectPrice = subjectNumber(subjectPriceInput.value);
  const subjectLiving = subjectNumber(livingInput.value);
  const subjectLot = subjectNumber(lotInput.value);
  document.querySelector('#shape-summary').textContent =
    market.length.toLocaleString() +
    ' of ' +
    sales.length.toLocaleString() +
    ' closed sales pass the Market Area date and price cutoffs.' +
    (shapeRange.value === 'central' ? ' Display trims about 2.5% from each tail; medians use all eligible sales.' : '');
  const missing = [
    [perSF, 'price per SF'],
    [living, 'living area'],
    [lot, 'lot size']
  ]
    .filter(([values]) => values.length < market.length)
    .map(([values, label]) => (market.length - values.length).toLocaleString() + ' from ' + label);
  document.querySelector('#shape-note').textContent = missing.length
    ? 'Sales omitted for missing or unusable measurements: ' + missing.join(' · ') + '.'
    : '';
  drawHistogram('shape-price', market.map((sale) => sale.price), { label: 'Sale price', unit: '$', subject: subjectPrice });
  drawHistogram('shape-per-sf', perSF, {
    label: 'Sale price per SF',
    unit: '$/SF',
    subject: subjectPrice && subjectLiving ? subjectPrice / subjectLiving : null
  });
  drawHistogram('shape-living', living, { label: 'Living area (SF)', unit: 'SF', subject: subjectLiving });
  drawHistogram('shape-lot', lot, { label: 'Lot size (SF)', unit: 'SF', subject: subjectLot });
}

const mapTab = document.querySelector('#map-tab');
const compTab = document.querySelector('#comp-tab');
const compControls = document.querySelector('#comp-controls');
const compPriorityNote = document.querySelector('#comp-priority-note');
const compResults = document.querySelector('#comp-results');
const compCount = document.querySelector('#comp-count');
const compWeights = ['distance', 'recency', 'living'].map((field) => document.querySelector('#comp-' + field));
const compWeightStatus = document.querySelector('#comp-weight-status');
const compMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
let compFrame = 0;
let compMappedSales = [];
let compSceneLayer;
const mapPanel = document.querySelector('#map-panel');
const mapToolbar = document.querySelector('#map-toolbar');
const mapMetric = document.querySelector('#map-metric');
let mapLayer = 'streets';
const mapLayerControl = document.querySelector('#map-layer-control');
const mapLayerTrigger = mapLayerControl.querySelector('summary');
const mapLayerOptions = mapLayerControl.querySelectorAll('[data-layer]');
const fitMapButton = document.querySelector('#map-fit');
let mappedPositions = [];
const mapSvg = document.querySelector('#sales-map');
const mapViewport = mapSvg.closest('.map-viewport');
const mapAssets = { extent: null, locations: Object.create(null) };
let mapView = { x: 0, y: 0, width: mapWidth, height: mapHeight };
let mapDrag = null;

const minMapWidth = mapWidth / 96;
let mapDetailFrame = 0;
let motionFrame = 0;
let motionTimer = 0;

function mapScreenPoint(clientX, clientY) {
  const bounds = mapSvg.getBoundingClientRect();
  const scale = Math.min(bounds.width / mapView.width, bounds.height / mapView.height);
  if (!scale) return null;
  const left = bounds.left + (bounds.width - mapView.width * scale) / 2;
  const top = bounds.top + (bounds.height - mapView.height * scale) / 2;
  return { x: mapView.x + (clientX - left) / scale, y: mapView.y + (clientY - top) / scale, scale };
}

function finishMapMotion() {
  clearTimeout(motionTimer);
  if (motionFrame) cancelAnimationFrame(motionFrame);
  motionFrame = 0;
  updateMapView();
  saveChartState();
}

function scheduleMapMotion() {
  if (!motionFrame) {
    motionFrame = requestAnimationFrame(() => {
      motionFrame = 0;
      updateMapView();
    });
  }
  clearTimeout(motionTimer);
  if (!mapDrag) motionTimer = setTimeout(finishMapMotion, 115);
}

function mapNode(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, value] of Object.entries(attributes)) node.setAttribute(k, value);
  return node;
}

function updateMapDetail() {
  const base = mapSvg.querySelector('#retrieved-base');
  if (!base || !currentMap) return;
  const { x, y, width, height } = mapView;
  const details = width <= mapWidth / 1.6;
  for (const group of base.children) {
    const layer = group.dataset.layer;
    const tiles = currentMap.layers[layer];
    const visible = new Map();
    tiles.forEach(([left, top, w, h, href], index) => {
      const intersects = left < x + width && left + w > x && top < y + height && top + h > y;
      if (layer === 'aerial' ? !intersects : index && (!details || !intersects)) return;
      visible.set(String(index), [left, top, w, h, href]);
    });
    for (const image of [...group.children]) {
      if (!visible.delete(image.dataset.tile)) image.remove();
    }
    for (const [tileKey, [left, top, w, h, href]] of visible) {
      group.append(
        mapNode('image', {
          x: left,
          y: top,
          width: w,
          height: h,
          href,
          'data-tile': tileKey,
          class: layer === 'aerial' ? 'aerial-tone' : layer === 'streets' ? 'streets-tone' : '',
          'pointer-events': 'none'
        })
      );
    }
  }
}

function scheduleMapDetail() {
  if (mapDetailFrame) return;
  mapDetailFrame = requestAnimationFrame(() => {
    mapDetailFrame = 0;
    updateMapDetail();
  });
}

mapTab.onclick = () => selectPanel('map');
compTab.onclick = () => selectPanel('comps');
function scheduleCompUpdate() {
  if (compFrame) return;
  compFrame = requestAnimationFrame(() => {
    compFrame = 0;
    saveChartState();
    if (preferredView === 'comps') drawCompResults();
  });
}
for (const input of [compCount, ...compWeights]) {
  input.addEventListener('input', scheduleCompUpdate);
}
compCount.addEventListener('change', () => {
  compCount.value = requestedCompCount();
  scheduleCompUpdate();
});

function setMapLayer(layer) {
  mapLayer = layer;
  for (const option of mapLayerOptions) {
    option.setAttribute('aria-pressed', String(option.dataset.layer === layer));
  }
}

for (const option of mapLayerOptions) {
  option.addEventListener('click', () => {
    mapLayerControl.open = false;
    mapLayerTrigger.focus({ preventScroll: true });
    if (option.dataset.layer === mapLayer) return;
    setMapLayer(option.dataset.layer);
    saveChartState();
    drawMarketMap();
  });
}
mapLayerControl.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !mapLayerControl.open) return;
  event.preventDefault();
  mapLayerControl.open = false;
  mapLayerTrigger.focus({ preventScroll: true });
});
document.addEventListener('pointerdown', (event) => {
  if (mapLayerControl.open && !mapLayerControl.contains(event.target)) mapLayerControl.open = false;
});
mapMetric.onchange = () => {
  saveChartState();
  drawMarketMap();
};

function updateMapView() {
  mapSvg.setAttribute('viewBox', Object.values(mapView).join(' '));
  const zoomSteps = Math.log2(mapWidth / mapView.width);
  const growth = Math.min(1.65, 1 + zoomSteps * 0.16);
  mapSvg.style.setProperty('--map-dot-scale', (growth * mapView.width) / mapWidth);
  mapSvg.style.setProperty('--map-halo-opacity', Math.max(0.32, Math.min(0.66, 0.32 + zoomSteps * 0.14)));
  for (const pin of mapSvg.querySelectorAll('[data-pin-point]')) sizeCompPin(pin);
  mapSvg.classList.toggle('can-pan', mapView.width < mapWidth);
  scheduleMapDetail();
}

function setMapView(x, y, width, moving = false) {
  const height = (width * mapHeight) / mapWidth;
  mapView = {
    x: Math.max(0, Math.min(mapWidth - width, x)),
    y: Math.max(0, Math.min(mapHeight - height, y)),
    width,
    height
  };
  if (moving) scheduleMapMotion();
  else updateMapView();
}

function zoomMap(factor, focusX = mapView.x + mapView.width / 2, focusY = mapView.y + mapView.height / 2) {
  const width = Math.max(minMapWidth, Math.min(mapWidth, mapView.width * factor));
  const ratio = width / mapView.width;
  setMapView(focusX - (focusX - mapView.x) * ratio, focusY - (focusY - mapView.y) * ratio, width, true);
}

function fitMappedSales() {
  if (!mappedPositions.length) return;
  const xs = mappedPositions.map((point) => point[0]), ys = mappedPositions.map((point) => point[1]);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const width = Math.min(
    mapWidth,
    Math.max(minMapWidth, (right - left) * 1.2, (((bottom - top) * mapWidth) / mapHeight) * 1.2)
  );
  const height = (width * mapHeight) / mapWidth;
  setMapView((left + right - width) / 2, (top + bottom - height) / 2, width);
  saveChartState();
}

fitMapButton.onclick = fitMappedSales;
mapSvg.addEventListener(
  'wheel',
  (event) => {
    const focus = mapScreenPoint(event.clientX, event.clientY);
    if (!focus || !event.deltaY) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
    const change = Math.max(-0.3, Math.min(0.3, delta * 0.002));
    zoomMap(Math.exp(change), focus.x, focus.y);
  },
  { passive: false }
);

mapSvg.addEventListener('dragstart', (event) => event.preventDefault());
mapSvg.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || mapView.width === mapWidth) return;
  event.preventDefault();
  const start = mapScreenPoint(event.clientX, event.clientY);
  if (!start) return;
  mapDrag = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, scale: start.scale, ...mapView };
  mapSvg.setPointerCapture(event.pointerId);
  mapSvg.classList.add('is-panning');
});
mapSvg.addEventListener('pointermove', (event) => {
  if (!mapDrag || event.pointerId !== mapDrag.pointer) return;
  setMapView(
    mapDrag.x + (mapDrag.startX - event.clientX) / mapDrag.scale,
    mapDrag.y + (mapDrag.startY - event.clientY) / mapDrag.scale,
    mapDrag.width,
    true
  );
});
mapSvg.addEventListener('lostpointercapture', () => {
  mapDrag = null;
  mapSvg.classList.remove('is-panning');
  finishMapMotion();
});

function projectLocation(point) {
  const { xmin, ymin, xmax, ymax } = mapAssets.extent;
  const [east, north] = mercator(point);
  return [((east - xmin) / (xmax - xmin)) * mapWidth, ((ymax - north) / (ymax - ymin)) * mapHeight];
}

function activeMapExtent() {
  if (currentMap?.extent) return currentMap.extent;
  const points = [];
  for (const sale of sales) {
    const loc = sale.location ?? projectGeocodes[addressKey(sale.address)];
    if (usablePoint(loc)) points.push(loc);
  }
  const subj = projectGeocodes[addressKey(subjectPostalAddress())];
  if (usablePoint(subj)) points.push(subj);
  return points.length ? extentFor(points) : null;
}

function compSubjectLocation(addrKey) {
  const point = projectGeocodes[addrKey];
  const extent = activeMapExtent();
  return extent && usablePoint(point) && insideExtent(point, extent) ? point : null;
}

function requestedCompCount() {
  return Math.min(30, Math.max(1, Math.round(compCount.valueAsNumber || 6)));
}

function sizeCompPin(pin) {
  const zoom = mapWidth / mapView.width;
  const scale = Math.min(1.9, 1.12 + Math.log2(zoom) * 0.12) / zoom;
  pin.setAttribute('transform', 'translate(' + pin.dataset.pinPoint + ') scale(' + scale + ')');
}

function drawCompPin(layer, point, label, color, textColor, description) {
  const chartColors = getChartColors(activeTheme);
  const pin = mapNode('g', { 'data-pin-point': point.join(' '), 'aria-label': description });
  const title = mapNode('title', {});
  title.textContent = description;
  pin.append(title);
  pin.append(
    mapNode('path', {
      d: 'M0 0 C-3-5-13-13-13-22 A13 13 0 1 1 13-22 C13-13 3-5 0 0Z',
      fill: color,
      stroke: chartColors.pinStroke,
      'stroke-width': 2
    })
  );
  const text = mapNode('text', {
    y: -22,
    fill: textColor,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    'font-family': 'Inter, system-ui, sans-serif',
    'font-size': 13,
    'font-weight': 700,
    'pointer-events': 'none'
  });
  text.textContent = label;
  pin.append(text);
  sizeCompPin(pin);
  layer.append(pin);
}

function compPriorityWeights() {
  const points = compWeights.map((input) => {
    const value = input.valueAsNumber;
    input.parentElement.querySelector('output').textContent = String(value);
    input.setAttribute('aria-valuetext', value + (value === 1 ? ' priority point' : ' priority points'));
    return value;
  });
  const total = points.reduce((sum, value) => sum + value, 0);
  const message = total ? '' : 'All three factors have equal priority at zero.';
  if (compWeightStatus.textContent !== message) compWeightStatus.textContent = message;
  return points.map((value) => (total ? value / total : 1 / points.length));
}

function buildCompSelection(mapped) {
  const weights = compPriorityWeights();
  const subjKey = addressKey(subjectPostalAddress());
  const living = subjectNumber(livingInput.value);
  const location = compSubjectLocation(subjKey);
  const candidates = location
    ? mapped.flatMap((item) => {
        const sameSubject = subjKey && addressKey(item.sale.address) === subjKey;
        if (sameSubject || (weights[2] > 0 && (!living || !item.sale.living))) return [];
        return [
          {
            ...item,
            distance: distanceInMiles(location, item.location),
            age: (cutoffs[1] * dayMs - item.sale.date) / dayMs,
            livingGap: living && item.sale.living ? Math.abs(item.sale.living - living) / living : 0
          }
        ];
      })
    : [];
  const ranked = rankCompCandidates(candidates, weights).slice(0, requestedCompCount());
  const table = compResults.querySelector('tbody');
  table.replaceChildren();
  compResults.hidden = !ranked.length;
  ranked.forEach(({ sale, distance, score }, index) => {
    const row = document.createElement('tr');
    const diff = living && sale.living ? (sale.living - living).toLocaleString('en-US', { signDisplay: 'exceptZero' }) + ' SF' : '—';
    for (const value of [
      index + 1,
      sale.street || 'Address unavailable',
      compMoney.format(sale.price),
      distance.toFixed(2) + ' mi',
      filterDate.format(sale.date),
      diff,
      Math.round(score)
    ]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    table.append(row);
  });
  const statusText = !location
    ? 'Use Find Address on the Subject tab, then retrieve a map if the subject is outside the current area.'
    : weights[2] > 0 && !living
      ? 'Enter the subject living area to include it in the score.'
      : ranked.length
        ? ranked.length + ' suggested comps from ' + candidates.length.toLocaleString() + ' eligible sales'
        : 'No eligible mapped sales match the current filters.';
  return { ranked, subjectPoint: location ? projectLocation(location) : null, status: statusText };
}

function drawMapBase() {
  const chartColors = getChartColors(activeTheme);
  mapSvg.replaceChildren(mapNode('rect', { width: mapWidth, height: mapHeight, fill: chartColors.mapCanvas }));
  if (!currentMap?.layers[mapLayer]) {
    const grid = mapNode('g', { stroke: chartColors.mapGrid, 'stroke-width': 1, 'pointer-events': 'none' });
    for (let x = 120; x < mapWidth; x += 120) grid.append(mapNode('line', { x1: x, x2: x, y1: 0, y2: mapHeight }));
    for (let y = 100; y < mapHeight; y += 100) grid.append(mapNode('line', { x1: 0, x2: mapWidth, y1: y, y2: y }));
    mapSvg.append(grid);
    return;
  }
  const base = mapNode('g', { id: 'retrieved-base', 'pointer-events': 'none' });
  base.append(mapNode('g', { 'data-layer': mapLayer }));
  if (mapLayer === 'aerial' && currentMap.layers.roads) base.append(mapNode('g', { 'data-layer': 'roads' }));
  mapSvg.append(base);
  updateMapDetail();
}

function drawCompResults() {
  const pins = mapSvg.querySelector('#comp-pins');
  if (!pins) return;
  const chartColors = getChartColors(activeTheme);
  const comp = buildCompSelection(compMappedSales);
  mappedPositions = comp.ranked.map((item) => item.position);
  if (comp.subjectPoint) mappedPositions.push(comp.subjectPoint);
  fitMapButton.disabled = !mappedPositions.length;
  document.querySelector('#map-summary').textContent = comp.status;
  pins.replaceChildren();
  comp.ranked.forEach((item, index) =>
    drawCompPin(
      pins,
      item.position,
      String(index + 1),
      chartColors.compPin,
      chartColors.compPinText,
      'Comparable ' + (index + 1) + ' · ' + item.sale.street
    )
  );
  if (comp.subjectPoint) {
    drawCompPin(pins, comp.subjectPoint, 'S', chartColors.subjectPin, chartColors.subjectPinText, 'Subject');
  }
}

function drawCompMap(mapped) {
  let dots = mapSvg.querySelector('#comp-background-sales');
  const chartColors = getChartColors(activeTheme);
  if (!dots || compSceneLayer !== mapLayer) {
    drawMapBase();
    compSceneLayer = mapLayer;
    dots = mapNode('g', { id: 'comp-background-sales', fill: chartColors.compBackgroundDot, opacity: 0.62, 'aria-hidden': 'true' });
    mapSvg.append(dots, mapNode('g', { id: 'comp-pins' }));
    mapSvg.setAttribute('aria-label', 'Map of filtered sales, the subject, and ranked comparable sales');
    updateMapView();
  }
  compMappedSales = mapped;
  dots.replaceChildren(
    ...mapped.map(({ position }) =>
      mapNode('circle', {
        cx: position[0],
        cy: position[1],
        r: 5.5,
        class: 'map-sale-dot'
      })
    )
  );
  drawCompResults();
}

function drawMarketMap() {
  const measures = {
    price: { label: 'Sale price', value: (sale) => sale.price, currency: true },
    'per-sf': { label: 'Sale price per SF', value: pricePerSF, currency: true, suffix: '/SF' },
    lot: { label: 'Lot size', value: (sale) => sale.lot, suffix: ' SF' },
    year: { label: 'Year built', value: (sale) => sale.year, year: true },
    living: { label: 'Living area', value: (sale) => sale.living, suffix: ' SF' },
    dom: { label: 'Days on market', value: (sale) => sale.dom, suffix: ' days' },
    'original-list-ratio': {
      label: 'Sale price / original list price',
      value: (sale) => (sale.originalListPrice > 0 ? (100 * sale.price) / sale.originalListPrice : null),
      suffix: '%',
      fractionDigits: 1
    }
  };
  const compMode = preferredView === 'comps';
  document.querySelector('#map-missing').hidden = Boolean(currentMap);
  compControls.hidden = !compMode;
  compPriorityNote.hidden = !compMode;
  mapMetric.closest('label').hidden = compMode;
  if (!compMode) compResults.hidden = true;
  const fitLabel = compMode ? 'Fit Subject and Comps' : 'Fit All Sales';
  fitMapButton.title = fitLabel;
  fitMapButton.setAttribute('aria-label', fitLabel);
  const selected = measures[mapMetric.value] || measures.price;
  const formatValue = (value) =>
    (selected.year
      ? String(value)
      : value.toLocaleString('en-US', {
          style: selected.currency ? 'currency' : 'decimal',
          currency: 'USD',
          maximumFractionDigits: selected.fractionDigits ?? 0
        })) + (selected.suffix || '');
  const market = sales.filter((sale) => passesDateCutoffs(sale) && sale.price >= cutoffs[2] && sale.price <= cutoffs[3]);
  const mapped = market.flatMap((sale) => {
    const location = Object.hasOwn(mapAssets.locations, sale.listing) ? mapAssets.locations[sale.listing] : null;
    return location ? [{ sale, location, position: projectLocation(location), value: selected.value(sale) }] : [];
  });
  const legend = document.querySelector('#map-legend');
  legend.hidden = compMode;
  if (compMode) {
    if (mapViewport.nextElementSibling !== mapToolbar) mapViewport.after(mapToolbar);
  } else if (mapToolbar.nextElementSibling !== legend) {
    legend.before(mapToolbar);
  }
  if (compMode) {
    drawCompMap(mapped);
    return;
  }
  mappedPositions = mapped.map((item) => item.position);
  fitMapButton.disabled = !mappedPositions.length;
  const values = mapped
    .map((item) => item.value)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const chartColors = getChartColors(activeTheme);
  const colors = chartColors.mapBands;
  const edges = [...new Set(values.length ? [0, 1, 2, 3, 4].map((index) => values[Math.floor(((values.length - 1) * index) / 5)]) : [])];
  legend.replaceChildren();
  function legendItem(color, text) {
    const item = document.createElement('span');
    item.className = 'map-legend-item';
    const chip = document.createElement('i');
    chip.style.backgroundColor = color;
    chip.style.color = color;
    item.append(chip, document.createTextNode(text));
    legend.append(item);
  }
  edges.forEach((edge, index) =>
    legendItem(colors[index], index + 1 < edges.length ? formatValue(edge) + '–<' + formatValue(edges[index + 1]) : formatValue(edge) + '+')
  );
  const missing = mapped.length - values.length;
  if (missing) legendItem(chartColors.mapMissing, 'No value');
  document.querySelector('#map-summary').textContent =
    mapped.length.toLocaleString() +
    ' of ' +
    market.length.toLocaleString() +
    ' filtered closed sales mapped · ' +
    (market.length - mapped.length).toLocaleString() +
    ' unplaced' +
    (missing ? ' · ' + missing.toLocaleString() + ' missing ' + selected.label.toLowerCase() : '');
  drawMapBase();
  mapSvg.setAttribute('aria-label', 'Map of filtered closed sales');
  const definitions = mapNode('defs', {});
  const halos = mapNode('g', { class: 'map-sale-halos', 'aria-hidden': 'true' });
  const haloColors = [...colors, chartColors.mapMissing];
  haloColors.forEach((color, index) => {
    const gradient = mapNode('radialGradient', { id: 'map-dot-halo-' + index });
    gradient.append(
      mapNode('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.8 }),
      mapNode('stop', { offset: '44%', 'stop-color': color, 'stop-opacity': 0.65 }),
      mapNode('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 })
    );
    definitions.append(gradient);
  });
  mapSvg.append(definitions, halos);
  for (const { sale, position, value } of mapped) {
    let band = edges.length - 1;
    while (band > 0 && value < edges[band]) band--;
    const haloBand = Number.isFinite(value) ? band : colors.length;
    const color = haloColors[haloBand];
    halos.append(
      mapNode('circle', {
        cx: position[0],
        cy: position[1],
        r: 12.4,
        class: 'map-sale-halo',
        fill: 'url(#map-dot-halo-' + haloBand + ')'
      })
    );
    const dot = mapNode('circle', { cx: position[0], cy: position[1], r: 5.5, class: 'map-sale-dot', fill: color });
    const tooltip = mapNode('title', {});
    tooltip.textContent = [
      sale.street || 'Street address unavailable',
      selected.label + ': ' + (Number.isFinite(value) ? formatValue(value) : 'Unavailable'),
      'Closed ' + filterDate.format(sale.date)
    ].join('\n');
    dot.append(tooltip);
    mapSvg.append(dot);
  }
  updateMapView();
}

const pageHelpButton = document.querySelector('#page-help');
const pageHelpDialog = document.querySelector('#page-help-dialog');
const pageHelpTitle = document.querySelector('#page-help-title');
const pageHelpTopics = document.querySelector('#page-help-topics');

const pageHelp = {
  import: {
    title: 'Import',
    topics: [
      ['Load sales', 'Use Choose File with any MLS CSV export (Status, Sale Date, and Sale Price are required; Living Area, Lot Size, Year Built, DOM, Original List Price, and Latitude/Longitude are optional), or click Load Sample Market to explore a synthetic demo immediately.'],
      ['Prepare the map', 'Retrieve Maps needs internet. It uses Latitude/Longitude from your CSV when available and downloads U.S. USGS Streets, NAIP Aerial, and Census road overlays. Open Saved Map loads a previously saved map offline.'],
      ['Save your work', 'Save Project bundles your CSV, subject, filters, and loaded map into one .market-project.json file so you can reopen it offline anytime.']
    ]
  },
  subject: {
    title: 'Subject',
    topics: [
      ['Define the competitive segment', 'Enter living area, lot size, or both. In Trends, use the Competitive Segment sliders to set asymmetric lower and upper bounds around each measurement.'],
      ['Locate the subject', 'Enter a street address and select Find Address. MarketsLab searches imported sales, public county GIS (where available), and OpenStreetMap Nominatim nationwide.'],
      ['Set a reference price', 'Use the optional reference price to place a subject marker on the Sale Price and Sale Price/SF distribution charts.']
    ]
  },
  trend: {
    title: 'Trends',
    topics: [
      ['Choose the sales', 'Market Area shows the broader set. Competitive Segment applies the subject’s living area and lot size ranges. Sale Date is shared, and each view keeps its own price and $/SF filters.'],
      ['Choose a fit', 'Linear fits a constant slope and monthly rate in %/mo or $/mo. Polynomial fits an order 2–5 curve. Both overlays linear and polynomial together.'],
      ['Verify the results', 'Verify Trends independently recomputes every regression with a separate algorithm (Householder reflections), reports R², and lists every included sale row.']
    ]
  },
  shape: {
    title: 'Shape',
    topics: [
      ['Compare distributions', 'The four histograms show the distribution of sale price, sale price per SF, living area, and lot size (with automatic logarithmic binning for heavily skewed lot sizes).'],
      ['Read the markers', 'Toggle Show Median and Show Subject to inspect where the subject sits in the market.'],
      ['Choose the display range', 'Central 95% trims extreme tails for readability while keeping medians calculated on all filtered sales. Full Range shows all tails.']
    ]
  },
  map: {
    title: 'Map',
    topics: [
      ['Prepare the map', 'Use Retrieve Maps on Import while online, or Open Saved Map / Open Project offline.'],
      ['Read the sales', 'Color closed sales by price, $/SF, lot size, year built, living area, DOM, or sale-to-original-list ratio in five quintile bands.'],
      ['Navigate', 'Drag to pan, scroll to zoom, and use the upper-right controls to toggle Streets vs. Aerial with streets or fit all visible sales.']
    ]
  },
  comps: {
    title: 'Comp Suggester',
    topics: [
      ['Start with a located subject', 'Use Find Address on Subject and load a map covering the subject and sales. Enter living area to include size similarity in ranking.'],
      ['Set the priorities', 'Choose how many comps to shortlist and weight Distance, Recency, and Living Area with the priority sliders.'],
      ['Review the shortlist', 'The S pin marks the subject and numbered pins correspond to the ranked table below the map.']
    ]
  }
};

pageHelpButton.onclick = () => {
  const { title, topics } = pageHelp[preferredView] ?? pageHelp.import;
  pageHelpTitle.textContent = title + ' Help';
  pageHelpTopics.replaceChildren();
  for (const [topic, description] of topics) {
    const heading = document.createElement('dt');
    heading.textContent = topic;
    const detail = document.createElement('dd');
    detail.textContent = description;
    pageHelpTopics.append(heading, detail);
  }
  pageHelpDialog.showModal();
};

const walkthrough = document.querySelector('#tool-walkthrough');
const walkthroughTitle = document.querySelector('#walkthrough-step-title');
const walkthroughProgress = document.querySelector('#walkthrough-progress');
const walkthroughActions = document.querySelector('#walkthrough-actions');
const walkthroughStatus = document.querySelector('#walkthrough-status');
const walkthroughBack = document.querySelector('#walkthrough-back');
const walkthroughNext = document.querySelector('#walkthrough-next');
const walkthroughGo = document.querySelector('#walkthrough-go');
const walkthroughSteps = [
  {
    title: 'Import your sales (or load the sample)',
    tab: importTab,
    actions: [
      'Click Load Sample Market to try MarketsLab immediately, or select Choose File to import your own MLS CSV.',
      'Check the sale date range, status breakdown, and data warnings. Trends analyze closed MLS sales with a valid date and price.'
    ]
  },
  {
    title: 'Enter the subject property',
    tab: subjectTab,
    actions: [
      'Enter living area and lot size to define the competitive segment, plus an optional reference price for Shape markers.',
      'Enter a street address, select Find Address, and choose the match to store its map coordinates.'
    ]
  },
  {
    title: 'Filter and verify market trends',
    tab: trendTab,
    actions: [
      'Compare Market Area and Competitive Segment using the shared Sale Date slider and per-view price sliders.',
      'Switch between Linear, Polynomial, and Both, then open Verify Trends to inspect the exact rows, R², and independent fit.'
    ]
  },
  {
    title: 'Review the shape of the market',
    tab: shapeTab,
    actions: [
      'Inspect the distributions of sale price, price per SF, living area, and lot size.',
      'Toggle Median and Subject markers, and compare Central 95% with Full Range.'
    ]
  },
  {
    title: 'Explore the market map',
    tab: mapTab,
    actions: [
      'Color closed sales by price, $/SF, size, age, DOM, or sale/list ratio.',
      'Drag to pan, scroll to zoom, and toggle between USGS Streets and Aerial with streets.'
    ]
  },
  {
    title: 'Review ranked comparable candidates',
    tab: compTab,
    actions: [
      'Adjust Distance, Recency, and Living Area priority points to see the map pins and shortlist update live.',
      'Review distance, closing date, and living area differences before choosing comps.'
    ]
  },
  {
    title: 'Save and reopen your project offline',
    tab: importTab,
    actions: [
      'Give your project a name and select Save Project to bundle your CSV, subject, filters, and offline map in one JSON file.',
      'Use Open Project later to resume offline in any modern browser.'
    ]
  }
];
let walkthroughStep = 0;

function goToWalkthroughTab() {
  const { tab } = walkthroughSteps[walkthroughStep];
  if (tab.disabled) {
    walkthroughStatus.textContent = 'Import a CSV or click Load Sample Market to open ' + tab.textContent.trim() + '.';
    return;
  }
  walkthroughStatus.textContent = '';
  tab.click();
}

function showWalkthroughStep() {
  const step = walkthroughSteps[walkthroughStep];
  walkthroughProgress.textContent = 'Step ' + (walkthroughStep + 1) + ' of ' + walkthroughSteps.length;
  walkthroughTitle.textContent = step.title;
  walkthroughActions.replaceChildren();
  for (const description of step.actions) {
    const action = document.createElement('li');
    action.textContent = description;
    walkthroughActions.append(action);
  }
  walkthroughBack.disabled = walkthroughStep === 0;
  walkthroughNext.textContent = walkthroughStep === walkthroughSteps.length - 1 ? 'Finish' : 'Next';
  walkthroughGo.textContent = 'Open ' + step.tab.textContent.trim();
  goToWalkthroughTab();
  walkthroughTitle.focus({ preventScroll: true });
}

function closeWalkthrough() {
  walkthrough.hidden = true;
  pageHelpButton.focus();
}

document.querySelector('#start-walkthrough').onclick = () => {
  pageHelpDialog.close();
  if (walkthrough.hidden) walkthroughStep = 0;
  walkthrough.hidden = false;
  showWalkthroughStep();
};
document.querySelector('#walkthrough-close').onclick = closeWalkthrough;
walkthroughBack.onclick = () => {
  walkthroughStep--;
  showWalkthroughStep();
};
walkthroughNext.onclick = () => {
  if (walkthroughStep === walkthroughSteps.length - 1) {
    closeWalkthrough();
    return;
  }
  walkthroughStep++;
  showWalkthroughStep();
};
walkthroughGo.onclick = goToWalkthroughTab;

function selectPanel(view) {
  preferredView = view;
  pageHelpButton.setAttribute('aria-label', 'Help for ' + (pageHelp[view] ?? pageHelp.import).title);
  mapLayerControl.open = false;
  const hasMap = view === 'map' || view === 'comps';
  sharedFilters.hidden = !sales.length || !['trend', 'shape', 'map', 'comps'].includes(view);
  if (!sharedFilters.hidden) syncSharedFilterControls();
  saveChartState();
  trendPanel.hidden = view !== 'trend';
  shapePanel.hidden = view !== 'shape';
  mapPanel.hidden = !hasMap;
  mapPanel.setAttribute('aria-labelledby', view === 'comps' ? 'comp-tab' : 'map-tab');
  importPanel.hidden = view !== 'import';
  subjectPanel.hidden = view !== 'subject';
  trendTab.setAttribute('aria-pressed', String(view === 'trend'));
  importTab.setAttribute('aria-pressed', String(view === 'import'));
  subjectTab.setAttribute('aria-pressed', String(view === 'subject'));
  shapeTab.setAttribute('aria-pressed', String(view === 'shape'));
  if (view === 'trend') drawTrend();
  if (view === 'shape') drawMarketShape();
  mapTab.setAttribute('aria-pressed', String(view === 'map'));
  compTab.setAttribute('aria-pressed', String(view === 'comps'));
  if (hasMap) {
    drawMarketMap();
    if (mapView.width === mapWidth && mappedPositions.length > 1) fitMappedSales();
  }
}

trendTab.onclick = () => selectPanel('trend');
importTab.onclick = () => selectPanel('import');
subjectTab.onclick = () => selectPanel('subject');
unit.onchange = degree.onchange = () => {
  saveChartState();
  drawTrend();
};
model.onchange = () => {
  document.querySelector('#degree-control').hidden = model.value === 'linear';
  saveChartState();
  drawTrend();
};

function trendSelection(competitive = segmentView, market = sales.filter(passesDateCutoffs)) {
  const criteria = subjectCriteria();
  const needsSubject = competitive && !criteria.length;
  const eligible = competitive && !needsSubject ? market.filter((sale) => inCompetitiveSegment(sale, criteria)) : market;
  return { criteria, needsSubject, eligible, ranges: competitive ? segmentPriceCutoffs : cutoffs };
}

function drawTrend() {
  const { criteria, needsSubject, eligible, ranges } = trendSelection();
  marketTab.setAttribute('aria-pressed', String(!segmentView));
  segmentTab.setAttribute('aria-pressed', String(segmentView));
  segmentOptions.hidden = !segmentView;
  segmentMessage.hidden = !needsSubject;
  const format = (number) => number.toLocaleString('en-US', { maximumFractionDigits: 1 });
  for (const { field, selectedRange } of segmentRanges) {
    const range = criteria.find((item) => item.field === field);
    if (!range) {
      selectedRange.textContent = '';
      continue;
    }
    const { value, low, high } = range;
    selectedRange.textContent = format(value + (value * low) / 100) + '–' + format(value + (value * high) / 100) + ' SF';
  }
  function render(svg, title, summary, caption, perSF) {
    const heading = (segmentView ? 'Competitive Segment' : 'Market Area') + ' · ' + (perSF ? 'Sale Price/SF' : 'Sale Price');
    document.querySelector(title).textContent = heading;
    svg.setAttribute('aria-label', heading + ' by sale date');
    drawTrendChart(svg, document.querySelector(summary), document.querySelector(caption), eligible, perSF, needsSubject, ranges);
  }
  render(plot, '#trend-primary-title', '#trend-summary', '#trend-caption', false);
  render(secondaryPlot, '#trend-secondary-title', '#trend-secondary-summary', '#trend-secondary-caption', true);
}

function trendMeasure(eligible, ranges, perSF) {
  const lowIndex = perSF ? 4 : 2;
  const highIndex = lowIndex + 1;
  const lowPrice = ranges[lowIndex], highPrice = ranges[highIndex];
  const measured = perSF
    ? eligible.flatMap((sale) => {
        const value = pricePerSF(sale);
        return value === null ? [] : [{ ...sale, totalPrice: sale.price, price: value }];
      })
    : eligible;
  const points = measured.filter((sale) => sale.price >= lowPrice && sale.price <= highPrice);
  return { points, lowPrice, highPrice, measuredCount: measured.length };
}

function drawTrendChart(targetPlot, summary, caption, eligible, perSF, needsSubject, ranges) {
  targetPlot.replaceChildren();
  caption.textContent = '';
  const saleCount = summary.parentElement.querySelector('.trend-sale-count');
  saleCount.textContent = '';
  if (needsSubject) {
    targetPlot.setAttribute('hidden', '');
    summary.textContent = 'Enter subject living area or lot size to display this chart.';
    return;
  }
  const chartColors = getChartColors(activeTheme);
  const [firstDay, lastDay] = cutoffs;
  const { points, lowPrice, highPrice, measuredCount } = trendMeasure(eligible, ranges, perSF);
  const order = Number(degree.value);
  const models = [];
  if (model.value !== 'polynomial') {
    models.push({
      label: 'Linear',
      order: 1,
      color: chartColors.linear,
      stroke: chartColors.linearStroke,
      fit: points.length >= 2 ? fitSales(points) : null
    });
  }
  if (model.value !== 'linear') {
    models.push({
      label: 'Polynomial (' + order + ')',
      order,
      color: chartColors.polynomial,
      stroke: chartColors.polynomialStroke,
      dash: '7 4',
      fit: fitPolynomial(points, order)
    });
  }
  saleCount.textContent = points.length.toLocaleString() + ' closed sales';
  targetPlot.toggleAttribute('hidden', !sales.length);
  if (!sales.length) {
    summary.textContent = 'No closed sales are available.';
    return;
  }
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  summary.textContent = points.length ? '' : 'No sales match these filters.';
  const notes = [];
  for (const series of models) {
    const label = document.createElement('span');
    label.className = 'fit-result';
    label.style.color = series.color;
    const fit = series.fit;
    if (!fit) {
      label.textContent = series.label + ' needs ' + (series.order + 1) + ' distinct dates';
    } else if (series.order > 1) {
      label.textContent = series.label;
    } else {
      const months = (fit.last - fit.first) / ((dayMs * 365.2425) / 12);
      const monthly = fit.change / months;
      const sign = monthly < 0 ? '−' : '+';
      const value =
        unit.value === 'dollars'
          ? sign + currency.format(Math.abs(monthly))
          : fit.start > 0
            ? sign + ((Math.abs(monthly) / fit.start) * 100).toFixed(2) + '%'
            : '';
      label.textContent =
        series.label + ' ' + (value ? value + (perSF && unit.value === 'dollars' ? '/SF' : '') + '/mo' : 'percentage unavailable');
      if (unit.value === 'percent' && fit.start > 0) {
        notes.push(series.label + ' baseline: ' + currency.format(fit.start) + (perSF ? '/SF' : '') + ' on ' + filterDate.format(fit.first) + '.');
      }
    }
    summary.append(label);
  }
  if (perSF && eligible.length > measuredCount) notes.push(eligible.length - measuredCount + ' sales lack usable living area.');
  notes.push('Range: ' + currency.format(lowPrice) + '–' + currency.format(highPrice) + (perSF ? ' per SF.' : '.'));
  caption.textContent = [...notes, 'Sold Off MLS is excluded.'].join(' ');
  const chartFirst = firstDay * dayMs;
  const chartLast = Math.max(lastDay * dayMs, chartFirst + dayMs);
  const min = lowPrice;
  const max = Math.max(highPrice, min + 1);
  const { step: tickStep } = priceScale(max - min);
  const x = (date) => 94 + ((date - chartFirst) / (chartLast - chartFirst)) * 770;
  const y = (price) => 304 - ((price - min) / (max - min)) * 280;
  function mark(tag, attrs, label) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, value] of Object.entries(attrs)) node.setAttribute(k, value);
    if (label) node.textContent = label;
    targetPlot.append(node);
    return node;
  }
  const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
  const firstTick = Math.ceil(min / tickStep);
  const lastTick = Math.floor(max / tickStep);
  for (let i = firstTick; i <= lastTick; i++) {
    const price = i * tickStep;
    const level = y(price);
    mark('line', { x1: 94, x2: 864, y1: level, y2: level, stroke: chartColors.grid });
    mark('text', { x: 83, y: level + 4, 'text-anchor': 'end' }, compact.format(price));
  }
  const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  for (let i = 0; i <= 4; i++) {
    const date = chartFirst + ((chartLast - chartFirst) * i) / 4;
    mark('text', { x: x(date), y: 326, 'text-anchor': 'middle' }, dateLabel.format(date));
  }
  for (const point of points) {
    const dot = mark('circle', { cx: x(point.date), cy: y(point.price), r: 3.3, fill: chartColors.dot, opacity: chartColors.dotOpacity });
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    const price = perSF ? currency.format(point.price) + '/SF · ' + currency.format(point.totalPrice) : currency.format(point.price);
    title.textContent = [point.street || 'Street address unavailable', price, 'Closed ' + filterDate.format(point.date)].join('\n');
    dot.append(title);
  }
  const clipId = targetPlot.id + '-fit-clip';
  const clip = mark('clipPath', { id: clipId });
  clip.append(mark('rect', { x: 94, y: 24, width: 770, height: 280 }));
  for (const series of models) {
    const fit = series.fit;
    if (!fit) continue;
    const sampleCount = fit.predict ? 161 : 2;
    const coordinates = Array.from({ length: sampleCount }, (_, index) => {
      const fraction = index / (sampleCount - 1);
      const date = fit.first + (fit.last - fit.first) * fraction;
      const price = fit.predict ? fit.predict(date) : fit.start + fit.change * fraction;
      return x(date) + ',' + y(price);
    });
    mark('polyline', {
      points: coordinates.join(' '),
      fill: 'none',
      stroke: series.stroke || series.color,
      'stroke-width': 3,
      'stroke-dasharray': series.dash || 'none',
      'clip-path': 'url(#' + clipId + ')',
      'pointer-events': 'none'
    });
  }
  mark('text', { x: 479, y: 348, 'text-anchor': 'middle' }, 'Sale date');
  mark('text', { transform: 'translate(17 164) rotate(-90)', 'text-anchor': 'middle' }, perSF ? 'Sale price per SF' : 'Sale price');
}

const verificationDialog = document.querySelector('#trend-verification');
const verificationMarkets = verificationDialog.querySelector('#verification-markets');
const verificationMarketButtons = [...verificationMarkets.querySelectorAll('[data-verification-market]')];
const verificationMeasureButtons = [...verificationDialog.querySelectorAll('[data-verification-measure]')];
const verificationCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const verificationPercent = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const verificationCompact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
let verificationSnapshot = null;

function drawVerificationScatter(svg, rows, models) {
  svg.replaceChildren();
  if (!rows.length) return;
  const span = Math.max(1, rows.at(-1).days);
  const series = models
    .filter((m) => m.fit)
    .map((m) => ({
      ...m,
      values: Array.from({ length: m.order === 1 ? 2 : 81 }, (_, index) => {
        const days = (rows.at(-1).days * index) / (m.order === 1 ? 1 : 80);
        return { days, price: m.fit.predict(days) };
      })
    }));
  let min = Infinity, max = -Infinity;
  for (const { price } of rows.concat(...series.map((m) => m.values))) {
    min = Math.min(min, price);
    max = Math.max(max, price);
  }
  const pad = Math.max((max - min) * 0.07, 0.01);
  min -= pad;
  max += pad;
  const x = (days) => 76 + (days / span) * 625;
  const y = (price) => 204 - ((price - min) / (max - min)) * 185;
  function mark(tag, attributes, label) {
    const element = mapNode(tag, attributes);
    if (label !== undefined) element.textContent = label;
    svg.append(element);
    return element;
  }
  const chartColors = getChartColors(activeTheme);
  for (let i = 0; i <= 4; i++) {
    const price = min + ((max - min) * i) / 4;
    const level = y(price);
    mark('line', { x1: 76, x2: 701, y1: level, y2: level, stroke: chartColors.grid });
    mark('text', { x: 66, y: level + 4, 'text-anchor': 'end' }, verificationCompact.format(price));
  }
  for (const days of new Set(Array.from({ length: 5 }, (_, index) => Math.round((span * index) / 4)))) {
    mark('text', { x: x(days), y: 224, 'text-anchor': 'middle' }, days.toLocaleString('en-US'));
  }
  mark('path', { d: 'M76 19V204H701', fill: 'none', stroke: chartColors.axis });
  mark('text', { x: 388, y: 245, 'text-anchor': 'middle' }, 'Days since first included sale');
  for (const row of rows) {
    const point = mark('circle', { cx: x(row.days), cy: y(row.price), r: 2.8, fill: chartColors.dot, opacity: chartColors.dotOpacity });
    const title = mapNode('title', {});
    title.textContent = filterDate.format(row.date) + ' · ' + verificationCurrency.format(row.price);
    point.append(title);
  }
  for (const m of series) {
    mark('polyline', {
      points: m.values.map((row) => x(row.days) + ',' + y(row.price)).join(' '),
      fill: 'none',
      stroke: m.color,
      'stroke-width': 3,
      'stroke-dasharray': m.order === 1 ? 'none' : '7 4'
    });
  }
}

function renderTrendVerification() {
  const { markets, marketIndex, measureIndex, models, dateRange } = verificationSnapshot;
  const { market, criteria, measures } = markets[marketIndex];
  const { rows, lowPrice, highPrice } = measures[measureIndex];
  const label = measureIndex ? 'Sale Price/SF' : 'Sale Price';
  verificationMarkets.hidden = markets.length < 2;
  verificationMarketButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === marketIndex)));
  verificationMeasureButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === measureIndex)));
  verificationDialog.querySelector('#trend-verification-title').textContent = market + ' · Trend Verification';
  const filters = [dateRange, label + ' ' + verificationCurrency.format(lowPrice) + '–' + verificationCurrency.format(highPrice)];
  for (const { field, value, low, high } of criteria) {
    const area = (number) => number.toLocaleString('en-US', { maximumFractionDigits: 2 });
    filters.push(
      (field === 'living' ? 'Living area ' : 'Lot size ') + area(value * (1 + low / 100)) + '–' + area(value * (1 + high / 100)) + ' SF'
    );
  }
  verificationDialog.querySelector('#verification-filters').textContent = filters.join(' · ');
  const empty = verificationDialog.querySelector('#verification-empty');
  empty.hidden = rows.length > 0;
  empty.textContent = 'No closed sales match these filters.';
  const results = verificationDialog.querySelector('#verification-results');
  results.hidden = !rows.length;
  const svg = results.querySelector('svg');
  const summary = results.querySelector('#verification-summary');
  const tbody = results.querySelector('tbody');
  summary.replaceChildren();
  tbody.replaceChildren();
  svg.replaceChildren();
  if (!rows.length) return;
  results.querySelector('#verification-measure').textContent = label;
  results.querySelector('#verification-count').textContent = rows.length.toLocaleString('en-US') + ' closed sales';
  results.querySelector('#verification-value-heading').textContent = label;
  const chartColors = getChartColors(activeTheme);
  const fitted = models.map((m) => ({
    ...m,
    color: m.order === 1 ? chartColors.linear : chartColors.polynomial,
    fit: verificationFit(rows, m.order)
  }));
  drawVerificationScatter(svg, rows, fitted);
  for (const m of fitted) {
    const group = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = m.label;
    title.style.color = m.color;
    group.append(title);
    if (!m.fit) {
      const notice = document.createElement('p');
      notice.textContent = 'Needs ' + (m.order + 1) + ' distinct sale dates.';
      group.append(notice);
    } else {
      const fit = m.fit;
      const metrics = document.createElement('dl');
      const values = [['Fitted starting value', verificationCurrency.format(fit.start)]];
      if (m.order === 1) {
        values.push(
          ['Daily slope', verificationCurrency.format(fit.daily)],
          ['Monthly change ($)', verificationCurrency.format(fit.monthly)],
          ['Monthly change (%)', fit.start > 0 ? verificationPercent.format(fit.monthly / fit.start) : '—']
        );
      }
      values.push(['R²', fit.rSquared === null ? '—' : fit.rSquared.toFixed(4)]);
      for (const [metricKey, value] of values) {
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = metricKey;
        detail.textContent = value;
        if (metricKey === 'Monthly change (%)') detail.className = 'verification-rate';
        metrics.append(term, detail);
      }
      group.append(metrics);
    }
    summary.append(group);
  }
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const value of [filterDate.format(row.date), row.days.toLocaleString('en-US'), verificationCurrency.format(row.price)]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    fragment.append(tr);
  }
  tbody.append(fragment);
}

function openTrendVerification() {
  const chartColors = getChartColors(activeTheme);
  const models = [];
  if (model.value !== 'polynomial') models.push({ label: 'Linear', order: 1, color: chartColors.linear });
  if (model.value !== 'linear') models.push({ label: 'Polynomial (' + degree.value + ')', order: Number(degree.value), color: chartColors.polynomial });
  const datedSales = sales.filter(passesDateCutoffs);
  const markets = [];
  for (const competitive of [false, true]) {
    const { criteria, needsSubject, eligible, ranges } = trendSelection(competitive, datedSales);
    if (needsSubject) continue;
    const measures = [false, true].map((perSF) => {
      const { points, lowPrice, highPrice } = trendMeasure(eligible, ranges, perSF);
      const sorted = points.map(({ date, price }) => ({ date, price })).sort((a, b) => a.date - b.date);
      const startDate = sorted[0]?.date;
      const rows = sorted.map((row) => ({ ...row, days: (row.date - startDate) / dayMs }));
      return { rows, lowPrice, highPrice };
    });
    markets.push({ market: competitive ? 'Competitive Segment' : 'Market Area', criteria: competitive ? criteria : [], measures });
  }
  verificationSnapshot = {
    markets,
    models,
    marketIndex: segmentView && markets.length > 1 ? 1 : 0,
    measureIndex: 0,
    dateRange: cutoffs
      .slice(0, 2)
      .map((day) => filterDate.format(day * dayMs))
      .join('–')
  };
  renderTrendVerification();
  verificationDialog.showModal();
}

document.querySelector('#verify-trends').onclick = openTrendVerification;
verificationMarketButtons.forEach((button, index) => {
  button.onclick = () => {
    verificationSnapshot.marketIndex = index;
    renderTrendVerification();
  };
});
verificationMeasureButtons.forEach((button, index) => {
  button.onclick = () => {
    verificationSnapshot.measureIndex = index;
    renderTrendVerification();
  };
});
verificationDialog.addEventListener('close', () => {
  if (!verificationDialog.open) verificationSnapshot = null;
});

function displayImportDate(isoDate) {
  const [year, month, day] = isoDate.split('-');
  return month + '/' + day + '/' + year;
}

function showReport(result) {
  sales = result.closedSales;
  resetBounds();
  trendTab.disabled = false;
  shapeTab.disabled = false;
  mapTab.disabled = false;
  compTab.disabled = false;
  const details = document.querySelector('#report');
  details.replaceChildren();
  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }
  const { count, statuses, dates, warnings } = result;
  const metrics = add(details, 'div', '', 'metrics');
  for (const [label, value, className] of [
    ['Listing records', count.toLocaleString()],
    ['Status groups', statuses.size.toLocaleString()],
    ['Sale date range', dates.length ? displayImportDate(dates[0]) + ' to ' + displayImportDate(dates.at(-1)) : 'No usable dates', 'selling-date-range']
  ]) {
    const card = add(metrics, 'div', '', 'metric');
    add(card, 'span', label);
    add(card, 'strong', value, className);
  }
  if (warnings.length) {
    add(details, 'h3', 'Items to review');
    warnings.forEach(([total, message]) => add(details, 'p', total + ' ' + message + '.', 'warning'));
  }
  add(details, 'h3', 'Listings by status');
  const breakdown = add(details, 'ul', '', 'breakdown');
  const ranked = [...statuses].sort((a, b) => b[1] - a[1]);
  for (const [label, total] of ranked) {
    const row = add(breakdown, 'li');
    add(row, 'span', label);
    const bar = add(row, 'progress', '', 'bar');
    bar.max = ranked[0][1];
    bar.value = total;
    bar.setAttribute('aria-hidden', 'true');
    add(row, 'span', total.toLocaleString(), 'total');
  }
}

const mapRetrieve = document.querySelector('#retrieve-maps');
const mapOpen = document.querySelector('#open-map-file');
const mapFile = document.querySelector('#map-file');
const mapSave = document.querySelector('#save-map-file');
const mapStatus = document.querySelector('#map-file-status');
const mapProgress = document.querySelector('#map-progress');
const blankExtent = { xmin: 0, ymin: 0, xmax: 1440, ymax: 900 };
let currentMap = null;

const baseSources = {
  streets: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export',
  roads: 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/export'
};

async function countyMatches(source, zips, needed) {
  const relevantZips = zips.filter((zip) => source.zipPrefixes.some((p) => zip.startsWith(p)));
  const matches = new Map();
  if (!relevantZips.length) return matches;
  for (let group = 0; group < relevantZips.length; group += 8) {
    const prefix = source.name === 'Napa' ? '% ' : '';
    const where = relevantZips
      .slice(group, group + 8)
      .map((zip) => source.zipField + " LIKE '" + prefix + zip + "%'")
      .join(' OR ');
    const pageSize = source.name === 'Napa' ? 1000 : 2000;
    for (let offset = 0; ; offset += pageSize) {
      const query = new URLSearchParams({
        f: 'json',
        where,
        orderByFields: source.order,
        outFields: source.fields,
        outSR: '4326',
        returnGeometry: 'true',
        resultOffset: String(offset),
        resultRecordCount: String(pageSize)
      });
      const response = await fetch(source.url + '?' + query, { signal: createTimeoutSignal(null, 30000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!Array.isArray(data.features)) throw new Error(data.error?.message || 'No address results');
      for (const feature of data.features) {
        const [street, zip] = source.address(feature.attributes);
        let addrKey = addressKey(street, zip);
        const unitNum = String(feature.attributes.Unit ?? '').trim();
        if (unitNum && !addrKey.includes('#') && !addrKey.endsWith('#' + streetKey(unitNum))) {
          addrKey = addressKey(street + ' #' + unitNum, zip);
        }
        if (needed.has(addrKey)) putMatch(matches, addrKey, [feature.geometry?.x, feature.geometry?.y]);
      }
      if (!data.exceededTransferLimit && data.features.length < pageSize) break;
      if (!data.features.length) throw new Error('Incomplete address results');
    }
  }
  return matches;
}

function encodeImage(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function retrieveTile(layer, extent, x, y, width, height, pixels) {
  const dx = (extent.xmax - extent.xmin) / mapWidth;
  const dy = (extent.ymax - extent.ymin) / mapHeight;
  const bounds = [extent.xmin + x * dx, extent.ymax - (y + height) * dy, extent.xmin + (x + width) * dx, extent.ymax - y * dy];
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
  const response = await fetch(baseSources[layer] + '?' + query, { signal: createTimeoutSignal(null, 45000) });
  if (!response.ok) throw new Error(layer + ' returned HTTP ' + response.status);
  const blob = await response.blob();
  if (!/^image\/(jpeg|png)$/i.test(blob.type) || !blob.size) throw new Error(layer + ' did not return an image');
  return [x, y, width, height, await encodeImage(blob)];
}

async function retrieveAerialTiles(extent) {
  const world = 40075016.68557849;
  let zoom = 16;
  let span, left, right, top, bottom;
  do {
    span = world / 2 ** zoom;
    left = Math.floor((extent.xmin + world / 2) / span);
    right = Math.ceil((extent.xmax + world / 2) / span) - 1;
    top = Math.floor((world / 2 - extent.ymax) / span);
    bottom = Math.ceil((world / 2 - extent.ymin) / span) - 1;
    if ((right - left + 1) * (bottom - top + 1) <= 64) break;
    zoom--;
  } while (zoom >= 0);
  const dx = mapWidth / (extent.xmax - extent.xmin);
  const dy = mapHeight / (extent.ymax - extent.ymin);
  const tiles = [];
  const jobs = [];
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) jobs.push([row, col]);
  }
  const limit = 2 ** zoom;
  const source = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/';
  for (let start = 0; start < jobs.length; start += 8) {
    const results = await Promise.allSettled(
      jobs.slice(start, start + 8).map(async ([row, col]) => {
        const wrappedCol = ((col % limit) + limit) % limit;
        const response = await fetch(source + [zoom, row, wrappedCol].join('/'), { signal: createTimeoutSignal(null, 18000) });
        if (!response.ok) throw new Error('Aerial tile returned HTTP ' + response.status);
        const blob = await response.blob();
        if (!/^image\/(jpeg|png)$/i.test(blob.type) || !blob.size) throw new Error('Aerial tile was not an image');
        return [
          (col * span - world / 2 - extent.xmin) * dx,
          (extent.ymax - world / 2 + row * span) * dy,
          span * dx,
          span * dy,
          await encodeImage(blob)
        ];
      })
    );
    for (const result of results) if (result.status === 'fulfilled') tiles.push(result.value);
  }
  if (!tiles.length) throw new Error('No aerial tiles could be downloaded');
  return { tiles, complete: tiles.length === jobs.length };
}

async function retrieveBasemaps(extent) {
  const layers = {};
  const failed = [];
  const kinds = ['streets', 'roads', 'aerial'];
  const overview = await Promise.allSettled(
    kinds.map((kind) => (kind === 'aerial' ? retrieveAerialTiles(extent) : retrieveTile(kind, extent, 0, 0, mapWidth, mapHeight, 1440)))
  );
  const halfWidth = mapWidth / 2, halfHeight = mapHeight / 2;
  for (const [i, result] of overview.entries()) {
    const layer = kinds[i];
    if (result.status === 'rejected') {
      failed.push(layer + ' (' + result.reason.message + ')');
    } else if (layer === 'aerial') {
      layers.aerial = result.value.tiles;
      if (!result.value.complete) failed.push('some aerial tiles');
    } else {
      layers[layer] = [result.value];
    }
  }
  if (!layers.streets) throw new Error('Street map unavailable. ' + failed.join(', '));
  const regions = [
    [0, 0],
    [halfWidth, 0],
    [0, halfHeight],
    [halfWidth, halfHeight]
  ];
  for (const kind of ['streets', 'roads'].filter((k) => layers[k])) {
    const details = await Promise.allSettled(regions.map(([x, y]) => retrieveTile(kind, extent, x, y, halfWidth, halfHeight, 1440)));
    for (const detail of details) {
      if (detail.status === 'fulfilled') layers[kind].push(detail.value);
    }
    if (details.some((result) => result.status === 'rejected')) failed.push(kind + ' close-up coverage');
  }
  return { layers, failed };
}

function mapPlacements() {
  const locations = Object.create(null);
  const extent = activeMapExtent();
  if (extent) {
    for (const sale of sales) {
      const location = sale.location ?? projectGeocodes[addressKey(sale.address)];
      if (usablePoint(location) && insideExtent(location, extent)) locations[sale.listing] = location;
    }
  }
  return locations;
}

function updateMapFileControls(busy = mapTask) {
  mapTask = busy;
  const locked = restoringProject || projectTask || mapTask;
  mapRetrieve.disabled = locked || !sales.length;
  mapOpen.disabled = locked;
  mapSave.disabled = locked || !currentMap;
  mapProgress.hidden = !mapTask;
  updateProjectControls();
}

function useMapFile(pack) {
  const changed = pack !== currentMap;
  if (changed && pack) {
    for (const [addrKey, point] of Object.entries(pack.matches || {})) {
      if (/^(?:\d{5}|addr)\|/.test(addrKey) && usablePoint(point)) projectGeocodes[addrKey] = point;
    }
  }
  if (changed) currentMap = pack ? { ...pack, matches: {} } : null;
  mapAssets.extent = activeMapExtent() ?? blankExtent;
  mapAssets.locations = mapPlacements();
  compSceneLayer = undefined;
  for (const option of mapLayerOptions) {
    option.disabled = option.dataset.layer === 'aerial' && !pack?.layers.aerial;
  }
  if (!pack?.layers[mapLayer]) setMapLayer('streets');
  setMapView(0, 0, mapWidth);
  updateMapFileControls();
  if (['map', 'comps'].includes(preferredView)) {
    drawMarketMap();
    if (mappedPositions.length) fitMappedSales();
  }
  if (changed) writeProjectDraft({ map: true });
}

function reportMapFile(suffix = '') {
  const count = Object.keys(mapAssets.locations).length;
  mapStatus.textContent =
    count.toLocaleString() + ' of ' + sales.length.toLocaleString() + ' closed sales located in the current map.' + (suffix ? ' ' + suffix : '');
}

async function retrieveMaps() {
  updateMapFileControls(true);
  picker.disabled = true;
  const matches = new Map(Object.entries(projectGeocodes));
  const needed = new Set();
  const subject = addressKey(subjectPostalAddress());
  if (subject && !matches.get(subject)) needed.add(subject);
  for (const sale of sales) {
    const addrKey = addressKey(sale.address);
    if (sale.location) putMatch(matches, addrKey, sale.location);
    else if (addrKey && !matches.get(addrKey)) needed.add(addrKey);
  }
  const zips = [...new Set([...needed].filter((k) => /^\d{5}\|/.test(k)).map((k) => k.slice(0, 5)))];
  const warnings = [];
  try {
    if (zips.length) {
      const coveredSources = countyAddresses.filter((s) => zips.some((z) => s.zipPrefixes.some((p) => z.startsWith(p))));
      if (coveredSources.length) {
        mapStatus.textContent = 'Downloading public address points for ' + zips.length + ' ZIP codes. Matching happens locally.';
        const lookups = await Promise.allSettled(coveredSources.map((source) => countyMatches(source, zips, needed)));
        lookups.forEach((result, i) => {
          if (result.status === 'rejected') {
            warnings.push(coveredSources[i].name + ' lookup (' + result.reason.message + ')');
          } else {
            for (const [addrKey, point] of result.value) {
              if (point === null) matches.set(addrKey, null);
              else putMatch(matches, addrKey, point);
            }
          }
        });
      }
    }
    const points = sales.map((sale) => sale.location ?? matches.get(addressKey(sale.address))).filter(usablePoint);
    if (!points.length) {
      throw new Error(
        'No closed sales could be located. Include Latitude and Longitude columns in your MLS CSV export so MarketsLab can map any region.' +
          (warnings.length ? ' ' + warnings.join('; ') : '')
      );
    }
    projectGeocodes = Object.assign(
      Object.create(null),
      Object.fromEntries([...matches].filter(([, point]) => usablePoint(point)))
    );
    writeProjectDraft();
    if (usablePoint(matches.get(subject))) points.push(matches.get(subject));
    const canReuse = currentMap?.layers.aerial && points.every((point) => insideExtent(point, currentMap.extent));
    const extent = canReuse ? currentMap.extent : extentFor(points);
    mapStatus.textContent = canReuse ? 'Reusing the map already open.' : 'Retrieving USGS Streets and Aerial basemaps for the located sales.';
    const tiles = canReuse ? { layers: currentMap.layers, failed: [] } : await retrieveBasemaps(extent);
    useMapFile({ kind: 'market-analysis-map', version: 1, extent, layers: tiles.layers, matches: {} });
    warnings.push(...tiles.failed);
    selectPanel('map');
    if (mappedPositions.length) fitMappedSales();
    reportMapFile(
      (canReuse ? 'Reused the open map.' : 'Map ready.') +
        ' Save Project to keep the map and settings together.' +
        (warnings.length ? ' Unavailable: ' + warnings.join('; ') + '.' : '')
    );
  } catch (error) {
    mapStatus.textContent = 'Could not prepare the map. ' + error.message;
  } finally {
    updateMapFileControls(false);
  }
}

function readSavedMap(pack) {
  const extent = pack?.extent;
  if (
    pack?.kind !== 'market-analysis-map' ||
    pack.version !== 1 ||
    !extent ||
    !['xmin', 'ymin', 'xmax', 'ymax'].every((k) => Number.isFinite(extent[k])) ||
    extent.xmin >= extent.xmax ||
    extent.ymin >= extent.ymax ||
    !Array.isArray(pack.layers?.streets) ||
    !pack.layers.streets.length ||
    typeof pack.matches !== 'object' ||
    pack.matches === null
  ) {
    throw new Error('Choose a map file saved from MarketsLab.');
  }
  for (const layer of Object.values(pack.layers)) {
    if (
      !Array.isArray(layer) ||
      layer.some(
        (tile) =>
          !Array.isArray(tile) ||
          tile.length !== 5 ||
          !tile.slice(0, 4).every(Number.isFinite) ||
          typeof tile[4] !== 'string' ||
          !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(tile[4])
      )
    ) {
      throw new Error('A tile in the map file is invalid.');
    }
  }
  return pack;
}

function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

mapRetrieve.onclick = retrieveMaps;
mapOpen.onclick = () => mapFile.click();
mapFile.onchange = async () => {
  const file = mapFile.files[0];
  mapFile.value = '';
  if (!file) return;
  picker.disabled = true;
  updateMapFileControls(true);
  try {
    useMapFile(readSavedMap(JSON.parse(await file.text())));
    reportMapFile('Opened ' + file.name + '.');
    if (sales.length) {
      selectPanel('map');
      if (mappedPositions.length) fitMappedSales();
    }
  } catch (error) {
    mapStatus.textContent = 'Could not open map file. ' + error.message;
  } finally {
    updateMapFileControls(false);
  }
};
mapSave.onclick = async () => {
  if (!currentMap) return;
  const fileName = (currentImportName.replace(/\.csv$/i, '') || 'Market analysis') + '.market-map.json';
  const blob = new Blob([JSON.stringify({ ...currentMap, matches: projectGeocodes })], { type: 'application/json' });
  try {
    if (typeof window.showSaveFilePicker === 'function') {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        ...projectSavePickerLocation(),
        types: [{ description: 'MarketsLab map', accept: { 'application/json': ['.json'] } }]
      });
      const stream = await handle.createWritable();
      await stream.write(blob);
      await stream.close();
      reportMapFile('Saved ' + handle.name + '.');
      return;
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') {
      mapStatus.textContent = 'Could not save the map file. ' + error.message;
      return;
    }
  }
  triggerDownload(blob, fileName);
  reportMapFile('Downloaded ' + fileName + '.');
};

document.querySelector('#open-map-import').onclick = () => selectPanel('import');

const projectNameInput = document.querySelector('#project-name');
const projectNew = document.querySelector('#new-project');
const projectOpen = document.querySelector('#open-project');
const projectSave = document.querySelector('#save-project');
const loadSampleButton = document.querySelector('#load-sample');
const projectStatus = document.querySelector('#project-status');
const projectFileExtension = '.market-project.json';
const projectDialog = document.querySelector('#project-dialog');
const projectList = document.querySelector('#project-list');
const projectChoose = document.querySelector('#choose-project');
const projectOpenFileBtn = document.querySelector('#open-project-file');
const projectSingleFileInput = document.querySelector('#project-single-file');
const projectBrowse = document.querySelector('#browse-project-folder');
const projectFolderInput = document.querySelector('#project-folder-files');
const projectPrefix = key + ':project:';
const projectActiveKey = key + ':active-project';

let projectId = crypto.randomUUID();
let projectFileName = '';
let projectSaveLocation = null;
let projectImport = null;
let projectGeocodes = Object.create(null);
let projectEntries = [];
let projectDatabase;
let restoringProject = true;
let projectTask = false;
let mapTask = false;
let userClearedProject = false;

function currentProjectName() {
  return projectNameInput.value.trim() || projectImport?.name.replace(/\.csv$/i, '') || 'Untitled project';
}

function projectState() {
  return {
    kind: 'market-analysis-project',
    version: 1,
    id: projectId,
    name: currentProjectName(),
    modified: Date.now(),
    subject: {
      living: subjectNumber(livingInput.value),
      lot: subjectNumber(lotInput.value),
      price: subjectNumber(subjectPriceInput.value),
      address: subjectPostalAddress(),
      segmentRanges: Object.fromEntries(segmentRanges.map((range) => [range.field, segmentOffsets(range)]))
    },
    chart: trendState(),
    filtersCollapsed: sharedFilters.hasAttribute('data-collapsed'),
    geocodes: { ...projectGeocodes },
    fileName: projectFileName,
    userCleared: userClearedProject,
    hasWork: Boolean(
      projectImport ||
        currentMap ||
        projectNameInput.value.trim() ||
        subjectPostalAddress() ||
        subjectNumber(livingInput.value) ||
        subjectNumber(lotInput.value) ||
        subjectNumber(subjectPriceInput.value)
    )
  };
}

function projectDraftKey(id, part) {
  return projectPrefix + part + ':' + id;
}

function writeProjectDraft({ csv = false, map = false, location = false, activate = false } = {}) {
  if (restoringProject || !projectDatabase) return Promise.resolve();
  const state = projectState();
  return new Promise((resolve, reject) => {
    try {
      const tx = projectDatabase.transaction('imports', 'readwrite');
      const store = tx.objectStore('imports');
      store.put(state, projectDraftKey(state.id, 'settings'));
      if (csv) store.put(projectImport, projectDraftKey(state.id, 'csv'));
      if (map) store.put(currentMap, projectDraftKey(state.id, 'map'));
      if (location) store.put(projectSaveLocation, projectDraftKey(state.id, 'folder'));
      if (activate) store.put(state.id, projectActiveKey);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error('Browser storage is unavailable'));
    } catch (error) {
      reject(error);
    }
  }).catch((error) => {
    projectStatus.textContent = 'Could not autosave in this browser. Save Project to keep your work. ' + error.message;
  });
}

function updateProjectControls() {
  const busy = restoringProject || projectTask || mapTask;
  for (const input of [projectNew, projectOpen, projectSave, loadSampleButton, projectNameInput, picker, chooseCsv]) {
    input.disabled = busy;
  }
  const fileName = currentImportName || 'No file chosen';
  if (activeCsvName.textContent !== fileName) activeCsvName.textContent = fileName;
  projectSave.disabled ||=
    !projectImport &&
    !currentMap &&
    !projectNameInput.value.trim() &&
    !subjectPostalAddress() &&
    !subjectNumber(livingInput.value) &&
    !subjectNumber(lotInput.value) &&
    !subjectNumber(subjectPriceInput.value);
}

function subjectPostalAddress() {
  return subjectAddressInput.value.trim();
}

async function countySubjectAddresses(source, house, signal) {
  const candidates = [];
  const pageSize = 250;
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams({
      f: 'json',
      where: 'UPPER(' + source.lookupField + ") LIKE '" + house + " %'",
      outFields: source.lookupFields,
      orderByFields: source.order,
      outSR: '4326',
      returnGeometry: 'true',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize)
    });
    const response = await fetch(source.url + '?' + query, { signal });
    if (!response.ok) throw new Error('Address lookup failed');
    const data = await response.json();
    if (!Array.isArray(data.features)) throw new Error('Address lookup returned no results');
    for (const feature of data.features) {
      const address = source.fullAddress(feature.attributes ?? {});
      const point = [feature.geometry?.x, feature.geometry?.y];
      if (address && usablePoint(point)) candidates.push({ address, point });
    }
    if (!data.exceededTransferLimit || !data.features.length) return candidates;
  }
}

function clearAddressLookup() {
  subjectLookup?.abort();
  subjectLookup = null;
  findSubjectAddressButton.disabled = false;
  subjectAddressStatus.textContent = '';
  subjectAddressResults.replaceChildren();
  subjectAddressResults.hidden = true;
}

function selectSubjectAddress({ address, point }) {
  clearAddressLookup();
  subjectAddressInput.value = address;
  const addrKey = addressKey(address);
  if (addrKey && usablePoint(point)) projectGeocodes[addrKey] = point;
  saveSubject();
  subjectAddressStatus.textContent = usablePoint(point)
    ? 'Subject address and map location saved.'
    : 'Subject address saved. Retrieve Maps to locate it.';
  subjectAddressInput.focus();
  if (preferredView === 'comps') drawMarketMap();
}

async function findSubjectAddress() {
  clearAddressLookup();
  const entered = subjectPostalAddress();
  const house = /^(\d{1,7}[a-z]?)\s+\S/i.exec(entered)?.[1].toUpperCase();
  if (!house) {
    subjectAddressStatus.textContent = 'Enter the street number and street name (adding city or ZIP improves accuracy).';
    subjectAddressInput.focus();
    return;
  }
  const query = lookupAddressParts(entered);
  const add = (matches, candidate, strict = true) => {
    if (strict && !matchesAddressLookup(candidate.address, query, house)) return;
    const addrKey = addressKey(candidate.address);
    if (addrKey && (usablePoint(candidate.point) || !matches.has(addrKey))) matches.set(addrKey, candidate);
  };
  const matches = new Map();
  for (const sale of sales) {
    const addrKey = addressKey(sale.address);
    if (!addrKey) continue;
    add(matches, { address: sale.address, point: projectGeocodes[addrKey] ?? sale.location });
  }
  const controller = new AbortController();
  subjectLookup = controller;
  findSubjectAddressButton.disabled = true;
  subjectAddressStatus.textContent = 'Looking up address…';
  const online = navigator.onLine;
  const signal = createTimeoutSignal(controller.signal, 9000);

  // Only query North Bay county GIS if ZIP matches or dataset is in North Bay
  const zipInQuery = query.zip;
  const relevantCounties = countyAddresses.filter((s) =>
    zipInQuery
      ? s.zipPrefixes.some((p) => zipInQuery.startsWith(p))
      : sales.some((sale) => s.zipPrefixes.some((p) => addressZip(sale.address).startsWith(p)))
  );

  const lookups = online
    ? [
        ...relevantCounties.map((source) =>
          countySubjectAddresses(source, house, signal).then((items) => ({ items, strict: true }))
        ),
        nominatimSubjectAddresses(entered, signal).then((items) => ({ items, strict: false }))
      ]
    : [];

  const results = online ? await Promise.allSettled(lookups) : [];
  if (subjectLookup !== controller) return;
  subjectLookup = null;
  findSubjectAddressButton.disabled = false;
  for (const result of results) {
    if (result.status === 'fulfilled') {
      result.value.items.forEach((candidate) => add(matches, candidate, result.value.strict));
    }
  }
  const limit = 10;
  const candidates = [...matches.values()].sort((a, b) => a.address.localeCompare(b.address));
  for (const candidate of candidates.slice(0, limit)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = candidate.address;
    button.onclick = () => selectSubjectAddress(candidate);
    item.append(button);
    subjectAddressResults.append(item);
  }
  subjectAddressResults.hidden = !candidates.length;
  if (candidates.length) {
    subjectAddressStatus.textContent =
      candidates.length > limit ? 'Choose an address or add a city or ZIP to narrow results.' : 'Choose the matching address.';
  } else if (!online || (results.length && results.every((result) => result.status === 'rejected'))) {
    subjectAddressStatus.textContent = 'Online address lookup is unavailable. You can enter the full address manually.';
  } else {
    subjectAddressStatus.textContent = 'No match found. Try adding city, state, or ZIP code.';
  }
}

subjectAddressInput.addEventListener('input', () => {
  clearAddressLookup();
  saveSubject();
});
subjectAddressInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    findSubjectAddress();
  }
});
findSubjectAddressButton.onclick = findSubjectAddress;

function setSubjectFields(subject) {
  restoreSubject(subject);
  setSubjectNumber(subjectPriceInput, subject.price);
  clearAddressLookup();
  subjectAddressInput.value = String(subject.address ?? '');
}

function resetProjectControls() {
  model.value = 'linear';
  degree.value = '3';
  unit.value = 'percent';
  document.querySelector('#degree-control').hidden = true;
  showSubject.checked = true;
  showMedian.checked = true;
  shapeRange.value = 'central';
  compCount.value = '6';
  compWeights.forEach((input) => {
    input.value = '33';
  });
  mapMetric.value = 'price';
  setMapLayer('streets');
  segmentView = false;
  trendStack.scrollTop = 0;
  sharedFilters.removeAttribute('data-collapsed');
  sharedFilterToggle.setAttribute('aria-expanded', 'true');
}

function setProject(state, imported, pack, location = null) {
  const report = imported ? inspectCsv(imported.text) : null;
  restoringProject = true;
  try {
    projectId = state?.id || crypto.randomUUID();
    projectFileName = state?.fileName || '';
    projectSaveLocation = location;
    projectNameInput.value = state?.name || '';
    userClearedProject = Boolean(state?.userCleared && !imported && !pack);
    projectImport = imported;
    importId = imported?.id ?? null;
    currentImportName = imported?.name || '';
    projectGeocodes = Object.assign(Object.create(null), state?.geocodes);
    preferredView = 'import';
    sales = report?.closedSales ?? [];
    resetProjectControls();
    setSubjectFields(state?.subject ?? {});
    if (report) {
      showReport(report);
      status.textContent = '';
    } else {
      status.textContent = 'Choose an MLS CSV or click Load Sample Market to begin.';
      document.querySelector('#report').replaceChildren();
      for (const tab of [trendTab, shapeTab, mapTab, compTab]) tab.disabled = true;
    }
    useMapFile(pack);
    if (pack) reportMapFile('Map restored with this project.');
    else mapStatus.textContent = 'Retrieve an area online (US USGS Streets & Aerial), or open a saved map file offline.';
    restoreChartState(state?.chart);
    if (state?.filtersCollapsed) {
      sharedFilters.setAttribute('data-collapsed', '');
      sharedFilterToggle.setAttribute('aria-expanded', 'false');
    }
    const view = preferredView;
    selectPanel(report || view === 'subject' ? view : 'import');
    projectStatus.textContent = state ? 'Opened ' + currentProjectName() + '.' : 'New project.';
  } finally {
    restoringProject = false;
    updateMapFileControls();
  }
}

async function readProjectDraft(id) {
  return Promise.all([
    readImportRecord(projectDatabase, projectDraftKey(id, 'settings')),
    readImportRecord(projectDatabase, projectDraftKey(id, 'csv')),
    readImportRecord(projectDatabase, projectDraftKey(id, 'map')),
    readImportRecord(projectDatabase, projectDraftKey(id, 'folder'))
  ]);
}

async function restoreImport() {
  try {
    try {
      projectDatabase = await database;
    } catch {
      projectDatabase = null;
    }
    if (projectDatabase) {
      const active = await readImportRecord(projectDatabase, projectActiveKey);
      if (active) {
        const [state, imported, pack, folder] = await readProjectDraft(active);
        if (state && (state.hasWork || state.userCleared)) {
          setProject(state, imported ?? null, pack ?? null, folder);
          return;
        }
      }
    }
    restoringProject = false;
    await loadSampleMarket({ initialBoot: true });
    if (!sales.length) {
      setProject(null, null, null);
      await writeProjectDraft({ csv: true, map: true, activate: true });
    }
  } catch (error) {
    projectStatus.textContent = 'Could not restore the previous project. ' + error.message;
  } finally {
    restoringProject = false;
    updateMapFileControls();
  }
}

function lockProjectTask(flag) {
  projectTask = flag;
  updateMapFileControls();
}

async function digest(blob) {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function safeFileName(name) {
  return typeof name === 'string' && !!name && name.length <= 240 && !/[/\\:\u0000-\u001f]/.test(name) && name !== '.' && name !== '..';
}

function projectFileStem(value) {
  const stem = value
    .normalize('NFKC')
    .replace(/[^\w .-]/g, ' ')
    .trim()
    .slice(0, 65)
    .replace(/[. ]+$/g, '');
  return stem || 'MarketsLab project';
}

async function folderFile(folder, name) {
  try {
    return await (await folder.getFileHandle(name)).getFile();
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    return null;
  }
}

function projectSavePickerLocation() {
  const startIn = projectSaveLocation ?? projectImport?.handle;
  return startIn ? { startIn } : { id: 'market-projects' };
}

async function saveProject() {
  if (projectTask) return;
  lockProjectTask(true);
  try {
    const state = projectState();
    const csv = projectImport ? { name: projectImport.name, importId: projectImport.id, text: projectImport.text } : null;
    const suggestedName = projectFileName || projectFileStem(currentProjectName()) + projectFileExtension;

    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          ...projectSavePickerLocation(),
          types: [{ description: 'MarketsLab project', accept: { 'application/json': ['.json'] } }],
          excludeAcceptAllOption: true
        });
        const contents = JSON.stringify({ ...state, version: 2, fileName: handle.name, csv, map: currentMap });
        const output = await handle.createWritable();
        try {
          await output.write(contents);
          await output.close();
        } catch (error) {
          await output.abort().catch(() => {});
          throw error;
        }
        projectSaveLocation = handle;
        projectFileName = handle.name;
        projectNameInput.value = state.name;
        projectStatus.textContent = 'Saved ' + handle.name + '.';
        await writeProjectDraft({ location: true, activate: true });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error;
      }
    }

    // Cross-browser download fallback (Firefox, Safari, mobile)
    const contents = JSON.stringify({ ...state, version: 2, fileName: suggestedName, csv, map: currentMap });
    const blob = new Blob([contents], { type: 'application/json' });
    triggerDownload(blob, suggestedName);
    projectFileName = suggestedName;
    projectNameInput.value = state.name;
    projectStatus.textContent = 'Downloaded ' + suggestedName + '.';
    await writeProjectDraft({ activate: true });
  } catch (error) {
    if (error.name !== 'AbortError') projectStatus.textContent = 'Could not save project. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
}

function validProjectFile(state) {
  return (
    state?.kind === 'market-analysis-project' &&
    [1, 2].includes(state.version) &&
    typeof state.id === 'string' &&
    /^[a-z0-9-]{8,64}$/i.test(state.id) &&
    typeof state.name === 'string' &&
    state.name.length <= 1000
  );
}

async function readProjectAsset(readFile, descriptor) {
  if (descriptor == null) return null;
  if (!safeFileName(descriptor.name) || !/^[0-9a-f]{64}$/.test(descriptor.sha256 || '')) {
    throw new Error('An asset reference in the project file is invalid.');
  }
  const file = await readFile(descriptor.name);
  if (!file) throw new Error('Put ' + descriptor.name + ' back beside this project file and reopen the project.');
  if ((await digest(file)) !== descriptor.sha256) {
    throw new Error(descriptor.name + ' has changed. Open the saved version or import the new CSV into a different project.');
  }
  return file;
}

function hydrateProjectObject(state, fileName = '', folder = null) {
  if (!validProjectFile(state)) throw new Error('Choose a project saved from MarketsLab.');
  if (state.version !== 2) throw new Error('Version 1 project files require opening their containing folder.');
  let imported = null;
  let pack = null;
  if (state.csv != null) {
    const { name, importId: savedImportId, text } = state.csv;
    if (!safeFileName(name) || typeof savedImportId !== 'string' || typeof text !== 'string' || !text) {
      throw new Error('The CSV in this project file is invalid.');
    }
    imported = { id: savedImportId, name, text };
  }
  if (state.map != null) pack = readSavedMap(state.map);
  const geocodes = Object.fromEntries(
    Object.entries(state.geocodes || {}).filter(([addrKey, point]) => /^(?:\d{5}|addr)\|/.test(addrKey) && usablePoint(point))
  );
  setProject({ ...state, geocodes, fileName: fileName || state.fileName || '' }, imported, pack, folder);
}

async function openDiskProject(entry) {
  const state = JSON.parse(await (await entry.read(entry.fileName)).text());
  if (!validProjectFile(state)) throw new Error('Choose a project saved from MarketsLab.');
  if (state.version === 2) {
    hydrateProjectObject(state, entry.fileName, entry.folder);
    return;
  }
  let imported = null;
  let pack = null;
  const [csv, map] = await Promise.all([readProjectAsset(entry.read, state.csv), readProjectAsset(entry.read, state.map)]);
  if (csv) {
    imported = { id: state.csv.importId, name: csv.name, text: await csv.text() };
    if (entry.folder) imported.handle = await entry.folder.getFileHandle(state.csv.name);
  }
  if (map) pack = readSavedMap(JSON.parse(await map.text()));
  const geocodes = Object.fromEntries(
    Object.entries(state.geocodes || {}).filter(([addrKey, point]) => /^(?:\d{5}|addr)\|/.test(addrKey) && usablePoint(point))
  );
  setProject({ ...state, geocodes, fileName: entry.fileName }, imported, pack, entry.folder);
}

function showProjectEntries(entries) {
  projectEntries = entries;
  projectList.replaceChildren();
  for (const [index, entry] of entries.entries()) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = entry.label;
    projectList.append(option);
  }
  projectList.selectedIndex = entries.length ? 0 : -1;
  projectChoose.disabled = !entries.length;
  projectList.hidden = !entries.length;
  document.querySelector('#project-list-empty').hidden = entries.length > 0;
}

async function chooseProjectFolder(read, names, folder) {
  const projectFiles = names.filter((name) => /\.json$/i.test(name) && !/\.market-map\.json$/i.test(name)).sort();
  const entries = [];
  for (const fileName of projectFiles) {
    try {
      const file = await read(fileName);
      const state = JSON.parse(await file.text());
      if (validProjectFile(state)) entries.push({ label: state.name, fileName, read, folder });
    } catch {
      // Keep listing the other projects if a JSON file cannot be read.
    }
  }
  showProjectEntries(entries);
}

projectOpen.onclick = async () => {
  projectDialog.showModal();
  showProjectEntries([]);
  if (!projectDatabase) return;
  try {
    const prefix = projectDraftKey('', 'settings');
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
    const drafts = await new Promise((resolve, reject) => {
      const request = projectDatabase.transaction('imports').objectStore('imports').getAll(range);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    showProjectEntries(
      drafts
        .filter((draft) => draft.hasWork)
        .sort((a, b) => b.modified - a.modified)
        .map((draft) => ({ label: draft.name + ' · local draft', draft }))
    );
  } catch (error) {
    projectStatus.textContent = 'Could not list local drafts. ' + error.message;
  }
};

projectOpenFileBtn.onclick = () => projectSingleFileInput.click();
projectSingleFileInput.onchange = async () => {
  const file = projectSingleFileInput.files[0];
  projectSingleFileInput.value = '';
  if (!file) return;
  projectDialog.close();
  lockProjectTask(true);
  try {
    await writeProjectDraft();
    const state = JSON.parse(await file.text());
    hydrateProjectObject(state, file.name, null);
    await writeProjectDraft({ csv: true, map: true, location: true, activate: true });
  } catch (error) {
    projectStatus.textContent = 'Could not open project file. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
};

projectBrowse.onclick = async () => {
  try {
    if (typeof showDirectoryPicker !== 'function') {
      projectFolderInput.click();
      return;
    }
    const folder = await showDirectoryPicker({ id: 'market-projects' });
    const names = [];
    for await (const entry of folder.values()) if (entry.kind === 'file') names.push(entry.name);
    await chooseProjectFolder((name) => folderFile(folder, name), names, folder);
  } catch (error) {
    if (error.name !== 'AbortError') projectFolderInput.click();
  }
};
projectFolderInput.onchange = async () => {
  const files = new Map(
    [...projectFolderInput.files]
      .filter((file) => file.webkitRelativePath.split('/').length === 2)
      .map((file) => [file.name, file])
  );
  projectFolderInput.value = '';
  await chooseProjectFolder(async (name) => files.get(name), [...files.keys()], null);
};
projectChoose.onclick = async () => {
  const entry = projectEntries[Number(projectList.value)];
  if (!entry) return;
  projectDialog.close();
  lockProjectTask(true);
  try {
    await writeProjectDraft();
    if (entry.draft) {
      const [state, imported, pack, folder] = await readProjectDraft(entry.draft.id);
      setProject(state, imported ?? null, pack ?? null, folder);
    } else {
      await openDiskProject(entry);
    }
    await writeProjectDraft({ csv: true, map: true, location: true, activate: true });
  } catch (error) {
    projectStatus.textContent = 'Could not open project. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
};
projectNew.onclick = async () => {
  lockProjectTask(true);
  try {
    await writeProjectDraft();
    setProject({ userCleared: true }, null, null);
    await writeProjectDraft({ csv: true, map: true, activate: true });
  } finally {
    lockProjectTask(false);
  }
};
projectSave.onclick = saveProject;
projectNameInput.addEventListener('input', () => {
  updateProjectControls();
  writeProjectDraft({ activate: true });
});

async function loadSampleMarket({ initialBoot = false } = {}) {
  if (projectTask || mapTask) return;
  lockProjectTask(true);
  userClearedProject = false;
  projectStatus.textContent = 'Loading synthetic sample market…';
  try {
    // When served over HTTP(S), load the full pre-baked project including public-domain USGS Streets & Aerial tiles
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const sampleUrl = new URL('./sample/sonoma-synthetic-sample.market-project.json', location.href);
        const res = await fetch(sampleUrl);
        if (res.ok) {
          const state = await res.json();
          if (!initialBoot) await writeProjectDraft();
          hydrateProjectObject({ ...state, chart: { ...(state.chart || {}), view: 'map' } }, 'sonoma-synthetic-sample.market-project.json', null);
          await writeProjectDraft({ csv: true, map: true, location: true, activate: true });
          projectStatus.textContent = 'Loaded synthetic sample market (400 synthetic closed sales + public-domain USGS maps).';
          return;
        }
      } catch {
        // Fall through to embedded synthetic sample CSV if network fetch fails
      }
    }
    // Offline file:// (or network) fallback: load the embedded synthetic CSV + sample subject
    if (typeof window.__MARKETSLAB_SAMPLE_CSV__ === 'string' && window.__MARKETSLAB_SAMPLE_CSV__.length > 0) {
      const sampleMeta = window.__MARKETSLAB_SAMPLE_META__ || {};
      const state = {
        kind: 'market-analysis-project',
        version: 2,
        id: '00000000-0000-4000-8000-000000000001',
        name: sampleMeta.name || 'Sonoma Synthetic Demo',
        subject: sampleMeta.subject || {},
        geocodes: sampleMeta.geocodes || {},
        chart: { importId: 'sample-sonoma-synthetic-2026', view: 'map', model: 'both', degree: '3', unit: 'percent' },
        csv: {
          name: 'sonoma-synthetic-sample.csv',
          importId: 'sample-sonoma-synthetic-2026',
          text: window.__MARKETSLAB_SAMPLE_CSV__
        },
        map: null
      };
      if (!initialBoot) await writeProjectDraft();
      hydrateProjectObject(state, 'sonoma-synthetic-sample.market-project.json', null);
      await writeProjectDraft({ csv: true, map: true, location: true, activate: true });
      projectStatus.textContent = 'Loaded embedded synthetic sample CSV. Click Retrieve Maps on Import (while online) to download USGS basemaps.';
      return;
    }
    throw new Error('Sample dataset not bundled in this build.');
  } catch (error) {
    projectStatus.textContent = 'Could not load sample market. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
}

loadSampleButton.onclick = () => loadSampleMarket();

chooseCsv.onclick = async () => {
  if (typeof showOpenFilePicker !== 'function') {
    picker.click();
    return;
  }
  const startIn = projectImport?.handle ?? projectSaveLocation;
  try {
    const [handle] = await showOpenFilePicker({
      ...(startIn ? { startIn } : { id: 'market-csv' }),
      types: [{ description: 'MLS CSV', accept: { 'text/csv': ['.csv'] } }]
    });
    await importCsvFile(await handle.getFile(), handle);
  } catch (error) {
    if (error.name === 'SecurityError' || error.name === 'NotAllowedError') picker.click();
    else if (error.name !== 'AbortError') status.textContent = 'Could not open CSV. ' + error.message;
  }
};

async function importCsvFile(file, handle = null) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.csv') || !file.size) {
    status.textContent = 'Choose a non-empty CSV file.';
    return;
  }
  picker.disabled = true;
  updateMapFileControls(true);
  try {
    const text = await file.text();
    if (projectImport?.name === file.name && projectImport.text === text) {
      if (handle) {
        projectSaveLocation = null;
        projectImport = { ...projectImport, handle };
        await writeProjectDraft({ csv: true, location: true, activate: true });
      }
      status.textContent = '';
      return;
    }
    const report = inspectCsv(text);
    const id = crypto.randomUUID();
    userClearedProject = false;
    importId = id;
    currentImportName = file.name;
    projectSaveLocation = null;
    projectImport = { id, name: file.name, text, handle };
    showReport(report);
    status.textContent = '';
    const relevant = [subjectPostalAddress(), ...sales.map((sale) => sale.address)].map((address) => addressKey(address));
    projectGeocodes = Object.assign(
      Object.create(null),
      Object.fromEntries(relevant.filter((k) => projectGeocodes[k]).map((k) => [k, projectGeocodes[k]]))
    );
    useMapFile(currentMap);
    if (currentMap) reportMapFile();
    await writeProjectDraft({ csv: true, location: true, activate: true });
  } catch (error) {
    status.textContent = 'Could not import ' + file.name + '. ' + error.message;
  } finally {
    updateMapFileControls(false);
  }
}

picker.addEventListener('change', () => {
  const file = picker.files[0];
  picker.value = '';
  return importCsvFile(file);
});

restoreImport();
