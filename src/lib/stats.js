export const dayMs = 86400000;

export function pricePerSF(sale) {
  const value = sale.living > 0 ? sale.price / sale.living : 0;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function priceScale(highest) {
  const safeHighest = Math.max(1, highest || 1);
  const targetStep = safeHighest / 5;
  const scale = 10 ** Math.floor(Math.log10(targetStep));
  const step = scale * [1, 2, 2.5, 5, 10].find((value) => value >= targetStep / scale);
  const count = Math.ceil(safeHighest / step);
  return { step, count, max: step * count };
}

export function fitSales(points) {
  return fitPolynomial(points, 1);
}

// Two-sided 95% Student t critical values, indexed by residual degrees of freedom.
// Above 30 df, use the third-order expansion around the standard normal quantile.
function slopeInterval(daily, error, df, scaledR, spanDays) {
  if (df < 1) return null;
  const smallSample = [0, 12.706205, 4.302653, 3.182446, 2.776445, 2.570582, 2.446912,
    2.364624, 2.306004, 2.262157, 2.228139, 2.200985, 2.178813, 2.160369, 2.144787,
    2.131450, 2.119905, 2.109816, 2.100922, 2.093024, 2.085963, 2.079614, 2.073873,
    2.068658, 2.063899, 2.059539, 2.055529, 2.051831, 2.048407, 2.045230, 2.042272];
  const z = 1.959963985;
  const t = smallSample[df] ?? (z + (z ** 3 + z) / (4 * df)
    + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2)
    + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3));
  // The QR predictor spans [-1, 1]. Convert its coefficient uncertainty to dollars/day.
  const margin = t * Math.sqrt(error / df) / Math.abs(scaledR) * 2 / spanDays;
  return [daily - margin, daily + margin];
}

export function fitPolynomial(points, order) {
  const dates = points.map((point) => point.date);
  if (new Set(dates).size <= order) return null;
  const first = dates.reduce((a, b) => Math.min(a, b)), last = dates.reduce((a, b) => Math.max(a, b));
  const normalize = (date) => (2 * (date - first)) / (last - first) - 1;
  const x = dates.map(normalize);
  const y = points.map((point) => point.price);
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  const basis = [], matrix = [], projected = [];
  // Orthogonalize the scaled date powers (Gram-Schmidt QR) before solving least squares.
  for (let power = 0; power <= order; power++) {
    const column = x.map((value) => value ** power);
    for (let j = 0; j < power; j++) {
      const coefficient = dot(basis[j], column);
      matrix[j][power] = coefficient;
      for (let i = 0; i < column.length; i++) column[i] -= coefficient * basis[j][i];
    }
    const norm = Math.sqrt(dot(column, column));
    if (norm < 1e-10) return null;
    matrix[power] = [];
    matrix[power][power] = norm;
    basis[power] = column.map((value) => value / norm);
    projected[power] = dot(basis[power], y);
  }
  const coefficients = [];
  for (let i = order; i >= 0; i--) {
    let value = projected[i];
    for (let j = i + 1; j <= order; j++) value -= matrix[i][j] * coefficients[j];
    coefficients[i] = value / matrix[i][i];
  }
  const predict = (date) => coefficients.reduceRight((value, coefficient) => value * normalize(date) + coefficient, 0);
  const start = predict(first);
  const change = predict(last) - start;
  const spanDays = (last - first) / dayMs;
  const mean = y[0] + y.reduce((sum, value) => sum + (value - y[0]), 0) / y.length;
  const total = y.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const error = points.reduce((sum, { date, price }) => sum + (price - predict(date)) ** 2, 0);
  return {
    first, last, start, change, predict,
    rSquared: total > 0 ? 1 - error / total : null,
    slopeCI95: order === 1 ? slopeInterval(change / spanDays, error, y.length - 2, matrix[1][1], spanDays) : null
  };
}

// Independently fit rows using Householder reflections on the scaled elapsed-day powers.
export function verificationFit(rows, order) {
  if (new Set(rows.map((row) => row.days)).size <= order) return null;
  const span = rows.at(-1).days;
  if (!span) return null;
  const scale = (days) => (2 * days) / span - 1;
  const matrix = rows.map(({ days, price }) => [
    ...Array.from({ length: order + 1 }, (_, power) => scale(days) ** power),
    price
  ]);
  for (let column = 0; column <= order; column++) {
    const vector = matrix.slice(column).map((row) => row[column]);
    const length = Math.sqrt(vector.reduce((sum, value) => sum + value ** 2, 0));
    if (length < 1e-10) return null;
    vector[0] += Math.sign(vector[0] || 1) * length;
    const magnitude = vector.reduce((sum, value) => sum + value ** 2, 0);
    for (let target = column; target <= order + 1; target++) {
      const projection =
        (2 * vector.reduce((sum, value, index) => sum + value * matrix[column + index][target], 0)) / magnitude;
      for (let index = 0; index < vector.length; index++) {
        matrix[column + index][target] -= projection * vector[index];
      }
    }
  }
  const coefficients = Array(order + 1).fill(0);
  for (let index = order; index >= 0; index--) {
    const row = matrix[index];
    const known = coefficients.reduce((sum, value, column) => sum + row[column] * value, 0);
    coefficients[index] = (row[order + 1] - known) / row[index];
  }
  const predict = (days) => coefficients.reduceRight((value, coefficient) => value * scale(days) + coefficient, 0);
  const mean = rows[0].price + rows.reduce((sum, row) => sum + (row.price - rows[0].price), 0) / rows.length;
  const total = rows.reduce((sum, row) => sum + (row.price - mean) ** 2, 0);
  const error = rows.reduce((sum, row) => sum + (row.price - predict(row.days)) ** 2, 0);
  const start = predict(0);
  const daily = (predict(span) - start) / span;
  return {
    predict,
    start,
    daily,
    monthly: (daily * 365.2425) / 12,
    slopeCI95: order === 1 ? slopeInterval(daily, error, rows.length - 2, matrix[1][1], span) : null,
    rSquared: total > 0 ? 1 - error / total : null
  };
}

export function middleRange(sorted, central) {
  const tail = central ? Math.floor(sorted.length * 0.025) : 0;
  if (!tail) return sorted;
  const low = sorted[tail], high = sorted[sorted.length - 1 - tail];
  return sorted.filter((value) => value >= low && value <= high);
}

export function histogram(values, central, allowLog = false) {
  const sorted = [...values].sort((a, b) => a - b);
  const displayed = middleRange(sorted, central);
  const first = displayed[0], last = displayed.at(-1);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  if (allowLog && first > 0 && last / first > 20) {
    const power = Math.floor(Math.log2(first / 1000));
    const start = 1000 * 2 ** power;
    const counts = Array(Math.max(1, Math.ceil(Math.log2(last / start)))).fill(0);
    for (const value of displayed) {
      counts[Math.min(counts.length - 1, Math.floor(Math.log2(value / start)))]++;
    }
    return { counts, median, shown: displayed.length, boundary: (index) => start * 2 ** index, log: true };
  }
  const target = (last - first) / 10 || Math.max(1, first / 10);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = magnitude * [1, 2, 2.5, 5, 10].find((size) => size >= target / magnitude);
  const start = Math.floor(first / step) * step;
  const counts = Array(Math.max(1, Math.ceil((last - start) / step))).fill(0);
  for (const value of displayed) counts[Math.min(counts.length - 1, Math.floor((value - start) / step))]++;
  return { step, counts, median, shown: displayed.length, boundary: (index) => start + index * step, log: false };
}

export function distanceInMiles([lonA, latA], [lonB, latB]) {
  const radians = Math.PI / 180;
  const a =
    Math.sin(((latB - latA) * radians) / 2) ** 2 +
    Math.cos(latA * radians) * Math.cos(latB * radians) * Math.sin(((lonB - lonA) * radians) / 2) ** 2;
  return 3958.76 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function rankCompCandidates(candidates, weights) {
  // Average tied ranks give equal values equal penalties. Each metric spans the same scale.
  const ranked = candidates.map((candidate) => ({ ...candidate, score: 0 }));
  for (const [index, metric] of ['distance', 'age', 'livingGap'].entries()) {
    if (!weights[index]) continue;
    const sorted = [...ranked].sort((a, b) => a[metric] - b[metric]);
    for (let first = 0; first < sorted.length; ) {
      let end = first + 1;
      while (end < sorted.length && sorted[end][metric] === sorted[first][metric]) end++;
      const penalty = sorted.length > 1 ? (first + end - 1) / (2 * (sorted.length - 1)) : 0;
      for (let i = first; i < end; i++) sorted[i].score += 100 * weights[index] * penalty;
      first = end;
    }
  }
  return ranked.sort(
    (a, b) =>
      a.score - b.score ||
      weights[0] * (a.distance - b.distance) ||
      weights[1] * (a.age - b.age) ||
      weights[2] * (a.livingGap - b.livingGap) ||
      String(a.sale.listing ?? '').localeCompare(String(b.sale.listing ?? '')) ||
      String(a.sale.rowId ?? '').localeCompare(String(b.sale.rowId ?? ''))
  );
}
