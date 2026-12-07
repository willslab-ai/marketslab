import { mapWidth, mapHeight, insideExtent, addressKey } from './geocode.js';
import { rankCompCandidates, dayMs, distanceInMiles } from './stats.js';

export const mapSources = {
  streets: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/',
  aerial: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/',
  roads: 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/export'
};

const worldMeters = 2 * Math.PI * 6378137;
export const mapPackTiles = 64;
export const mapPackBytes = 6 * 1024 * 1024;

export function mapCoversPoints(extent, points) {
  return points.every(point => insideExtent(point, extent));
}

export function nextFeatureOffset(offset, count, requested, exceeded) {
  if (exceeded && !count) throw new Error('Incomplete county address results');
  return exceeded || (exceeded === undefined && count === requested) ? offset + count : null;
}

export function visibleMapImages(extent, view, layer) {
  const dx = (extent.xmax - extent.xmin) / mapWidth;
  const dy = (extent.ymax - extent.ymin) / mapHeight;
  const left = extent.xmin + view.x * dx;
  const right = left + view.width * dx;
  const top = extent.ymax - view.y * dy;
  const bottom = top - view.height * dy;
  let zoom = Math.max(0, Math.min(16, Math.round(Math.log2(worldMeters * mapWidth / (256 * (right - left))))));
  let span, x0, x1, y0, y1;
  while (true) {
    const limit = 2 ** zoom;
    span = worldMeters / limit;
    x0 = Math.max(0, Math.floor((left + worldMeters / 2) / span));
    x1 = Math.min(limit - 1, Math.ceil((right + worldMeters / 2) / span) - 1);
    y0 = Math.max(0, Math.floor((worldMeters / 2 - top) / span));
    y1 = Math.min(limit - 1, Math.ceil((worldMeters / 2 - bottom) / span) - 1);
    if (!zoom || (x1 - x0 + 1) * (y1 - y0 + 1) < mapPackTiles) break;
    zoom--;
  }
  const images = [];
  for (let row = y0; row <= y1; row++) {
    for (let col = x0; col <= x1; col++) {
      const x = (col * span - worldMeters / 2 - extent.xmin) / dx;
      const y = (extent.ymax - worldMeters / 2 + row * span) / dy;
      images.push({ layer, rect: [x, y, span / dx, span / dy], url: mapSources[layer] + [zoom, row, col].join('/') });
    }
  }
  if (layer === 'aerial') {
    const query = new URLSearchParams({
      bbox: [left, bottom, right, top].join(','), bboxSR: '3857', imageSR: '3857', f: 'image',
      size: mapWidth + ',' + mapHeight, format: 'png32', transparent: 'true', layers: 'show:2,6,8'
    });
    images.push({ layer: 'roads', rect: [view.x, view.y, view.width, view.height], url: mapSources.roads + '?' + query });
  }
  return images;
}

export function makeOfflinePack(extent, images) {
  if (!images.some(image => image.layer !== 'roads')) throw new Error('Load basemap tiles before saving this view.');
  if (images.length > mapPackTiles) throw new Error('Offline maps can contain up to 64 tiles.');
  const layers = {};
  let bytes = 0;
  for (const image of images) {
    bytes += image.bytes;
    if (bytes > mapPackBytes) throw new Error('Offline maps have a 6 MB limit.');
    (layers[image.layer] ??= []).push([...image.rect, image.href]);
  }
  const pack = { kind: 'market-analysis-map', version: 2, extent, layers, matches: {} };
  if (new Blob([JSON.stringify(pack)]).size > mapPackBytes) throw new Error('Offline maps have a 6 MB limit.');
  return pack;
}

export function rankFilteredComps(rows, { subjectKey, subjectLocation, subjectLiving, endDate, weights }) {
  const candidates = rows.filter(({ sale }) => !subjectKey || addressKey(sale.address) !== subjectKey);
  const located = candidates.filter(item => item.location).length;
  // Rank the entire selection on the same evidence. Missing coordinates never
  // earn a zero-distance advantage over a located sale.
  const available = [Boolean(subjectLocation && located && located === candidates.length), true,
    Boolean(subjectLiving && candidates.length && candidates.every(item => item.sale.living > 0))];
  let active = weights.map((weight, i) => available[i] ? weight : 0);
  if (!active.some(Boolean)) {
    // Fall back to nonspatial evidence when the requested factor is unavailable.
    active = [0, 1, Number(available[2])];
  }
  const total = active.reduce((sum, weight) => sum + weight, 0);
  const normalized = active.map(weight => weight / total);
  const metrics = candidates.map(item => ({
    ...item,
    distance: subjectLocation && item.location ? distanceInMiles(subjectLocation, item.location) : null,
    age: (endDate - item.sale.date) / dayMs,
    livingGap: subjectLiving && item.sale.living ? Math.abs(item.sale.living - subjectLiving) / subjectLiving : null
  }));
  const ranked = rankCompCandidates(metrics, normalized);
  const factors = ['Distance', 'Recency', 'Living area'].filter((name, i) => active[i]);
  return { ranked, factors, located };
}
