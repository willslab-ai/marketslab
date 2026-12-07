import test from 'node:test';
import assert from 'node:assert/strict';
import { mapWidth, mapHeight } from '../src/lib/geocode.js';
import { createMapGesture, mapSurfacePoint } from '../src/lib/map-viewport.js';

const full = { x: 0, y: 0, width: mapWidth, height: mapHeight };
const half = { x: 360, y: 225, width: 720, height: 450 };
const point = (x, y) => ({ x, y });

test('screen points account for both portrait and landscape SVG letterboxing', () => {
  const portrait = { left: 10, top: 20, width: 360, height: 600 };
  assert.deepEqual(mapSurfacePoint(portrait, 190, 320), point(720, 450));
  assert.deepEqual(mapSurfacePoint(portrait, 10, 207.5), point(0, 0));
  const wide = { left: 10, top: 20, width: 800, height: 225 };
  assert.deepEqual(mapSurfacePoint(wide, 230, 20), point(0, 0));
  assert.equal(mapSurfacePoint({ ...wide, width: 0 }, 0, 0), null);
});

test('one to two to one finger locks the moving midpoint and resumes pan without jumping', () => {
  const gesture = createMapGesture();
  gesture.start(4, point(300, 350), full);
  assert.deepEqual(gesture.move(4, point(400, 350)), full);
  gesture.start(9, point(800, 350), full);
  // The original center (600,350) must now lie at surface point (700,400).
  gesture.move(4, point(300, 400));
  const zoomed = gesture.move(9, point(1100, 400));
  assert.deepEqual(zoomed, { x: 250, y: 150, width: 720, height: 450 });
  assert.ok(gesture.end(4, zoomed));
  assert.equal(gesture.size, 1);
  assert.deepEqual(gesture.move(9, point(1100, 400)), zoomed);
  const panned = gesture.move(9, point(1000, 380));
  assert.deepEqual(panned, { ...zoomed, x: 300, y: 160 });
  assert.ok(gesture.end(9, panned));
  assert.equal(gesture.size, 0);
  assert.equal(gesture.end(9, panned), false);
  assert.equal(gesture.move(9, point(10, 20)), null);
});

test('pure two-finger translation keeps scale and contraction restores full extent', () => {
  const gesture = createMapGesture();
  gesture.start(1, point(300, 200), half);
  gesture.start(2, point(700, 200), half);
  gesture.move(1, point(380, 240));
  assert.deepEqual(gesture.move(2, point(780, 240)), { ...half, x: 320, y: 205 });
  assert.deepEqual(gesture.move(2, point(480, 240)), full);
});

test('clamps zoom and pan at map limits and handles coincident fingers', () => {
  const gesture = createMapGesture();
  gesture.start(1, point(720, 450), half);
  gesture.start(2, point(720, 450), half);
  assert.deepEqual(gesture.move(2, point(721, 450)), { ...half, x: 359.75 });
  const closest = gesture.move(2, point(1440, 450));
  assert.equal(closest.width, mapWidth / 96);
  gesture.end(2, closest);
  const corner = gesture.move(1, point(-100000, 100000));
  assert.equal(corner.x, mapWidth - closest.width);
  assert.equal(corner.y, 0);
});

test('third contact leaves the active pair stable and can replace a canceled contact', () => {
  const gesture = createMapGesture();
  gesture.start(1, point(350, 400), half);
  gesture.start(2, point(750, 400), half);
  gesture.start(3, point(1100, 400), half);
  assert.equal(gesture.move(3, point(1150, 400)), null);
  const zoomed = gesture.move(2, point(950, 400));
  gesture.end(1, zoomed);
  assert.deepEqual(gesture.move(3, point(1150, 400)), zoomed);
  assert.ok(gesture.move(3, point(1250, 400)).width < zoomed.width);
});

test('adding a second finger to a moving one-finger pan anchors at the current view', () => {
  const gesture = createMapGesture();
  gesture.start(1, point(120, 90), half);
  const moved = gesture.move(1, point(180, 110));
  assert.deepEqual(moved, { ...half, x: 330, y: 215 });
  gesture.start(2, point(300, 110), moved);
  assert.deepEqual(gesture.move(2, point(300, 110)), moved);
  const zoomed = gesture.move(2, point(420, 110));
  assert.deepEqual(zoomed, { x: 375, y: 242.5, width: 360, height: 225 });
  gesture.end(2, zoomed);
  // An implicit capture loss can follow the matching pointerup.
  assert.equal(gesture.end(2, zoomed), false);
  assert.deepEqual(gesture.move(1, point(140, 110)), { ...zoomed, x: 385 });
});

test('contacts can meet, return to full extent, separate again, and start a fresh gesture', () => {
  const gesture = createMapGesture();
  gesture.start(11, point(500, 400), half);
  gesture.start(12, point(650, 400), half);
  assert.deepEqual(gesture.move(12, point(500, 400)), full);
  assert.deepEqual(gesture.move(12, point(650, 400)), half);
  assert.ok(gesture.end(12, half));
  assert.ok(gesture.end(11, half));
  gesture.start(11, point(0, 0), full);
  assert.deepEqual(gesture.move(11, point(0, 0)), full);
});
