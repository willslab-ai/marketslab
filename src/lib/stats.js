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
  if (!points.length) return null;
  const first = Math.min(...points.map((point) => point.date));
  const last = Math.max(...points.map((point) => point.date));
  const span = last - first;
  if (!span) return null;
  const meanX = points.reduce((sum, point) => sum + (point.date - first) / span, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.price, 0) / points.length;
  let cross = 0, squared = 0;
  for (const point of points) {
    const dx = (point.date - first) / span - meanX;
    cross += dx * (point.price - meanY);
    squared += dx * dx;
  }
  const change = cross / squared;
  return { first, last, start: meanY - change * meanX, change };
}

export function fitPolynomial(points, order) {
  const dates = points.map((point) => point.date);
  if (new Set(dates).size <= order) return null;
  const first = Math.min(...dates), last = Math.max(...dates);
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
  return { first, last, start, change: predict(last) - start, predict };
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
  const mean = rows.reduce((sum, row) => sum + row.price, 0) / rows.length;
  const total = rows.reduce((sum, row) => sum + (row.price - mean) ** 2, 0);
  const error = rows.reduce((sum, row) => sum + (row.price - predict(row.days)) ** 2, 0);
  const start = predict(0);
  const daily = (predict(span) - start) / span;
  return {
    predict,
    start,
    daily,
    monthly: (daily * 365.2425) / 12,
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
      a.distance - b.distance ||
      a.age - b.age ||
      a.livingGap - b.livingGap ||
      a.sale.listing.localeCompare(b.sale.listing)
  );
}
