export const THEME_MODES = ['dark', 'light', 'cyber'];
export const THEME_STORAGE_KEY = 'marketslab-theme-mode';

// Native SVG color primitives, in the original CSS filter order. Keep the
// stages separate so out-of-gamut colors clamp between operations.
function rgbTransfer(slope, offset) {
  return { type: 'matrix', values: [
    slope, 0, 0, 0, offset, 0, slope, 0, 0, offset, 0, 0, slope, 0, offset, 0, 0, 0, 1, 0
  ].join(' ') };
}
const invert = amount => rgbTransfer(1 - 2 * amount, amount);
const brightness = amount => rgbTransfer(amount, 0);
const contrast = amount => rgbTransfer(amount, (1 - amount) / 2);
const saturate = values => ({ type: 'saturate', values });
const hueRotate = values => ({ type: 'hueRotate', values });
const sepia = { type: 'matrix', values: '.393 .769 .189 0 0 .349 .686 .168 0 0 .272 .534 .131 0 0 0 0 0 1 0' };
const aerialTone = [brightness(0.95), contrast(1.14), saturate(1.16)];
const basemapTones = {
  light: { aerial: aerialTone },
  dark: { streets: [invert(0.9), hueRotate(180), brightness(0.92), contrast(1.06), saturate(0.85)], aerial: aerialTone },
  cyber: {
    streets: [invert(0.94), sepia, hueRotate(82), saturate(2.6), brightness(0.68), contrast(1.22)],
    aerial: [saturate(0.4), sepia, hueRotate(78), saturate(2.4), brightness(0.65), contrast(1.25)]
  }
};

export function basemapFilterStages(theme, layer) {
  return basemapTones[theme]?.[layer] ?? [];
}

export const THEME_LABELS = {
  dark: 'Dark',
  light: 'Light',
  cyber: 'Cyber'
};

export const CHART_PALETTES = {
  dark: {
    dot: '#4a9eff',
    dotOpacity: 0.78,
    bar: '#3b82f6',
    linear: '#f59e0b',
    linearStroke: '#f59e0b',
    polynomial: '#34d399',
    polynomialStroke: '#34d399',
    median: '#34d399',
    subject: '#f59e0b',
    grid: 'rgba(255, 255, 255, 0.09)',
    axis: '#768194',
    text: '#9aa4b5',
    mapCanvas: '#11141a',
    mapGrid: 'rgba(255, 255, 255, 0.07)',
    mapMissing: '#768194',
    mapBands: ['#3b82f6', '#38bdf8', '#34d399', '#f59e0b', '#f87171'],
    compBackgroundDot: '#768194',
    compPin: '#f59e0b',
    compPinText: '#0e1014',
    subjectPin: '#2563eb',
    subjectPinText: '#ffffff',
    pinStroke: '#0e1014'
  },
  light: {
    dot: '#2563eb',
    dotOpacity: 0.72,
    bar: '#2563eb',
    linear: '#d97706',
    linearStroke: '#d97706',
    polynomial: '#15803d',
    polynomialStroke: '#15803d',
    median: '#15803d',
    subject: '#d97706',
    grid: 'rgba(15, 23, 42, 0.10)',
    axis: '#6b7280',
    text: '#4b5563',
    mapCanvas: '#e5ebf2',
    mapGrid: 'rgba(15, 23, 42, 0.08)',
    mapMissing: '#6b7280',
    mapBands: ['#1d4ed8', '#0284c7', '#0d9488', '#d97706', '#dc2626'],
    compBackgroundDot: '#64748b',
    compPin: '#dc2626',
    compPinText: '#ffffff',
    subjectPin: '#2563eb',
    subjectPinText: '#ffffff',
    pinStroke: '#ffffff'
  },
  cyber: {
    dot: '#00ff66',
    dotOpacity: 0.82,
    bar: '#1fd85f',
    linear: '#d8ff3d',
    linearStroke: '#d8ff3d',
    polynomial: '#2dd4bf',
    polynomialStroke: '#2dd4bf',
    median: '#00ff66',
    subject: '#d8ff3d',
    grid: 'rgba(31, 216, 95, 0.20)',
    axis: '#4da96b',
    text: '#82d99a',
    mapCanvas: '#031208',
    mapGrid: 'rgba(31, 216, 95, 0.16)',
    mapMissing: '#4da96b',
    mapBands: ['#0d9488', '#1fd85f', '#00ff66', '#d8ff3d', '#ff4d6d'],
    compBackgroundDot: '#4da96b',
    compPin: '#d8ff3d',
    compPinText: '#010402',
    subjectPin: '#00ff66',
    subjectPinText: '#010402',
    pinStroke: '#010402'
  }
};

export function isThemeMode(value) {
  return typeof value === 'string' && THEME_MODES.includes(value);
}

export function getStoredThemeMode() {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (isThemeMode(saved)) return saved;
    }
  } catch {
    // Storage may be restricted in sandboxed/private contexts
  }
  return 'dark';
}

export function saveThemeMode(mode) {
  if (!isThemeMode(mode)) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function getActiveThemeMode() {
  if (typeof document !== 'undefined') {
    const mode = document.documentElement.dataset.theme;
    if (isThemeMode(mode)) return mode;
  }
  return 'dark';
}

export function applyThemeMode(mode) {
  const resolved = isThemeMode(mode) ? mode : 'dark';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
  }
  return resolved;
}

export function getChartColors(mode = getActiveThemeMode()) {
  return CHART_PALETTES[isThemeMode(mode) ? mode : 'dark'];
}
