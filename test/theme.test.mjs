import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_MODES,
  CHART_PALETTES,
  basemapFilterStages,
  isThemeMode,
  getChartColors
} from '../src/lib/theme.js';

test('supports Dark, Light, and Cyber themes matching AppraiserLab', () => {
  assert.deepEqual(THEME_MODES, ['dark', 'light', 'cyber']);
  for (const mode of THEME_MODES) {
    assert.equal(isThemeMode(mode), true);
    const palette = getChartColors(mode);
    assert.ok(palette && palette === CHART_PALETTES[mode]);
    assert.equal(palette.mapBands.length, 5);
    assert.ok(palette.dot && palette.linear && palette.polynomial && palette.grid && palette.mapCanvas);
  }
  assert.equal(isThemeMode('invalid'), false);
  assert.equal(getChartColors('unknown'), CHART_PALETTES.dark);
});

test('native basemap filters select each theme and leave roads and light streets untouched', () => {
  for (const mode of THEME_MODES) assert.deepEqual(basemapFilterStages(mode, 'roads'), []);
  assert.deepEqual(basemapFilterStages('light', 'streets'), []);
  assert.deepEqual(basemapFilterStages('dark', 'aerial'), basemapFilterStages('light', 'aerial'));
  for (const layer of ['streets', 'aerial']) {
    assert.notDeepEqual(basemapFilterStages('dark', layer), basemapFilterStages('cyber', layer));
    for (const theme of ['dark', 'cyber']) {
      const stages = basemapFilterStages(theme, layer);
      assert.ok(stages.length > 0);
      for (const stage of stages.filter(s => s.type === 'matrix')) {
        const values = stage.values.split(/\s+/).map(Number);
        assert.equal(values.length, 20);
        assert.ok(values.every(Number.isFinite));
        assert.deepEqual(values.slice(15), [0, 0, 0, 1, 0]);
      }
    }
  }
});

test('topographic paper whites darken and aerial imagery retains positive contrast', () => {
  // For neutral gray, saturation and hue rotation preserve luminance.
  function grayAfterMatrixStages(theme, layer, gray) {
    for (const { type, values } of basemapFilterStages(theme, layer)) {
      if (type !== 'matrix') continue;
      const [r, g, b, , offset] = values.split(/\s+/).map(Number);
      gray = Math.max(0, Math.min(1, gray * (r + g + b) + offset));
    }
    return gray;
  }
  assert.equal(grayAfterMatrixStages('light', 'streets', 1), 1);
  assert.ok(grayAfterMatrixStages('dark', 'streets', 1) < 0.1);
  assert.ok(grayAfterMatrixStages('dark', 'streets', 0) > 0.8);
  for (const theme of ['light', 'dark']) {
    assert.ok(grayAfterMatrixStages(theme, 'aerial', 0.75) > grayAfterMatrixStages(theme, 'aerial', 0.25));
  }
});
