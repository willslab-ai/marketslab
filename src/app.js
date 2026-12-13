import { setupControls } from './lib/controls.js';
import { getVisibleFilters } from './lib/filter-visibility.js';
import { demoScenarios, scenarioById, scenarioCsv } from './lib/scenarios.js';
import {
  THEME_MODES,
  getStoredThemeMode,
  saveThemeMode,
  applyThemeMode,
  getChartColors,
  basemapFilterStages
} from './lib/theme.js';
import { positiveNumber, usablePoint, inspectCsv, mappingForHeaders } from './lib/csv.js';
import { chooseImportMapping } from './lib/import-mapper.js';
import {
  dayMs,
  pricePerSF,
  priceScale,
  fitSales,
  fitPolynomial,
  verificationFit,
  histogram,
} from './lib/stats.js';
import { fittedRates, marketNarrative, trendFitsAgree, chartPng } from './lib/export.js';
import {
  mapWidth,
  mapHeight,
  addressZip,
  addressKey, restoreProjectGeocodes,
  lookupAddressParts,
  matchesAddressLookup,
  mercator,
  insideExtent,
  extentFor,
  putMatch,
  createTimeoutSignal,
  countyAddresses,
  makeCensusChunks, readCensusResults, joinCensusResults, unmatchedCensusSales,
  nominatimSubjectAddresses
} from './lib/geocode.js';
import {
  mapPackTiles, mapPackBytes, visibleMapImages, makeOfflinePack, mapCoversPoints, nextFeatureOffset, rankFilteredComps
} from './lib/map-layers.js';
import { minMapWidth, mapSurfacePoint, boundedMapView, createMapGesture } from './lib/map-viewport.js';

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
const exhibitSnapshots = new Map();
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
const onlineAddressButton = document.querySelector('#online-subject-address');
const onlineAddressNote = document.querySelector('#online-address-note');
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
  updateFilterVisibility(preferredView);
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
  if (['aerial', 'streets'].includes(state.mapLayer)) setMapLayer(state.mapLayer);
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
  document.querySelector('#unit-control').hidden = model.value === 'polynomial';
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
  let first = Infinity, last = -Infinity, maxPrice = 0, maxPerSF = 0;
  for (const sale of sales) {
    first = Math.min(first, sale.date);
    last = Math.max(last, sale.date);
    maxPrice = Math.max(maxPrice, sale.price);
    maxPerSF = Math.max(maxPerSF, pricePerSF(sale) ?? 0);
  }
  limits.splice(0, limits.length, first / dayMs, last / dayMs, 0, maxPrice, 0, maxPerSF || 1);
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
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', title);
  const header = document.createElement('div');
  header.className = 'range-heading';
  const label = document.createElement('span');
  label.textContent = title;
  const values = document.createElement('div');
  values.className = 'filter-values';
  const track = document.createElement('div');
  track.className = 'filter-track';
  header.append(label, values);
  group.append(header, track);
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
  return group;
}

const filterFields = { date: addSharedRange(document.querySelector('#shared-date-column'), 'Sale date', 0, cutoffs) };
for (const [key, title, ranges] of [
  ['market', 'Market Area', cutoffs],
  ['segment', 'Competitive Segment', segmentPriceCutoffs]
]) {
  const group = document.createElement('div');
  group.className = 'filter-column';
  filterFields[key + 'Price'] = addSharedRange(group, 'Sale Price', 2, ranges, title);
  filterFields[key + 'PerSf'] = addSharedRange(group, 'Sale Price/SF', 4, ranges, title);
  sharedFilterGrid.append(group);
}

function updateFilterVisibility(view) {
  const visible = getVisibleFilters(view, segmentView);
  for (const [key, field] of Object.entries(filterFields)) field.hidden = !visible[key];
  filterFields.marketPrice.closest('.filter-column').hidden = !visible.marketPrice;
  filterFields.segmentPrice.closest('.filter-column').hidden = !visible.segmentPrice;
  sharedFilterToggle.textContent = visible.segmentPrice ? 'Segment filters' : 'Market filters';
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
  document.querySelector('[data-chart-png="' + svg.id + '"]').disabled = !values.length;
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
const controls = setupControls();
const comparableMode = document.querySelector('#comp-mode');
const salesMode = document.querySelector('#sales-mode');
let lastMapMode = 'map';
const compControls = document.querySelector('#comp-controls');
const compResults = document.querySelector('#comp-results');
const compCount = document.querySelector('#comp-count');
const compWeights = ['distance', 'recency', 'living'].map((field) => document.querySelector('#comp-' + field));
const compWeightStatus = document.querySelector('#comp-weight-status');
const compMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
let compFrame = 0;
let compFilteredSales = [];
let compSceneLayer;
const mapPanel = document.querySelector('#map-panel');
const mapMetric = document.querySelector('#map-metric');
let mapLayer = 'streets';
const mapLayerControl = document.querySelector('#map-layer-control');
const mapLayerTrigger = mapLayerControl.querySelector('summary');
const mapLayerOptions = mapLayerControl.querySelectorAll('[data-layer]');
const fitMapButton = document.querySelector('#map-fit');
let mappedPositions = [];
const mapSvg = document.querySelector('#sales-map');
const mapAssets = { extent: null, locations: Object.create(null) };
let mapView = { x: 0, y: 0, width: mapWidth, height: mapHeight };
const mapGesture = createMapGesture();

let mapDetailFrame = 0;
let motionFrame = 0;
let motionTimer = 0;
let mapMotionPending = false;

function finishMapMotion() {
  mapMotionPending = false;
  clearTimeout(motionTimer);
  if (motionFrame) cancelAnimationFrame(motionFrame);
  motionFrame = 0;
  updateMapView();
  saveChartState();
}

function scheduleMapMotion() {
  mapMotionPending = true;
  if (!motionFrame) {
    motionFrame = requestAnimationFrame(() => {
      motionFrame = 0;
      updateMapView();
    });
  }
  clearTimeout(motionTimer);
  if (!mapGesture.size) motionTimer = setTimeout(finishMapMotion, 115);
}

function mapNode(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, value] of Object.entries(attributes)) node.setAttribute(k, value);
  return node;
}

function basemapFilterId(theme, layer) {
  return 'basemap-tone-' + theme + '-' + layer;
}

function mapTile(layer, attributes) {
  const image = mapNode('image', attributes);
  if (basemapFilterStages(activeTheme, layer).length) {
    image.setAttribute('filter', 'url(#' + basemapFilterId(activeTheme, layer) + ')');
  }
  return image;
}

function updateMapDetail() {
  const base = mapSvg.querySelector('#retrieved-base');
  if (!base) return;
  const { x, y, width, height } = mapView;
  const details = width <= mapWidth / 1.6;
  for (const group of base.children) {
    const layer = group.dataset.layer;
    const tiles = currentMap?.layers[layer] ?? [];
    const visible = new Map();
    tiles.forEach(([left, top, w, h, href], index) => {
      const intersects = left < x + width && left + w > x && top < y + height && top + h > y;
      if (!intersects || (currentMap.version === 1 && layer !== 'aerial' && index && !details)) return;
      visible.set(String(index), [left, top, w, h, href]);
    });
    for (const image of [...group.children]) {
      if (!visible.delete(image.dataset.tile)) image.remove();
    }
    for (const [tileKey, [left, top, w, h, href]] of visible) {
      group.append(
        mapTile(layer, {
          x: left,
          y: top,
          width: w,
          height: h,
          href,
          'data-tile': tileKey,
          'pointer-events': 'none'
        })
      );
    }
  }
  if (mapMotionPending) refreshLiveLayer();
  else scheduleLiveLayer();
  drawMapGuides();
}

function scheduleMapDetail() {
  if (mapDetailFrame) return;
  mapDetailFrame = requestAnimationFrame(() => {
    mapDetailFrame = 0;
    updateMapDetail();
  });
}

function openMapView(view) {
  if (demoScenarioId) liveMapAllowed = true;
  selectPanel(view);
}
mapTab.onclick = () => openMapView(lastMapMode);
salesMode.onclick = () => openMapView('map');
document.querySelector('#edit-subject').onclick = () => selectPanel('subject');
document.querySelector('#zoom-in').onclick = () => zoomMap(0.67);
document.querySelector('#zoom-out').onclick = () => zoomMap(1.5);
comparableMode.onclick = () => openMapView('comps');
function updateComparables() {
  compFrame = 0;
  saveChartState();
  if (preferredView === 'comps') drawCompResults();
}
for (const input of [compCount, ...compWeights]) {
  input.addEventListener('input', () => {
    if (!compFrame) compFrame = requestAnimationFrame(updateComparables);
  });
  input.addEventListener('change', () => {
    if (input === compCount) compCount.value = requestedCompCount();
    // Finish the last adjustment before a pin can be selected from the new ranking.
    if (compFrame) {
      cancelAnimationFrame(compFrame);
      updateComparables();
    }
  });
}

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
  mapView = boundedMapView(x, y, width);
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
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const [x, y] of mappedPositions) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // Allow room for the full height of the numbered pins on smaller screens.
  const padding = preferredView === 'comps' ? (mapSvg.clientWidth < 520 ? 1.55 : 1.32) : 1.2;
  const width = Math.min(
    mapWidth,
    Math.max(minMapWidth, (right - left) * padding, (((bottom - top) * mapWidth) / mapHeight) * padding)
  );
  const height = (width * mapHeight) / mapWidth;
  setMapView((left + right - width) / 2, (top + bottom - height) / 2, width);
  saveChartState();
}

fitMapButton.onclick = fitMappedSales;
mapSvg.addEventListener(
  'wheel',
  (event) => {
    const focus = mapSurfacePoint(mapSvg.getBoundingClientRect(), event.clientX, event.clientY);
    if (!focus || !event.deltaY) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
    const change = Math.max(-0.3, Math.min(0.3, delta * 0.002));
    const scale = mapView.width / mapWidth;
    zoomMap(Math.exp(change), mapView.x + focus.x * scale, mapView.y + focus.y * scale);
  },
  { passive: false }
);

mapSvg.addEventListener('dragstart', (event) => event.preventDefault());
// Safari also dispatches proprietary gesture events and may still pinch-zoom
// the page unless multi-touch touchmove is prevented inside the map.
for (const type of ['gesturestart', 'gesturechange']) {
  mapSvg.addEventListener(type, event => event.preventDefault(), { passive: false });
}
mapSvg.addEventListener(
  'touchmove',
  (event) => {
    if (event.touches.length > 1 || mapView.width < mapWidth) event.preventDefault();
  },
  { passive: false }
);
mapSvg.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || (event.pointerType !== 'touch' && (!event.isPrimary || mapView.width === mapWidth))) return;
  const point = mapSurfacePoint(mapSvg.getBoundingClientRect(), event.clientX, event.clientY);
  if (!point) return;
  clearTimeout(motionTimer);
  mapGesture.start(event.pointerId, point, mapView);
  // Avoid setPointerCapture on SVG child elements for touch, which can trigger
  // spurious pointercancel on iOS Safari; document listeners track active touches.
  if (event.pointerType !== 'touch') {
    event.preventDefault();
    try {
      event.target.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic or non-capturable targets.
    }
  }
});
document.addEventListener('pointermove', (event) => {
  if (!mapGesture.size) return;
  const point = mapSurfacePoint(mapSvg.getBoundingClientRect(), event.clientX, event.clientY);
  const next = point && mapGesture.move(event.pointerId, point);
  if (!next || (next.x === mapView.x && next.y === mapView.y && next.width === mapView.width)) return;
  mapView = next;
  mapSvg.classList.add('is-panning');
  scheduleMapMotion();
});
// A removed capture target sends lostpointercapture to the document.
function endMapPointer(event) {
  if (!mapGesture.end(event.pointerId, mapView) || mapGesture.size) return;
  mapSvg.classList.remove('is-panning');
  if (mapMotionPending) finishMapMotion();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  document.addEventListener(type, endMapPointer, true);
}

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

function requestedCompCount() {
  return Math.min(30, Math.max(1, Math.round(compCount.valueAsNumber || 6)));
}

function sizeCompPin(pin) {
  const zoom = mapWidth / mapView.width;
  const scale = Math.min(1.9, 1.12 + Math.log2(zoom) * 0.12) / zoom *
    Math.min(2.5, Math.max(1, 820 / (mapSvg.clientWidth || 820)));
  pin.setAttribute('transform', 'translate(' + pin.dataset.pinPoint + ') scale(' + scale + ')');
}

new ResizeObserver(() => {
  for (const pin of mapSvg.querySelectorAll('[data-pin-point]')) sizeCompPin(pin);
}).observe(mapSvg);

function drawCompPin(layer, point, label, color, textColor, description) {
  const chartColors = getChartColors(activeTheme);
  const pin = mapNode('g', { 'data-pin-point': point.join(' '), 'aria-label': description });
  const title = mapNode('title', {});
  title.textContent = description;
  if (label !== 'S') {
    pin.dataset.rank = label;
    pin.setAttribute('role', 'button');
    pin.setAttribute('tabindex', '0');
    pin.setAttribute('aria-pressed', 'false');
  }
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

function buildCompSelection(filtered) {
  const subjectKey = addressKey(subjectPostalAddress());
  const subjectLocation = projectGeocodes[subjectKey];
  const living = subjectNumber(livingInput.value);
  const selection = rankFilteredComps(filtered, {
    subjectKey, subjectLocation, subjectLiving: living, endDate: cutoffs[1] * dayMs, weights: compPriorityWeights()
  });
  const ranked = selection.ranked.slice(0, requestedCompCount());
  const list = compResults.querySelector('ol');
  list.replaceChildren();
  compResults.hidden = !ranked.length;
  controls.setResults(ranked.length > 0);
  ranked.forEach(({ sale, distance, score }, index) => {
    const row = document.createElement('li');
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.rank = String(index + 1);
    card.setAttribute('aria-pressed', 'false');
    const diff = living && sale.living ? (sale.living - living).toLocaleString('en-US', { signDisplay: 'exceptZero' }) + ' SF' : 'Size unknown';
    const fields = [
      ['rank', index + 1],
      ['address', sale.street || 'Address unavailable'],
      ['price', compMoney.format(sale.price)],
      ['details', [filterDate.format(sale.date), distance === null ? 'Distance unknown' : distance.toFixed(2) + ' mi', diff].join(' · ')],
      ['score', 'Score ' + Math.round(score)]
    ];
    for (const [name, value] of fields) {
      const span = document.createElement('span');
      span.className = name;
      span.textContent = value;
      card.append(span);
    }
    row.append(card);
    list.append(row);
  });
  const count = selection.ranked.length;
  const status = ranked.length + ' of ' + count + ' eligible sales · ' + selection.located + ' located' +
    (count ? '\nActive factors · ' + selection.factors.join(', ') : '');
  const subjectPoint = projectedSubject();
  return { ranked, subjectPoint, status };
}
function projectedSubject() {
  const point = projectGeocodes[addressKey(subjectPostalAddress())];
  return usablePoint(point) && insideExtent(point, mapAssets.extent) ? projectLocation(point) : null;
}

function drawMapBase() {
  const chartColors = getChartColors(activeTheme);
  mapSvg.replaceChildren(mapNode('rect', { width: mapWidth, height: mapHeight, fill: chartColors.mapCanvas }));
  const stages = basemapFilterStages(activeTheme, mapLayer);
  if (stages.length) {
    const defs = mapNode('defs', {});
    const filter = mapNode('filter', {
      id: basemapFilterId(activeTheme, mapLayer),
      filterUnits: 'objectBoundingBox', x: '0%', y: '0%', width: '100%', height: '100%',
      'color-interpolation-filters': 'sRGB'
    });
    for (const stage of stages) filter.append(mapNode('feColorMatrix', stage));
    defs.append(filter);
    mapSvg.append(defs);
  }
  if (!currentMap?.layers[mapLayer]) {
    const grid = mapNode('g', { stroke: chartColors.mapGrid, 'stroke-width': 1, 'pointer-events': 'none' });
    for (let x = 120; x < mapWidth; x += 120) grid.append(mapNode('line', { x1: x, x2: x, y1: 0, y2: mapHeight }));
    for (let y = 100; y < mapHeight; y += 100) grid.append(mapNode('line', { x1: 0, x2: mapWidth, y1: y, y2: y }));
    mapSvg.append(grid);
  }
  const base = mapNode('g', { id: 'retrieved-base', 'pointer-events': 'none' });
  base.append(mapNode('g', { 'data-layer': mapLayer }));
  if (mapLayer === 'aerial') base.append(mapNode('g', { 'data-layer': 'roads' }));
  mapSvg.append(base, mapNode('g', { id: 'live-base', 'pointer-events': 'none' }),
    mapNode('g', { id: 'map-guides', 'pointer-events': 'none' }));
  updateMapDetail();
}

function drawMapGuides() {
  const guides = mapSvg.querySelector('#map-guides');
  if (!guides) return;
  guides.replaceChildren();
  if (mapAssets.extent === blankExtent || mapSvg.querySelector('image')) return;
  const { xmin, xmax, ymin, ymax } = mapAssets.extent;
  const scale = mapView.width / mapWidth;
  const northing = ymax - ((mapView.y + mapView.height / 2) / mapHeight) * (ymax - ymin);
  const pixelsPerMile = latitudeY => 1609.344 * Math.cosh(latitudeY / 6378137) * mapWidth / (xmax - xmin);
  const color = getChartColors(activeTheme).axis || 'currentColor';
  const label = (x, y, value) => {
    const text = mapNode('text', { x, y, fill: color, 'font-size': 18 * scale });
    text.textContent = value;
    guides.append(text);
  };
  const subject = projectGeocodes[addressKey(subjectPostalAddress())];
  if (usablePoint(subject) && insideExtent(subject, mapAssets.extent)) {
    const [cx, cy] = projectLocation(subject);
    for (const miles of [0.5, 1, 2]) {
      const r = pixelsPerMile(mercator(subject)[1]) * miles;
      guides.append(mapNode('circle', { cx, cy, r, fill: 'none', stroke: color, opacity: 0.55,
        'stroke-width': scale, 'stroke-dasharray': (6 * scale) + ' ' + (4 * scale) }));
      label(cx + 3 * scale, cy - r - 3 * scale, miles + ' mi');
    }
  }
  const x = mapView.x + 22 * scale, y = mapView.y + mapView.height - 22 * scale;
  const targetMiles = 150 * scale / pixelsPerMile(northing);
  const decade = 10 ** Math.floor(Math.log10(targetMiles));
  const miles = (targetMiles / decade >= 5 ? 5 : targetMiles / decade >= 2 ? 2 : 1) * decade;
  const w = miles * pixelsPerMile(northing);
  guides.append(mapNode('path', { d: 'M' + x + ' ' + y + 'h' + w, stroke: color, 'stroke-width': 3 * scale }));
  label(x, y - 6 * scale, Number(miles.toPrecision(2)) + ' mi');
  label(x, mapView.y + 30 * scale, '↑ N');
}

const inspection = document.querySelector('#map-inspect');
let selectedRank = null;
let tapOrigin;
mapSvg.addEventListener('pointerdown', event => {
  tapOrigin = event.isPrimary ? [event.clientX, event.clientY] : null;
});
mapSvg.addEventListener('click', event => {
  if (event.detail && (!tapOrigin || Math.hypot(event.clientX - tapOrigin[0], event.clientY - tapOrigin[1]) > 5)) {
    event.stopImmediatePropagation();
  }
}, true);

function highlightRank(rank) {
  for (const item of mapPanel.querySelectorAll('[data-rank]')) {
    item.classList.toggle('highlight', item.dataset.rank === rank);
    item.setAttribute('aria-pressed', String(item.dataset.rank === selectedRank));
  }
}

function clearInspection() {
  selectedRank = null;
  inspection.hidden = true;
  inspection.replaceChildren();
  highlightRank(null);
}

function inspectSale(text) {
  inspection.hidden = false;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-secondary btn-small';
  close.textContent = 'Close';
  close.onclick = clearInspection;
  inspection.replaceChildren(document.createTextNode(text), close);
}

function selectRank(rank, fromPin) {
  const card = compResults.querySelector('[data-rank="' + rank + '"]');
  if (!card) return;
  if (selectedRank === rank) return clearInspection();
  selectedRank = rank;
  highlightRank(rank);
  if (fromPin) controls.revealCard(card);
  const pin = mapSvg.querySelector('[data-rank="' + rank + '"]');
  if (pin && !fromPin) {
    const [x, y] = pin.dataset.pinPoint.split(' ').map(Number);
    if (Math.abs(x - mapView.x - mapView.width / 2) > mapView.width * 0.44 ||
        Math.abs(y - mapView.y - mapView.height / 2) > mapView.height * 0.38) {
      setMapView(x - mapView.width / 2, y - mapView.height / 2, mapView.width);
      saveChartState();
    }
  }
  const details = Array.from(card.children, span => span.textContent);
  if (!pin) details.push('Not mapped');
  inspectSale(details.join(' · '));
}

for (const area of [mapSvg, compResults]) {
  for (const eventName of ['pointerover', 'focusin', 'pointerout', 'focusout']) {
    area.addEventListener(eventName, event => {
      const item = event.target.closest('[data-rank]');
      if (!item || item.contains(event.relatedTarget)) return;
      highlightRank(eventName.endsWith('out') ? selectedRank : item.dataset.rank);
    });
  }
  area.addEventListener('click', event => {
    const item = event.target.closest('[data-rank]');
    if (item) selectRank(item.dataset.rank, area === mapSvg);
  });
}
mapSvg.addEventListener('keydown', event => {
  if (event.target.dataset.rank && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    selectRank(event.target.dataset.rank, true);
  }
});

function drawCompResults() {
  const pins = mapSvg.querySelector('#comp-pins');
  if (!pins) return;
  // A scheduled slider redraw may arrive just after focus moves to a pin or card.
  const focused = document.activeElement;
  const focusArea = focused?.dataset.rank && (pins.contains(focused) ? pins : compResults.contains(focused) ? compResults : null);
  const chartColors = getChartColors(activeTheme);
  clearInspection();
  const comp = buildCompSelection(compFilteredSales);
  mappedPositions = comp.ranked.flatMap((item) => item.position ? [item.position] : []);
  if (comp.subjectPoint) mappedPositions.push(comp.subjectPoint);
  fitMapButton.disabled = !mappedPositions.length;
  document.querySelector('#map-summary').textContent = comp.status;
  pins.replaceChildren();
  comp.ranked.forEach((item, index) =>
    item.position && drawCompPin(
      pins,
      item.position,
      String(index + 1),
      chartColors.compPin,
      chartColors.compPinText,
      'Comparable ' + (index + 1) + ' · ' + item.sale.street + (item.sale.locationSource ? ' · ' + item.sale.locationSource : '')
    )
  );
  if (comp.subjectPoint) {
    drawCompPin(pins, comp.subjectPoint, 'S', chartColors.subjectPin, chartColors.subjectPinText, 'Subject');
  }
  if (focusArea) {
    const replacement = focusArea.querySelector('[data-rank="' + focused.dataset.rank + '"]');
    (replacement ?? compCount).focus({ preventScroll: true });
  }
}

function drawCompMap(mapped, filtered) {
  let dots = mapSvg.querySelector('#comp-background-sales');
  const chartColors = getChartColors(activeTheme);
  if (!dots || compSceneLayer !== mapLayer) {
    drawMapBase();
    compSceneLayer = mapLayer;
    dots = mapNode('g', { id: 'comp-background-sales', fill: chartColors.compBackgroundDot, opacity: 0.62, 'aria-hidden': 'true' });
    mapSvg.append(dots, mapNode('g', { id: 'comp-pins' }));
    mapSvg.setAttribute('role', 'group');
    mapSvg.setAttribute('aria-label', 'Map of filtered sales, the subject, and ranked comparable sales');
    updateMapView();
  }
  compFilteredSales = filtered;
  const fragment = document.createDocumentFragment();
  for (const { position } of mapped) {
    fragment.append(mapNode('circle', { cx: position[0], cy: position[1], r: 5.5, class: 'map-sale-dot' }));
  }
  dots.replaceChildren(fragment);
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
  clearInspection();
  const compMode = preferredView === 'comps';
  document.querySelector('#map-subject').textContent = [
    livingInput.value && livingInput.value + ' SF',
    lotInput.value && lotInput.value + ' SF lot'
  ].filter(Boolean).join(' · ') || 'Subject size not set';
  compControls.hidden = !compMode;
  mapMetric.closest('label').hidden = compMode;
  if (!compMode) {
    compResults.hidden = true;
    controls.setResults(false);
  }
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
    const location = Object.hasOwn(mapAssets.locations, sale.rowId) ? mapAssets.locations[sale.rowId] : null;
    return location ? [{ sale, location, position: projectLocation(location), value: selected.value(sale) }] : [];
  });
  document.querySelector('#map-missing').hidden = Boolean(currentMap) || mapped.length === market.length;
  const legend = document.querySelector('#map-legend');
  legend.hidden = compMode;
  if (compMode) {
    const placements = new Map(mapped.map(item => [item.sale.rowId, item]));
    drawCompMap(mapped, market.map(sale => placements.get(sale.rowId) ?? { sale, location: null, position: null }));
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
    ' closed sales mapped' +
    (market.length > mapped.length ? ' · ' + (market.length - mapped.length).toLocaleString() + ' unplaced' : '') +
    (missing ? ' · ' + missing.toLocaleString() + ' missing ' + selected.label.toLowerCase() : '');
  drawMapBase();
  mapSvg.setAttribute('role', 'img');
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
      'Closed ' + filterDate.format(sale.date),
      sale.locationSource
    ].filter(Boolean).join('\n');
    dot.append(tooltip);
    dot.onclick = () => inspectSale(tooltip.textContent.split('\n').join(' · '));
    mapSvg.append(dot);
  }
  const subject = projectedSubject();
  if (subject) {
    drawCompPin(mapSvg, subject, 'S', chartColors.subjectPin, chartColors.subjectPinText, 'Subject');
    mappedPositions.push(subject);
    fitMapButton.disabled = false;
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
      ['Load sales', 'Choose or drop a CSV, TSV or text file, or paste a table. Map sale date and price, select closed statuses or confirm that all rows are closed, then check the parsed preview.'],
      ['Prepare the map', 'CSV coordinates plot offline. Export missing addresses for Census batch geocoding, or locate addresses by ZIP using county GIS. Load basemap adds imagery to the current map.'],
      ['Save your work', 'Save Project bundles your CSV, subject, filters, and loaded map into one .market-project.json file so you can reopen it offline anytime.']
    ]
  },
  subject: {
    title: 'Subject',
    topics: [
      ['Define the competitive segment', 'Enter living area, lot size, or both. In Trends, use the Competitive Segment sliders to set asymmetric lower and upper bounds around each measurement.'],
      ['Locate the subject', 'Find Address checks local sales and matching county GIS. The separate Search OpenStreetMap action sends the entered address online for a nationwide lookup.'],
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
      ['Prepare the map', 'Load basemap requests only the visible USGS tiles and, in Aerial view, one Census road overlay. Save pack keeps imagery for the loaded view (64 images or 6 MB maximum).'],
      ['Change display', 'Choose Comparables to rank filtered sales without moving the map. Use Controls to adjust the filters.'],
      ['Read the sales', 'Color closed sales by price, $/SF, lot size, year built, living area, DOM, or sale-to-original-list ratio in five quintile bands.'],
      ['Navigate', 'Drag to pan, scroll to zoom, and use the upper-right controls to toggle Streets vs. Aerial with streets or fit all visible sales.']
    ]
  },
  comps: {
    title: 'Map · Comparables',
    topics: [
      ['Choose comparison factors', 'Recency works without coordinates. Living area and distance contribute when comparable measurements are available for the subject and eligible sales. See coverage and active factors in Map controls.'],
      ['Set the priorities', 'Choose how many comps to shortlist and weight Distance, Recency, and Living Area with the priority sliders.'],
      ['Review the shortlist', 'The S pin marks the subject and numbered pins match the ranked cards in Map controls. Select either to inspect a sale. Lower scores rank first.']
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
      'Click Open Demo to try MarketsLab immediately, or select Choose File to import your own MLS CSV.',
      'Check the sale date range, status breakdown, and data warnings. Trends use the selected closed statuses and require a valid date and price.'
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
    tab: salesMode,
    actions: [
      'Color closed sales by price, $/SF, size, age, DOM, or sale/list ratio.',
      'Drag to pan, scroll to zoom, and toggle between USGS Streets and Aerial with streets.'
    ]
  },
  {
    title: 'Review ranked comparable candidates',
    tab: comparableMode,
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
    walkthroughStatus.textContent = 'Import a CSV or click Open Demo to open ' + tab.textContent.trim() + '.';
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
  const switchingMap = preferredView === 'map' || preferredView === 'comps';
  preferredView = view;
  pageHelpButton.setAttribute('aria-label', 'Help for ' + (pageHelp[view] ?? pageHelp.import).title);
  mapLayerControl.open = false;
  const hasMap = view === 'map' || view === 'comps';
  if (!hasMap) cancelLiveRequest(true);
  sharedFilters.hidden = !sales.length || !['trend', 'shape', 'map', 'comps'].includes(view);
  if (!sharedFilters.hidden) {
    const panel = hasMap ? mapPanel : view === 'trend' ? trendPanel : shapePanel;
    const slot = panel.querySelector('.view-filter-slot');
    if (sharedFilters.parentElement !== slot) slot.append(sharedFilters);
    updateFilterVisibility(view);
    syncSharedFilterControls();
  }
  saveChartState();
  trendPanel.hidden = view !== 'trend';
  shapePanel.hidden = view !== 'shape';
  mapPanel.hidden = !hasMap;
  controls.select(hasMap ? mapPanel : view === 'trend' ? trendPanel : view === 'shape' ? shapePanel : null);
  importPanel.hidden = view !== 'import';
  subjectPanel.hidden = view !== 'subject';
  trendTab.setAttribute('aria-pressed', String(view === 'trend'));
  importTab.setAttribute('aria-pressed', String(view === 'import'));
  subjectTab.setAttribute('aria-pressed', String(view === 'subject'));
  shapeTab.setAttribute('aria-pressed', String(view === 'shape'));
  if (view === 'trend') drawTrend();
  if (view === 'shape') drawMarketShape();
  mapTab.setAttribute('aria-pressed', String(hasMap));
  salesMode.setAttribute('aria-pressed', String(view === 'map'));
  comparableMode.setAttribute('aria-pressed', String(view === 'comps'));
  if (hasMap) {
    drawMarketMap();
    if (!switchingMap && mapView.width === mapWidth && mappedPositions.length > 1) fitMappedSales();
    if (lastMapMode !== view) mapPanel.querySelector('.control-body').scrollTop = 0;
    lastMapMode = view;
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
  document.querySelector('#unit-control').hidden = model.value === 'polynomial';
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
  exhibitSnapshots.delete(targetPlot.id);
  const actions = targetPlot.closest('article').querySelector('.chart-actions');
  for (const button of actions.querySelectorAll('button')) button.disabled = true;
  actions.querySelector('[role="status"]').textContent = '';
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
  actions.querySelector('[data-chart-png]').disabled = !points.length;
  if (models.some((series) => series.fit)) {
    const measure = perSF ? 'sale price per SF' : 'sale price';
    const dateRange = 'sale dates ' + filterDate.format(firstDay * dayMs) + '–' + filterDate.format(lastDay * dayMs);
    const filters = measureFilters(dateRange, measure, lowPrice, highPrice, segmentView ? subjectCriteria() : []);
    exhibitSnapshots.set(targetPlot.id, {
      points, count: points.length, market: segmentView ? 'competitive segment' : 'market area',
      measure, filters, models, perSF, unit: unit.value
    });
    actions.querySelector('[data-exhibit]').disabled = false;
    actions.querySelector('[data-narrative]').disabled = false;
  }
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
      label.textContent = series.label + ' · Rate varies along curve · R² ' + (fit.rSquared === null ? '—' : fit.rSquared.toFixed(3));
    } else {
      const { monthly, period } = fittedRates(fit, unit.value, perSF);
      label.textContent = series.label + ' · ' + (monthly ? monthly + '/mo avg. · ' + period + ' over period' : 'percentage unavailable') +
        ' · R² ' + (fit.rSquared === null ? '—' : fit.rSquared.toFixed(3));
      if (unit.value === 'percent' && fit.start > 0) {
        notes.push(series.label + ' baseline: ' + currency.format(fit.start) + (perSF ? '/SF' : '') + ' on ' + filterDate.format(fit.first) + '.');
      }
    }
    summary.append(label);
  }
  if (perSF && eligible.length > measuredCount) notes.push(eligible.length - measuredCount + ' sales lack usable living area.');
  notes.push('Range: ' + currency.format(lowPrice) + '–' + currency.format(highPrice) + (perSF ? ' per SF.' : '.'));
  caption.textContent = [...notes, excludedStatusCaption()].join(' ');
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
    const tick = mark('text', { x: x(date), y: 326, 'text-anchor': 'middle' }, dateLabel.format(date));
    if (i % 2) tick.classList.add('minor-tick');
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
    const sampleCount = series.order > 1 ? 161 : 2;
    const coordinates = Array.from({ length: sampleCount }, (_, index) => {
      const fraction = index / (sampleCount - 1);
      const date = fit.first + (fit.last - fit.first) * fraction;
      const price = fit.predict(date);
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

function measureFilters(dateRange, label, lowPrice, highPrice, criteria) {
  const filters = [dateRange, label + ' ' + verificationCurrency.format(lowPrice) + '–' + verificationCurrency.format(highPrice)];
  const area = (number) => number.toLocaleString('en-US', { maximumFractionDigits: 2 });
  for (const { field, value, low, high } of criteria) {
    filters.push((field === 'living' ? 'Living area ' : 'Lot size ') +
      area(value * (1 + low / 100)) + '–' + area(value * (1 + high / 100)) + ' SF');
  }
  return filters;
}

function verificationRows(points) {
  const sorted = points.map(({ date, price }) => ({ date, price })).sort((a, b) => a.date - b.date);
  const first = sorted[0]?.date;
  return sorted.map((row) => ({ ...row, days: (row.date - first) / dayMs }));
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
  const filters = measureFilters(dateRange, label, lowPrice, highPrice, criteria);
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
          ['Daily slope (95% CI)', verificationCurrency.format(fit.daily) +
            (fit.slopeCI95 ? ' (' + fit.slopeCI95.map((v) => verificationCurrency.format(v)).join(' to ') + ')' : ' (interval unavailable)')],
          ['Net period change ($)', verificationCurrency.format(fit.daily * rows.at(-1).days)],
          ['Average monthly change ($)', verificationCurrency.format(fit.monthly)],
          ['Average monthly change (%)', fit.start > 0 ? verificationPercent.format(fit.monthly / fit.start) : '—']
        );
      } else {
        values.push(
          ['Fitted ending value', verificationCurrency.format(fit.predict(rows.at(-1).days))],
          ['Rate of change', 'Varies along curve']
        );
      }
      values.push(['R²', fit.rSquared === null ? '—' : fit.rSquared.toFixed(4)]);
      for (const [metricKey, value] of values) {
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = metricKey;
        detail.textContent = value;
        if (metricKey === 'Average monthly change (%)') detail.className = 'verification-rate';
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
      const rows = verificationRows(points);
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

function exhibitNarrative(snapshot) {
  return [marketNarrative(snapshot), excludedStatusCaption()].filter(Boolean).join(' ');
}

for (const button of document.querySelectorAll('[data-exhibit]')) {
  button.onclick = () => {
    drawTrend();
    const id = button.dataset.exhibit;
    const snapshot = exhibitSnapshots.get(id);
    if (!snapshot) return;
    const rows = verificationRows(snapshot.points);
    const verified = snapshot.models.filter(({ fit }) => fit).every(({ fit, order }) =>
      trendFitsAgree(fit, verificationFit(rows, order), order));
    if (!verified) {
      button.parentElement.querySelector('[role="status"]').textContent = 'Solver results differ. Open Verify Trends to inspect the fit.';
      return;
    }
    const svg = document.getElementById(id);
    const chart = svg.cloneNode(true);
    chart.removeAttribute('id');
    chart.querySelectorAll('title').forEach((title) => title.remove());
    const clip = chart.querySelector('clipPath');
    if (clip) {
      clip.id = 'exhibit-fit-clip';
      chart.querySelectorAll('[clip-path]').forEach((line) => line.setAttribute('clip-path', 'url(#exhibit-fit-clip)'));
    }
    document.querySelector('#exhibit-project').textContent = currentProjectName();
    document.querySelector('#exhibit-measure').textContent = svg.getAttribute('aria-label');
    document.querySelector('#exhibit-chart').replaceChildren(chart);
    document.querySelector('#exhibit-models').textContent = snapshot.models.filter(({ fit }) => fit)
      .map(({ label, order }) => label + (order === 1 ? ' (solid line)' : ' (dashed line)')).join(' · ');
    document.querySelector('#exhibit-narrative').textContent = exhibitNarrative(snapshot);
    document.querySelector('#exhibit-verification').textContent = 'Verified by two independent solvers (Gram-Schmidt QR & Householder).';
    document.body.classList.add('printing-exhibit');
    window.print();
  };
}
window.addEventListener('afterprint', () => {
  document.body.classList.remove('printing-exhibit');
  document.querySelector('#exhibit-chart').replaceChildren();
});

for (const button of document.querySelectorAll('[data-narrative]')) {
  button.onclick = async () => {
    drawTrend();
    const snapshot = exhibitSnapshots.get(button.dataset.narrative);
    if (!snapshot) return;
    const narrative = exhibitNarrative(snapshot);
    try {
      await navigator.clipboard.writeText(narrative);
      button.parentElement.querySelector('[role="status"]').textContent = 'Narrative copied.';
    } catch {
      const field = document.querySelector('#narrative-text');
      field.value = narrative;
      document.querySelector('#narrative-dialog').showModal();
      field.select();
    }
  };
}

for (const button of document.querySelectorAll('[data-chart-png]')) {
  button.onclick = async () => {
    const output = button.parentElement.querySelector('[role="status"]');
    output.textContent = 'Preparing PNG…';
    const id = button.dataset.chartPng;
    const png = chartPng(document.getElementById(id));
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        // Start the write within the click gesture, including on browsers that expire it at the first await.
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
          output.textContent = 'PNG copied.';
          return;
        } catch { /* The browser can still save the same image when clipboard access is denied. */ }
      }
      triggerDownload(await png, id + '.png');
      output.textContent = 'Clipboard unavailable. PNG downloaded.';
    } catch (error) {
      output.textContent = 'PNG export failed. ' + error.message;
    }
  };
}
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

let excludedImportStatuses = [];
function excludedStatusCaption() {
  return excludedImportStatuses.length ? 'Excluded statuses: ' + excludedImportStatuses.join(', ') + '.' : 'No status groups excluded.';
}

function showReport(result) {
  excludedImportStatuses = result.excludedStatuses;
  sales = result.closedSales;
  resetBounds();
  trendTab.disabled = !sales.length;
  shapeTab.disabled = !sales.length;
  mapTab.disabled = !sales.length;
  salesMode.disabled = comparableMode.disabled = !sales.length;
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

const liveMapButton = document.querySelector('#load-us-basemap');
const saveViewportMap = document.querySelector('#save-viewport-map');
saveViewportMap.onclick = () => mapSave.click();
const liveMapStatus = document.querySelector('#live-map-status');
let liveMapAllowed = false;
let liveMapTimer;
let liveMapRequest;
let liveMapKey = '';
let livePlan = [];
let liveImages = new Map();

function resetLiveMap() {
  liveMapAllowed = false;
  cancelLiveRequest();
  liveImages = new Map();
  liveMapStatus.textContent = '';
}

function cancelLiveRequest(keepLoadedView = false) {
  clearTimeout(liveMapTimer);
  liveMapRequest?.abort();
  liveMapRequest = null;
  liveMapKey = '';
  if (!keepLoadedView) livePlan = [];
}

function resetMapForImport() {
  resetLiveMap();
  const hasLocations = sales.some(sale => usablePoint(sale.location ?? projectGeocodes[addressKey(sale.address)]));
  useMapFile(hasLocations ? currentMap : null);
}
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
    for (let offset = 0; offset !== null;) {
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
        if (unitNum && !addrKey.includes('#')) {
          addrKey = addressKey(street + ' #' + unitNum, zip);
        }
        if (needed.has(addrKey)) putMatch(matches, addrKey, [feature.geometry?.x, feature.geometry?.y]);
      }
      offset = nextFeatureOffset(offset, data.features.length, pageSize, data.exceededTransferLimit);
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

function refreshLiveLayer() {
  const group = mapSvg.querySelector('#live-base');
  if (!group) return;
  const ready = livePlan.filter(image => liveImages.has(image.url));
  // Keep older pack imagery underneath the requested layer until live tiles arrive.
  const previous = new Map([...group.children].map(image => [image.dataset.key, image]));
  for (const { layer, url, rect: [x, y, width, height] } of ready) {
    if (previous.delete(url)) continue;
    const node = mapTile(layer, { x, y, width, height, href: liveImages.get(url).href,
      'data-key': url, preserveAspectRatio: 'none' });
    if (layer === 'roads') group.append(node);
    else group.insertBefore(node, group.querySelector('[data-overlay]'));
    if (layer === 'roads') node.dataset.overlay = 'true';
  }
  for (const old of previous.values()) old.remove();
  const hasImages = Boolean(mapSvg.querySelector('image'));
  if (hasImages) mapSvg.querySelector('#map-guides')?.replaceChildren();
  const png = document.querySelector('#copy-map-png');
  if (png) png.disabled = !hasImages;
  saveViewportMap.disabled = mapSave.disabled = mapTask || projectTask || (!currentMap && !ready.some(image => image.layer !== 'roads'));
}

async function fetchLiveImages(plan, controller) {
  const pending = plan.filter(image => !liveImages.has(image.url));
  let failed = 0;
  for (let start = 0; start < pending.length; start += 6) {
    if (controller.signal.aborted) return;
    await Promise.all(pending.slice(start, start + 6).map(async image => {
      try {
        const response = await fetch(image.url, { signal: createTimeoutSignal(controller.signal, 18000), credentials: 'omit' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const blob = await response.blob();
        if (!/^image\/(jpeg|png)$/i.test(blob.type) || !blob.size || blob.size > mapPackBytes) throw new Error('Invalid tile');
        const href = await encodeImage(blob);
        if (controller.signal.aborted) return;
        liveImages.set(image.url, { href, bytes: blob.size });
      } catch {
        failed++;
      }
    }));
    if (controller.signal.aborted) return;
    refreshLiveLayer();
  }
  const visible = new Set(plan.map(image => image.url));
  for (const url of liveImages.keys()) {
    if (liveImages.size <= mapPackTiles) break;
    if (!visible.has(url)) liveImages.delete(url);
  }
  const loaded = plan.length - failed;
  liveMapStatus.textContent = loaded + '/' + plan.length + ' map images loaded.' +
    (failed ? ' Missing imagery is offline or unavailable. Plotted sales remain visible.' : '');
}

function scheduleLiveLayer() {
  const active = liveMapAllowed || (demoScenarioId && location.protocol !== 'file:');
  liveMapButton.disabled = mapAssets.extent === blankExtent || mapTask;
  if (!active || mapAssets.extent === blankExtent || !['map', 'comps'].includes(preferredView)) {
    if (liveMapKey) cancelLiveRequest();
    refreshLiveLayer();
    return;
  }
  const key = [mapLayer, mapAssets.extent.xmin, mapAssets.extent.ymin, mapAssets.extent.xmax,
    mapAssets.extent.ymax, mapView.x, mapView.y, mapView.width].join('|');
  if (key !== liveMapKey) {
    cancelLiveRequest();
    liveMapKey = key;
    livePlan = visibleMapImages(mapAssets.extent, mapView, mapLayer);
    const controller = new AbortController();
    liveMapRequest = controller;
    const plan = livePlan;
    liveMapTimer = setTimeout(() => fetchLiveImages(plan, controller), 180);
  }
  refreshLiveLayer();
}

liveMapButton.onclick = () => {
  liveMapAllowed = true;
  liveMapKey = '';
  liveMapStatus.textContent = 'Loading this viewport…';
  scheduleLiveLayer();
};
function mapPlacements() {
  const locations = Object.create(null);
  const extent = activeMapExtent();
  if (extent) {
    for (const sale of sales) {
      const location = sale.location ?? projectGeocodes[addressKey(sale.address)];
      if (usablePoint(location) && insideExtent(location, extent)) locations[sale.rowId] = location;
    }
  }
  return locations;
}

function updateMapFileControls(busy = mapTask) {
  mapTask = busy;
  const locked = restoringProject || projectTask || mapTask;
  mapRetrieve.disabled = locked || !sales.length;
  mapOpen.disabled = locked;
  saveViewportMap.disabled = mapSave.disabled = locked || (!currentMap && !livePlan.some(image => image.layer !== 'roads' && liveImages.has(image.url)));
  mapProgress.hidden = !mapTask;
  updateProjectControls();
}

function useMapFile(pack) {
  if (pack && pack !== currentMap) {
    const addresses = [subjectPostalAddress(), ...sales.map(sale => sale.address)];
    Object.assign(projectGeocodes, restoreProjectGeocodes(pack.matches, addresses));
  }
  const salePoints = sales.map(sale => sale.location ?? projectGeocodes[addressKey(sale.address)]).filter(usablePoint);
  if (pack && !mapCoversPoints(pack.extent, salePoints)) pack = null;
  const changed = pack !== currentMap;
  if (changed) currentMap = pack ? { ...pack, matches: {} } : null;
  mapAssets.extent = activeMapExtent() ?? blankExtent;
  mapAssets.locations = mapPlacements();
  compSceneLayer = undefined;
  for (const option of mapLayerOptions) {
    option.disabled = false;
  }
  if (pack && !pack.layers[mapLayer]) setMapLayer(pack.layers.streets ? 'streets' : 'aerial');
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
        'No closed sales could be located. Use the U.S. Census batch panel or import latitude and longitude.' +
          (warnings.length ? ' ' + warnings.join('; ') : '')
      );
    }
    projectGeocodes = Object.assign(
      Object.create(null),
      Object.fromEntries([...matches].filter(([, point]) => usablePoint(point)))
    );
    writeProjectDraft();
    // Publish placements before imagery starts, including when every tile fails.
    useMapFile(currentMap);
    liveMapAllowed = true;
    selectPanel('map');
    if (mappedPositions.length) fitMappedSales();
    reportMapFile(warnings.join(' · '));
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
    ![1, 2].includes(pack.version) ||
    !extent ||
    !['xmin', 'ymin', 'xmax', 'ymax'].every((k) => Number.isFinite(extent[k])) ||
    extent.xmin >= extent.xmax ||
    extent.ymin >= extent.ymax ||
    !(pack.layers?.streets?.length || pack.layers?.aerial?.length) ||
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
    const selected = readSavedMap(JSON.parse(await file.text()));
    const known = sales.map(sale => sale.location ?? projectGeocodes[addressKey(sale.address)]).filter(usablePoint);
    if (!mapCoversPoints(selected.extent, known)) throw new Error('This map extent does not cover the located sales.');
    useMapFile(selected);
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
  const fileName = (currentImportName.replace(/\.[^.]+$/, '') || 'Market analysis') + '.market-map.json';
  let blob;
  try {
    const images = livePlan.filter(image => liveImages.has(image.url)).map(image => ({ ...image, ...liveImages.get(image.url) }));
    const pack = images.some(image => image.layer !== 'roads') ? makeOfflinePack(mapAssets.extent, images) : currentMap;
    if (!pack) throw new Error('Load imagery before saving a pack.');
    const count = Object.values(pack.layers).reduce((sum, tiles) => sum + tiles.length, 0);
    blob = new Blob([JSON.stringify({ ...pack, matches: projectGeocodes })], { type: 'application/json' });
    if (count > mapPackTiles || blob.size > mapPackBytes) throw new Error('The pack exceeds 64 tiles or 6 MB. Load a smaller viewport.');
    currentMap = pack;
    writeProjectDraft({ map: true });
  } catch (error) {
    mapStatus.textContent = error.message;
    liveMapStatus.textContent = error.message;
    return;
  }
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

const scenarioPicker = document.querySelector('#demo-scenario');
const demoQuickSwitch = document.querySelector('#demo-quick-switch');
const resumeProject = document.querySelector('#resume-project');
for (const scenario of demoScenarios) {
  scenarioPicker.add(new Option(scenario.name, scenario.id));
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'ui-segmented__option';
  pill.dataset.scenarioId = scenario.id;
  pill.textContent = scenario.name;
  pill.setAttribute('aria-pressed', 'false');
  pill.onclick = async () => {
    scenarioPicker.value = scenario.id;
    await loadSampleMarket(scenario);
    if (demoScenarioId === scenario.id) updateScenarioUrl(demoScenarioId);
  };
  demoQuickSwitch.append(pill);
}
let demoScenarioId = null;
let resumeDraftId = null;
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
  if (demoScenarioId || restoringProject || !projectDatabase) return Promise.resolve();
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
      tx.oncomplete = () => {
        if (activate) resumeDraftId = state.id;
        resolve();
      };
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
  for (const input of [projectNew, projectOpen, projectSave, loadSampleButton, scenarioPicker, resumeProject, projectNameInput, picker, chooseCsv, ...demoQuickSwitch.querySelectorAll('button')]) {
    input.disabled = busy;
  }
  resumeProject.hidden = !(demoScenarioId && resumeDraftId);
  document.querySelector('#edit-mapping').disabled = busy || !projectImport;
  document.querySelector('#paste-import').disabled = busy;
  updateCensusControls(busy);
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
  for (let offset = 0; offset !== null;) {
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
    offset = nextFeatureOffset(offset, data.features.length, pageSize, data.exceededTransferLimit);
  }
  return candidates;
}

function clearAddressLookup() {
  onlineAddressButton.hidden = true;
  onlineAddressNote.hidden = true;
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
    : 'Subject address saved. Use the county GIS lookup on Import to locate it.';
  subjectAddressInput.focus();
  useMapFile(currentMap);
}

async function findSubjectAddress(searchOpenStreetMap = false) {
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

  const localExact = matches.get(addressKey(entered));
  let lookups = [];
  if (online && searchOpenStreetMap) {
    lookups = [nominatimSubjectAddresses(entered, signal).then(items => ({ items, strict: false }))];
  } else if (online && !usablePoint(localExact?.point)) {
    lookups = relevantCounties.map(source =>
      countySubjectAddresses(source, house, signal).then(items => ({ items, strict: true }))
    );
  }
  const results = online ? await Promise.allSettled(lookups) : [];
  if (subjectLookup !== controller) return;
  subjectLookup = null;
  findSubjectAddressButton.disabled = false;
  for (const result of results) {
    if (result.status === 'fulfilled') {
      result.value.items.forEach((candidate) => add(matches, candidate, result.value.strict));
    }
  }
  onlineAddressButton.hidden = false;
  onlineAddressNote.hidden = location.protocol !== 'file:';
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
findSubjectAddressButton.onclick = () => findSubjectAddress();
onlineAddressButton.onclick = () => findSubjectAddress(true);

function setSubjectFields(subject) {
  restoreSubject(subject);
  setSubjectNumber(subjectPriceInput, subject.price);
  clearAddressLookup();
  subjectAddressInput.value = String(subject.address ?? '');
}

function resetProjectControls() {
  lastMapMode = 'map';
  model.value = 'linear';
  degree.value = '3';
  unit.value = 'percent';
  document.querySelector('#degree-control').hidden = true;
  document.querySelector('#unit-control').hidden = false;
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

function setProject(state, imported, pack, location = null, scenarioId = null) {
  const legacyProject = Boolean(imported && !imported.mapping && !scenarioId);
  const report = imported ? inspectCsv(imported.text, imported.mapping, imported.id, legacyProject) : null;
  if (report && !imported.mapping) imported = { ...imported, mapping: report.mapping };
  if (report) restoreCensusPoints(report.closedSales, imported.census);
  restoringProject = true;
  try {
    const previousDemo = demoScenarioId;
    demoScenarioId = scenarioId;
    if (previousDemo && !scenarioId) updateScenarioUrl(null);
    document.querySelector('#active-demo').hidden = !scenarioId;
    document.querySelector('#sample-badge').hidden = !scenarioId;
    if (scenarioId) {
      const activeScenario = scenarioById(scenarioId);
      scenarioPicker.value = scenarioId;
      document.querySelector('#active-demo-name').textContent = 'Demo · ' + activeScenario.name;
      document.querySelector('#active-demo-desc').textContent = activeScenario.description;
      for (const pill of demoQuickSwitch.querySelectorAll('button')) {
        pill.setAttribute('aria-pressed', String(pill.dataset.scenarioId === scenarioId));
      }
    }
    resetLiveMap();
    projectId = state?.id || crypto.randomUUID();
    projectFileName = state?.fileName || '';
    projectSaveLocation = location;
    projectNameInput.value = state?.name || '';
    userClearedProject = Boolean(state?.userCleared && !imported && !pack);
    projectImport = imported;
    document.querySelector('#census-parts').replaceChildren();
    importId = imported?.id ?? null;
    currentImportName = imported?.name || '';
    projectGeocodes = restoreProjectGeocodes(state?.geocodes, [
      state?.subject?.address, ...(report?.closedSales ?? []).map(sale => sale.address)
    ]);
    preferredView = 'import';
    sales = report?.closedSales ?? [];
    resetProjectControls();
    setSubjectFields(state?.subject ?? {});
    if (report) {
      showReport(report);
      status.textContent = '';
    } else {
      status.textContent = 'Choose a file, paste a table or open a demo to begin.';
      document.querySelector('#report').replaceChildren();
      for (const tab of [trendTab, shapeTab, mapTab, salesMode, comparableMode]) tab.disabled = true;
    }
    useMapFile(pack);
    if (currentMap) reportMapFile('Map restored with this project.');
    else if (pack) reportMapFile('Saved imagery does not cover the current sales.');
    else mapStatus.textContent = 'Open a saved map offline, or use the Map toolbar to load imagery for the visible area.';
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
    const requested = scenarioById(new URL(location.href).searchParams.get('case'));
    if (projectDatabase) {
      const active = await readImportRecord(projectDatabase, projectActiveKey);
      if (active) {
        const [state, imported, pack, folder] = requested
          ? [await readImportRecord(projectDatabase, projectDraftKey(active, 'settings'))]
          : await readProjectDraft(active);
        if (state && (state.hasWork || state.userCleared)) {
          resumeDraftId = active;
          if (!requested) {
            setProject(state, imported ?? null, pack ?? null, folder);
            return;
          }
        }
      }
    }
    restoringProject = false;
    await loadSampleMarket(requested || demoScenarios[0]);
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
    const csv = projectImport ? { name: projectImport.name, importId: projectImport.id, text: projectImport.text, mapping: projectImport.mapping, census: projectImport.census } : null;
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
    imported = { id: savedImportId, name, text, mapping: state.csv.mapping, census: state.csv.census };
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

function updateScenarioUrl(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('case', id);
  else url.searchParams.delete('case');
  try { history.replaceState(null, '', url); } catch { /* Local file history can be restricted. */ }
}

async function loadSampleMarket(scenario) {
  if (!scenario || projectTask || mapTask) return;
  lockProjectTask(true);
  try {
    const payload = window.__MARKETSLAB_SCENARIOS__[scenario.id];
    const text = await scenarioCsv(payload);
    const id = 'demo-' + scenario.id;
    const state = {
      name: scenario.name,
      subject: { ...scenario.subject, address: payload.address },
      geocodes: { [addressKey(payload.address)]: payload.point },
      chart: { importId: id, ...scenario.chart }
    };
    setProject(state, { id, name: scenario.file, text }, null, null, scenario.id);
    projectStatus.textContent = 'Demo · ' + scenario.description;
  } catch (error) {
    projectStatus.textContent = 'Could not open the demo. ' + error.message;
    if (!projectImport) selectPanel('import');
  } finally {
    lockProjectTask(false);
  }
}

loadSampleButton.onclick = async () => {
  const scenario = scenarioById(scenarioPicker.value);
  await loadSampleMarket(scenario);
  if (demoScenarioId === scenario?.id) updateScenarioUrl(demoScenarioId);
};
scenarioPicker.onchange = loadSampleButton.onclick;
resumeProject.onclick = async () => {
  if (projectTask || !resumeDraftId) return;
  lockProjectTask(true);
  try {
    const [state, imported, pack, folder] = await readProjectDraft(resumeDraftId);
    if (!state) throw new Error('This draft is unavailable.');
    setProject(state, imported ?? null, pack ?? null, folder);
  } catch (error) {
    projectStatus.textContent = 'Could not resume the project. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
};

chooseCsv.onclick = async () => {
  if (typeof showOpenFilePicker !== 'function') {
    picker.click();
    return;
  }
  const startIn = projectImport?.handle ?? projectSaveLocation;
  try {
    const [handle] = await showOpenFilePicker({
      ...(startIn ? { startIn } : { id: 'market-csv' }),
      types: [{ description: 'Market data or project', accept: { 'text/csv': ['.csv'], 'text/tab-separated-values': ['.tsv'], 'text/plain': ['.txt'], 'application/json': ['.json'] } }]
    });
    await importCsvFile(await handle.getFile(), handle);
  } catch (error) {
    if (error.name === 'SecurityError' || error.name === 'NotAllowedError') picker.click();
    else if (error.name !== 'AbortError') status.textContent = 'Could not open CSV. ' + error.message;
  }
};

async function importCsvFile(file, handle = null, remap = false, censusOnly = false) {
  if (!file || projectTask || mapTask || restoringProject) return;
  selectPanel('import');
  if (!/\.(?:csv|tsv|txt|market-project\.json)$/i.test(file.name) || !file.size) {
    status.textContent = 'Choose a non-empty CSV, TSV, text, or .market-project.json file.';
    return;
  }
  lockProjectTask(true);
  try {
    const text = await file.text();
    if (/\.market-project\.json$/i.test(file.name)) {
      await writeProjectDraft();
      hydrateProjectObject(JSON.parse(text), file.name);
      await writeProjectDraft({ csv:true, map:true, location:true, activate:true });
      return;
    }
    const censusResults = remap ? null : readCensusResults(text);
    if (censusResults) {
      await importCensusResults(censusResults);
      return;
    }
    if (censusOnly) throw new Error('Choose the headerless GeocodeResults.csv returned by Census.');
    const same = projectImport?.name === file.name && projectImport.text === text;
    if (same && !remap) {
      if (handle) {
        projectSaveLocation = null;
        projectImport = { ...projectImport, handle };
        await writeProjectDraft({ csv:true, location:true, activate:true });
      }
      status.textContent = 'This file is already loaded. Use Edit Column Mapping to change its interpretation.';
      return;
    }
    const id = same ? projectImport.id : crypto.randomUUID();
    const initial = inspectCsv(text, null, id);
    let prior = same ? projectImport.mapping : null;
    if (!prior) {
      try { prior = mappingForHeaders(initial, JSON.parse(localStorage.getItem('marketslab:mapping:' + initial.signature)), text); } catch {}
    }
    let report = prior ? inspectCsv(text, prior, id) : initial;
    if (remap || initial.needsMapping || report.needsMapping) {
      report = await chooseImportMapping(text, report, id);
      if (!report) return;
      try { localStorage.setItem('marketslab:mapping:' + report.signature, JSON.stringify({mapping:report.mapping, statuses:[...report.statuses.keys()]})); } catch {}
    }
    if (demoScenarioId && !same) setProject({userCleared:true}, null, null);
    userClearedProject = false;
    importId = id;
    currentImportName = file.name;
    projectSaveLocation = null;
    const oldColumns = projectImport?.mapping?.columns || {};
    const addressFields = ['address','street','streetNumber','dirPrefix','streetName','streetSuffix','dirSuffix','unit','city','state','zip'];
    const census = same && addressFields.every(key => oldColumns[key] === report.mapping.columns[key]) ? projectImport.census : null;
    document.querySelector('#census-parts').replaceChildren();
    projectImport = {id, name:file.name, text, handle, mapping:report.mapping, census};
    restoreCensusPoints(report.closedSales, census);
    showReport(report);
    status.textContent = 'Imported ' + report.closedSales.length.toLocaleString() + ' closed sales.';
    const relevant = [subjectPostalAddress(), ...sales.map(sale => sale.address)].map(address => addressKey(address));
    projectGeocodes = Object.assign(Object.create(null), Object.fromEntries(relevant.filter(k => projectGeocodes[k]).map(k => [k,projectGeocodes[k]])));
    resetMapForImport();
    if (currentMap) reportMapFile();
    await writeProjectDraft({csv:true, map:true, location:true, activate:true});
  } catch (error) {
    status.textContent = 'Could not import ' + file.name + '. ' + error.message;
  } finally {
    lockProjectTask(false);
  }
}

function restoreCensusPoints(rows, census) {
  for (const sale of rows) {
    const point = census?.matches?.[sale.rowId];
    if (!sale.location && usablePoint(point)) {
      sale.location = point;
      sale.locationSource = 'U.S. Census address-range estimate';
    }
  }
}

function missingCensusSales() {
  return sales.filter(sale => !usablePoint(sale.location) && !usablePoint(projectGeocodes[addressKey(sale.address)]));
}

function updateCensusControls(busy) {
  const missing = missingCensusSales();
  const census = projectImport?.census;
  const counts = { Exact:0, 'Non-Exact':0, Tie:0, 'No Match':0 };
  for (const sale of sales) {
    const q = census?.outcomes?.[sale.rowId];
    if (Object.hasOwn(counts,q)) counts[q]++;
  }
  const hasResults = Object.values(counts).some(n => n > 0);
  document.querySelector('#census-panel').hidden = !missing.length && !hasResults;
  document.querySelector('#census-summary').textContent = missing.length + ' closed sales lack coordinates. ' + missing.filter(s => !s.street).length + ' have no street to export.';
  document.querySelector('#census-quality').textContent = hasResults ? 'Match Quality Report · ' + Object.entries(counts).map(([label,n]) => label + ': ' + n).join(' · ') + '. Matched points are U.S. Census address-range estimates.' : '';
  document.querySelector('#census-export').disabled = busy || !missing.some(s => s.street);
  document.querySelector('#census-upload').disabled = busy;
  const unmatched = document.querySelector('#census-unmatched');
  unmatched.hidden = !hasResults;
  unmatched.disabled = busy || !unmatchedCensusSales(missing,census?.outcomes).some(s => s.street);
}

function exportCensusFiles(unmatched) {
  if (!projectImport || projectTask || mapTask) return;
  const census = projectImport.census ||= {};
  const batch = crypto.randomUUID().replaceAll('-','').slice(0,12);
  const missing = missingCensusSales();
  let parts;
  try {
    parts = makeCensusChunks(unmatched ? unmatchedCensusSales(missing,census.outcomes) : missing, batch);
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  census.batches = [...(census.batches || []),batch];
  const container = document.querySelector('#census-parts');
  container.replaceChildren();
  parts.forEach((part,i) => {
    const name = (unmatched ? 'Unmatched' : 'CensusBatch') + '-' + (i+1) + '.csv';
    const download = () => triggerDownload(new Blob([part],{type:'text/csv;charset=utf-8'}),name);
    if (parts.length === 1) download();
    else {
      const button = document.createElement('button');
      button.className = 'btn btn-secondary btn-small';
      button.textContent = 'Download ' + name;
      button.onclick = download;
      container.append(button);
    }
  });
  writeProjectDraft({csv:true});
}

async function importCensusResults(results) {
  if (!projectImport) throw new Error('Open the market project for this Census batch first.');
  const census = projectImport.census || {};
  const joined = joinCensusResults(missingCensusSales(),results,census.batches || []);
  if (!Object.keys(joined.outcomes).length) throw new Error('No result rows match an unresolved address in this project.');
  projectImport.census = {...census, matches:{...census.matches,...joined.matches}, outcomes:{...census.outcomes,...joined.outcomes}};
  restoreCensusPoints(sales,projectImport.census);
  document.querySelector('#census-parts').replaceChildren();
  useMapFile(currentMap);
  await writeProjectDraft({csv:true,map:true,activate:true});
  status.textContent = 'Imported Census results. ' + joined.skipped + ' already located, ambiguous, or unrelated row(s) skipped.';
}

document.querySelector('#census-export').onclick = () => exportCensusFiles(false);
document.querySelector('#census-unmatched').onclick = () => exportCensusFiles(true);
const censusFile = document.querySelector('#census-file');
document.querySelector('#census-upload').onclick = () => censusFile.click();
censusFile.onchange = () => {
  const file = censusFile.files[0];
  censusFile.value = '';
  importCsvFile(file,null,false,true);
};
document.querySelector('#edit-mapping').onclick = () => {
  if (projectImport) importCsvFile(new File([projectImport.text],projectImport.name),projectImport.handle,true);
};
const pasteDialog = document.querySelector('#paste-dialog');
const pasteData = document.querySelector('#paste-data');
function importPaste(text) {
  if (text.trim()) importCsvFile(new File([text],'Pasted rows.txt',{type:'text/plain'}));
}
document.querySelector('#paste-import').onclick = () => {
  pasteData.value = '';
  pasteDialog.returnValue = '';
  pasteDialog.showModal();
};
pasteDialog.addEventListener('close',() => { if (pasteDialog.returnValue === 'apply') importPaste(pasteData.value); });
window.addEventListener('paste',event => {
  if (preferredView !== 'import' || projectTask || mapTask || restoringProject || document.querySelector('dialog[open]') ||
      event.target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
  const text = event.clipboardData?.getData('text/plain');
  if (text?.trim()) { event.preventDefault(); importPaste(text); }
});
window.addEventListener('dragover',event => {
  if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
});
window.addEventListener('drop',event => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (document.querySelector('dialog[open]')) return;
  if (event.dataTransfer.files.length > 1) { selectPanel('import'); status.textContent = 'Drop one file at a time.'; return; }
  importCsvFile(event.dataTransfer.files[0]);
});

picker.addEventListener('change', () => {
  const file = picker.files[0];
  picker.value = '';
  return importCsvFile(file);
});

restoreImport();
