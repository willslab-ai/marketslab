import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { demoScenarios, scenarioById, scenarioCsv } from '../src/lib/scenarios.js';
import { inspectCsv, parseCsv } from '../src/lib/csv.js';
import { fitSales, fitPolynomial, histogram, dayMs } from '../src/lib/stats.js';

const csvText = file => readFileSync(new URL('../sample-data/' + file, import.meta.url), 'utf8');

test('demo routes accept only known cases and decode their embedded CSVs offline', async () => {
  assert.equal(scenarioById('__proto__'), undefined);
  assert.equal(scenarioById('../somewhere'), undefined);
  for (const scenario of demoScenarios) {
    assert.equal(scenarioById(scenario.id), scenario);
    const text = csvText(scenario.file);
    assert.equal(await scenarioCsv({ gzip: gzipSync(text).toString('base64') }), text);
  }
  await assert.rejects(scenarioCsv({ gzip: 'bad' }));
});

test('scenario geometry comes from the public snapshot and each default exhibits its intended behavior', () => {
  const [mixed, turn, rural] = demoScenarios.map(scenario => csvText(scenario.file));
  const signature = row => JSON.stringify([row[1], row[10], row[11]]);
  const points = new Set(parseCsv(mixed).slice(1).map(signature));
  for (const csv of [turn, rural]) {
    const rows = parseCsv(csv).slice(1);
    assert.ok(rows.every(row => points.has(signature(row))));
    assert.equal(new Set(rows.map(signature)).size, rows.length);
  }
  const sales = inspectCsv(mixed).closedSales;
  const rate = list => {
    const fit = fitSales(list);
    return (100 * fit.change / fit.start * dayMs * 365.2425 / (12 * (fit.last - fit.first))).toFixed(2);
  };
  assert.equal(sales.length, 400);
  assert.equal(rate(sales), '0.45');
  assert.equal(rate(sales.filter(s => Math.abs(s.living - 2240) <= 336 && Math.abs(s.lot - 8600) <= 2150)), '0.33');
  const boom = inspectCsv(turn).closedSales;
  const curve = fitPolynomial(boom, 2);
  assert.ok(curve.rSquared > fitSales(boom).rSquared + 0.3);
  assert.ok(curve.predict(curve.first * 0.35 + curve.last * 0.65) > curve.predict(curve.last));
  const lots = inspectCsv(rural).closedSales.map(s => s.lot);
  assert.equal(histogram(lots, false, true).log, true);
  assert.equal(Math.min(...lots), 6534);
  assert.equal(Math.max(...lots), 653400);
  assert.equal(parseCsv(rural).filter(row => row.at(-1).includes('non-arm')).length, 2);
});
