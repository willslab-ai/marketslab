import test from 'node:test';
import assert from 'node:assert/strict';
import { extentFor, mapWidth, mapHeight } from '../src/lib/geocode.js';
import { visibleMapImages, makeOfflinePack, rankFilteredComps, nextFeatureOffset, mapCoversPoints } from '../src/lib/map-layers.js';

const extent = extentFor([[-122.71, 38.44], [-122.66, 38.49]]);
const view = { x: 0, y: 0, width: mapWidth, height: mapHeight };

test('USGS tiles meet at their edges in SVG coordinates and cap overzoom at 16', () => {
  const images = visibleMapImages(extent, view, 'streets');
  assert.ok(images.length > 1 && images.length <= 64);
  assert.match(images[0].url, /USGSTopo\/MapServer\/tile\/\d+\/\d+\/\d+$/);
  const [x, y, w] = images[0].rect;
  assert.ok(x <= 0 && y <= 0);
  assert.ok(Math.abs(images[1].rect[0] - (x + w)) < 0.0001);
  const zoomed = visibleMapImages(extent, { ...view, width: 1.6, height: 1 }, 'aerial');
  assert.match(zoomed[0].url, /USGSImageryOnly\/MapServer\/tile\/16\//);
  assert.equal(zoomed.filter(image => image.layer === 'roads').length, 1);
  assert.ok(zoomed.at(-1).url.includes('transparent=true'));
});

test('offline packs enforce both limits and preserve placement and image data', () => {
  const tile = { layer: 'streets', rect: [0, 0, 256, 256], href: 'data:image/png;base64,YQ==', bytes: 1 };
  assert.equal(makeOfflinePack(extent, [tile]).layers.streets[0][4], tile.href);
  assert.throws(() => makeOfflinePack(extent, Array(65).fill(tile)), /64/);
  assert.throws(() => makeOfflinePack(extent, [{ ...tile, bytes: 6 * 1024 * 1024 + 1 }]), /6 MB/);
});

test('stale extents are rejected and truncated GIS pages advance by actual feature count', () => {
  assert.ok(mapCoversPoints(extent, [[-122.71, 38.44]]));
  assert.ok(!mapCoversPoints(extent, [[-74, 40.73]]));
  assert.equal(nextFeatureOffset(0, 250, 1000, true), 250);
  assert.equal(nextFeatureOffset(250, 100, 1000, false), null);
  assert.equal(nextFeatureOffset(0, 1000, 1000, undefined), 1000);
  assert.throws(() => nextFeatureOffset(0, 0, 1000, true), /incomplete/i);
});

test('coordinate-free comps rank all filtered sales with comparable available factors', () => {
  const rows = [
    { sale: { listing: 'A', living: 1500, date: 0 } , location: [-75, 40] },
    { sale: { listing: 'B', living: 1000, date: 86400000 }, location: null }
  ];
  const args = { subjectKey: '', subjectLocation: [-75, 40], subjectLiving: 1000, endDate: 86400000 };
  for (const weights of [[0.5, 0.25, 0.25], [0, 0.5, 0.5]]) {
    const { ranked, factors } = rankFilteredComps(rows, { ...args, weights });
    assert.deepEqual(ranked.map(item => item.sale.listing), ['B', 'A']);
    assert.deepEqual(factors, ['Recency', 'Living area']);
    assert.equal(ranked[0].distance, null);
  }
  assert.deepEqual(rankFilteredComps(rows, { ...args, weights: [1, 0, 0], subjectLocation: null }).factors, ['Recency', 'Living area']);
});

test('missing living areas never reactivate a zero-weight distance factor', () => {
  const rows = [{sale: {listing: 'A', date: 0}, location: [-75, 40]}];
  const result = rankFilteredComps(rows, { weights: [0, 0, 1], subjectLocation: [-75, 40], endDate: 0 });
  assert.deepEqual(result.factors, ['Recency']);
});
