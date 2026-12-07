import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_MODES,
  CHART_PALETTES,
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
