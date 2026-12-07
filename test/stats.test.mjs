import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayMs,
  fitSales,
  fitPolynomial,
  verificationFit,
  histogram,
  distanceInMiles,
  rankCompCandidates
} from '../src/lib/stats.js';

test('linear fitSales matches independent Householder verificationFit', () => {
  const start = Date.UTC(2025, 0, 1);
  const points = [
    { date: start, price: 800000 },
    { date: start + 30 * dayMs, price: 815000 },
    { date: start + 90 * dayMs, price: 828000 },
    { date: start + 180 * dayMs, price: 855000 },
    { date: start + 270 * dayMs, price: 879000 },
    { date: start + 365 * dayMs, price: 910000 }
  ];

  const primary = fitSales(points);
  const rows = points.map((p) => ({ days: (p.date - start) / dayMs, price: p.price }));
  const verify = verificationFit(rows, 1);

  assert.ok(primary && verify);
  assert.ok(Math.abs(primary.start - verify.start) < 1e-6);
  const primaryDaily = primary.change / ((primary.last - primary.first) / dayMs);
  assert.ok(Math.abs(primaryDaily - verify.daily) < 1e-6);
  assert.ok(verify.rSquared > 0.98 && verify.rSquared <= 1);
  assert.ok(Math.abs(primary.rSquared - verify.rSquared) < 1e-12);
});

test('Gram-Schmidt fitPolynomial matches Householder verificationFit across orders 2–5', () => {
  const start = Date.UTC(2025, 0, 1);
  const points = Array.from({ length: 24 }, (_, i) => {
    const days = i * 15;
    const price = 750000 + 220 * days - 0.15 * days * days + Math.sin(i) * 12000;
    return { date: start + days * dayMs, price };
  });
  const rows = points.map((p) => ({ days: (p.date - start) / dayMs, price: p.price }));

  for (const order of [2, 3, 4, 5]) {
    const primary = fitPolynomial(points, order);
    const verify = verificationFit(rows, order);
    assert.ok(primary && verify, `Order ${order} fit should succeed`);
    assert.ok(Math.abs(primary.rSquared - verify.rSquared) < 1e-12);
    for (const p of points) {
      const days = (p.date - start) / dayMs;
      assert.ok(
        Math.abs(primary.predict(p.date) - verify.predict(days)) < 1e-4,
        `Order ${order} prediction mismatch at day ${days}`
      );
    }
  }
});

test('both solvers reproduce a known two-sided Student t interval for the daily slope', () => {
  const points = [1, 3, 2, 5].map((price, index) => ({ price, date: index * dayMs }));
  const rows = points.map(({ date, price }) => ({ days: date / dayMs, price }));
  const margin = 4.3026527299 * Math.sqrt(2.7 / 2 / 5);
  for (const fit of [fitSales(points), fitPolynomial(points, 1), verificationFit(rows, 1)]) {
    assert.ok(Math.abs(fit.rSquared - (1 - 2.7 / 8.75)) < 1e-10);
    assert.ok(Math.abs(fit.slopeCI95[0] - (1.1 - margin)) < 1e-6);
    assert.ok(Math.abs(fit.slopeCI95[1] - (1.1 + margin)) < 1e-6);
  }
  for (const fit of [fitSales(points.slice(0, 2)), verificationFit(rows.slice(0, 2), 1)]) {
    assert.equal(fit.slopeCI95, null);
  }
  for (const fit of [
    fitSales(Array.from({ length: 12 }, (_, i) => ({ date: dayMs * i, price: 123.45 }))),
    verificationFit(Array.from({ length: 12 }, (_, days) => ({ days, price: 123.45 })), 1)
  ]) assert.equal(fit.rSquared, null);
});

test('histogram switches to logarithmic bins on heavily skewed lot sizes', () => {
  const lots = [4000, 5000, 6000, 7500, 8200, 9000, 11000, 43560, 120000];
  const result = histogram(lots, false, true);
  assert.equal(result.log, true);
  assert.equal(result.median, 8200);
  assert.equal(result.shown, lots.length);
});

test('distanceInMiles and rankCompCandidates handle ties deterministically', () => {
  // ~1 degree latitude ≈ 69.09 miles
  const d = distanceInMiles([-122.7, 38.0], [-122.7, 39.0]);
  assert.ok(d > 68.5 && d < 69.5);

  const ranked = rankCompCandidates(
    [
      { sale: { listing: 'A' }, distance: 0.2, age: 10, livingGap: 0.05 },
      { sale: { listing: 'B' }, distance: 0.2, age: 10, livingGap: 0.05 },
      { sale: { listing: 'C' }, distance: 1.5, age: 90, livingGap: 0.25 }
    ],
    [1 / 3, 1 / 3, 1 / 3]
  );
  assert.equal(ranked[0].sale.listing, 'A');
  assert.equal(ranked[1].sale.listing, 'B');
  assert.equal(ranked[0].score, ranked[1].score);
  assert.ok(ranked[2].score > ranked[0].score);
});
