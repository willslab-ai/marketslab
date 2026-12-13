import { dayMs } from './stats.js';

const exhibitDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function fittedRates(fit, unit, perSF) {
  const months = (fit.last - fit.first) / dayMs / (365.2425 / 12);
  function format(delta) {
    const sign = delta < 0 ? '−' : '+';
    if (unit === 'percent') return fit.start > 0 ? sign + (100 * Math.abs(delta) / fit.start).toFixed(2) + '%' : null;
    return sign + Math.abs(delta).toLocaleString('en-US', {
      style: 'currency', currency: 'USD', minimumFractionDigits: perSF ? 2 : 0, maximumFractionDigits: perSF ? 2 : 0
    }) + (perSF ? '/SF' : '');
  }
  return { monthly: format(fit.change / months), period: format(fit.change) };
}

export function marketNarrative({ count, market, measure, filters, models, perSF, unit }) {
  const fitted = models.filter(({ fit }) => fit);
  if (!fitted.length) return '';
  const { first, last } = fitted[0].fit;
  const span = exhibitDate.format(first) + ' through ' + exhibitDate.format(last);
  const text = ['The ' + market + ' analysis of ' + measure + ' includes ' + count.toLocaleString('en-US') + ' closed sales from ' + span + '.'];
  if (filters.length) text.push('Applied filters include ' + filters.join(', ') + '.');
  for (const { label, order = 1, fit } of fitted) {
    const r2 = fit.rSquared === null ? 'R² is undefined for constant values.' : 'R² = ' + fit.rSquared.toFixed(3) + '.';
    if (order > 1) {
      text.push('The ' + label.toLowerCase() + ' fit shows a curved trend whose rate of change varies across the period. ' + r2);
      continue;
    }
    const { period, monthly } = fittedRates(fit, unit, perSF);
    const change = period ? 'shows a net change of ' + period + ' over the period (' + monthly + ' per month on average).'
      : 'starts at a nonpositive fitted value, so percentage change is unavailable.';
    text.push('The ' + label.toLowerCase() + ' fit ' + change + ' ' + r2);
  }
  return text.join(' ');
}

export function trendFitsAgree(primary, independent, order) {
  if (!primary || !independent) return false;
  const close = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
  if ((primary.rSquared === null) !== (independent.rSquared === null) || !close(primary.rSquared, independent.rSquared)) return false;
  // Agreement at order + 1 distinct dates checks the entire fitted polynomial.
  for (let i = 0; i <= order; i++) {
    const elapsed = (primary.last - primary.first) * i / order;
    if (!close(primary.predict(primary.first + elapsed), independent.predict(elapsed / dayMs))) return false;
  }
  return true;
}

const chartPaintProperties = [
  'color', 'display', 'visibility', 'opacity', 'filter', 'fill', 'fill-opacity', 'stroke', 'stroke-opacity', 'stroke-width',
  'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'vector-effect', 'font-family', 'font-size', 'font-weight',
  'text-anchor', 'dominant-baseline', 'paint-order', 'clip-path', 'stop-color', 'stop-opacity'
];

export function localChartPaint(value) {
  // A quoted file URL may contain literal parentheses in its directory name.
  return value.replace(/url\((?:"[^"]*#|'[^']*#|[^()"'\s]*#)([^"'\s)]+)["']?\)/g, 'url(#$1)');
}

export async function chartPng(svg) {
  const copy = svg.cloneNode(true);
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  originals.forEach((node, i) => {
    if (node.localName === 'title') {
      copies[i].remove();
      return;
    }
    const computed = getComputedStyle(node);
    for (const property of chartPaintProperties) {
      const value = computed.getPropertyValue(property);
      // Preserve native SVG filter attributes if WebKit reports computed CSS filter as none.
      if (property === 'filter' && (!value || value === 'none') && node.hasAttribute('filter')) continue;
      // A browser may resolve a local SVG paint or clipping reference to the page URL.
      copies[i].style.setProperty(property, localChartPaint(value));
    }
    if (node.localName === 'circle') copies[i].style.setProperty('r', computed.getPropertyValue('r'));
  });
  for (const tile of copy.querySelectorAll('image')) {
    const href = tile.getAttribute('href');
    if (href?.startsWith('data:image/')) continue;
    if (!href?.startsWith('blob:')) throw new Error('Map imagery is still loading.');
    const blob = await (await fetch(href)).blob();
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    tile.setAttribute('href', data);
  }
  const box = svg.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width)), height = Math.max(1, Math.round(box.height));
  copy.setAttribute('width', width);
  copy.setAttribute('height', height);
  const source = new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 2 * width;
    canvas.height = 2 * height;
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-bg-primary').trim();
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('Could not render this PNG.')), 'image/png'
    ));
  } finally {
    URL.revokeObjectURL(url);
  }
}
