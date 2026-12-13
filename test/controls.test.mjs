import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetPosition } from '../src/lib/controls.js';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

test('one Map entry exposes both modes over a single sales map', () => {
  const nav = html.match(/<nav class="view-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual(Array.from(nav.matchAll(/id="([a-z]+)-tab"/g), m => m[1]),
    ['import', 'subject', 'trend', 'shape', 'map']);
  const map = html.slice(html.indexOf('<section id="map-panel"'), html.indexOf('<dialog id="trend-verification"'));
  assert.match(map, /id="sales-mode"/);
  assert.match(map, /id="comp-mode"/);
  assert.equal(map.match(/id="sales-map"/g).length, 1);
  assert.match(map, /id="comp-results"[\s\S]*?<ol aria-label="Ranked comparable sales"/);
});

test('all analytical panels host the same filter group and have separate controls', () => {
  assert.equal(html.match(/id="shared-filters"/g).length, 1);
  for (const view of ['trend', 'shape', 'map']) {
    const sidebar = html.split('id="' + view + '-controls"')[1].split('</aside>')[0];
    assert.match(sidebar, /class="view-filter-slot"/);
  }
});

test('sheet responds to taps, ignores jitter and moves one position for short drags', () => {
  for (const [start, tap, up, down] of [[0, 1, 1, 0], [1, 0, 2, 0], [2, 0, 2, 1]]) {
    assert.equal(sheetPosition(start, 3, 800), tap);
    assert.equal(sheetPosition(start, 12, 800), start);
    assert.equal(sheetPosition(start, 120, 800), up);
    assert.equal(sheetPosition(start, -120, 800), down);
  }
});

test('long sheet drags can go directly between closed and expanded', () => {
  assert.equal(sheetPosition(0, 440, 800), 2);
  assert.equal(sheetPosition(2, -440, 800), 0);
});
