import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPolynomial, verificationFit, dayMs } from '../src/lib/stats.js';
import { fittedRates, marketNarrative, trendFitsAgree, localChartPaint } from '../src/lib/export.js';

test('exported map paint references resolve inside the standalone SVG, including from offline folders with parentheses', () => {
  assert.equal(localChartPaint('url("file:///Users/test/Maps%20(offline)/marketslab.html#basemap-tone")'), 'url(#basemap-tone)');
  assert.equal(localChartPaint("url('https://example.test/map?case=demo#map-dot-halo-2')"), 'url(#map-dot-halo-2)');
  assert.equal(localChartPaint('url(#basemap-tone)'), 'url(#basemap-tone)');
  assert.equal(localChartPaint('rgb(210, 220, 230)'), 'rgb(210, 220, 230)');
});

test('exhibit uses net polynomial endpoint rates, the included dates and the active filters', () => {
  const points = [100, 180, 120].map((price, i) => ({ date: Date.UTC(2026, 0, 1) + i * 30 * dayMs, price }));
  const fit = fitPolynomial(points, 2);
  const other = verificationFit(points.map((p, i) => ({ days: i * 30, price: p.price })), 2);
  assert.equal(trendFitsAgree(fit, other, 2), true);
  assert.equal(trendFitsAgree(fit, { ...other, predict: (days) => other.predict(days) + days * (days - 60) }, 2), false);
  assert.deepEqual(fittedRates(fit, 'percent', true), { monthly: '+10.15%', period: '+20.00%' });
  assert.deepEqual(fittedRates(fit, 'dollars', true), { monthly: '+$10.15/SF', period: '+$20.00/SF' });
  const narrative = marketNarrative({
    count: 3, market: 'competitive segment', measure: 'sale price per SF', filters: ['Living area 1,500–2,000 SF'],
    models: [{ label: 'Polynomial (2)', order: 2, fit }], perSF: true, unit: 'percent'
  });
  assert.match(narrative, /3 closed sales/);
  assert.match(narrative, /Jan 1, 2026/);
  assert.match(narrative, /Mar 2, 2026/);
  assert.match(narrative, /Living area 1,500–2,000 SF/);
  assert.match(narrative, /\+20\.00%/);
  assert.match(narrative, /R² = 1\.000/);
});
