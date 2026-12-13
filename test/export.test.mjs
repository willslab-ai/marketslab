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

test('exhibit reports constant rates for linear fits and varying rates without monthly averages for polynomials', () => {
  const points = [100, 180, 120].map((price, i) => ({ date: Date.UTC(2026, 0, 1) + i * 30 * dayMs, price }));
  const linear = fitPolynomial(points, 1);
  const poly = fitPolynomial(points, 2);
  const other = verificationFit(points.map((p, i) => ({ days: i * 30, price: p.price })), 2);
  assert.equal(trendFitsAgree(poly, other, 2), true);
  assert.equal(trendFitsAgree(poly, { ...other, predict: (days) => other.predict(days) + days * (days - 60) }, 2), false);
  assert.deepEqual(fittedRates(linear, 'percent', true), { monthly: '+8.23%', period: '+16.22%' });
  assert.deepEqual(fittedRates(linear, 'dollars', true), { monthly: '+$10.15/SF', period: '+$20.00/SF' });

  const polyNarrative = marketNarrative({
    count: 3, market: 'competitive segment', measure: 'sale price per SF', filters: ['Living area 1,500–2,000 SF'],
    models: [{ label: 'Polynomial (2)', order: 2, fit: poly }], perSF: true, unit: 'percent'
  });
  assert.match(polyNarrative, /3 closed sales/);
  assert.match(polyNarrative, /Jan 1, 2026/);
  assert.match(polyNarrative, /Mar 2, 2026/);
  assert.match(polyNarrative, /Living area 1,500–2,000 SF/);
  assert.match(polyNarrative, /varies across the period/);
  assert.doesNotMatch(polyNarrative, /per month|over the period|\+20\.00%/);
  assert.match(polyNarrative, /R² = 1\.000/);

  const linearNarrative = marketNarrative({
    count: 3, market: 'market area', measure: 'sale price per SF', filters: [],
    models: [{ label: 'Linear', order: 1, fit: linear }], perSF: true, unit: 'percent'
  });
  assert.match(linearNarrative, /\+16\.22% over the period \(\+8\.23% per month on average\)/);
});
