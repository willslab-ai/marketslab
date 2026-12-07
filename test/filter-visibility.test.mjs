import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getVisibleFilters } from '../src/lib/filter-visibility.js';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
const keys = ['date', 'marketPrice', 'marketPerSf', 'segmentPrice', 'segmentPerSf'];

for (const view of ['trend', 'shape', 'map', 'comps', 'subject', 'import']) {
  for (const segment of [false, true]) {
    test(view + ' filter visibility with segment ' + segment, () => {
      let expected = [];
      if (['shape', 'map', 'comps'].includes(view)) expected = ['date', 'marketPrice'];
      if (view === 'trend') expected = segment
        ? ['date', 'segmentPrice', 'segmentPerSf']
        : ['date', 'marketPrice', 'marketPerSf'];
      assert.deepEqual(getVisibleFilters(view, segment),
        Object.fromEntries(keys.map(key => [key, expected.includes(key)])));
    });
  }
}

for (const [panel, heroes] of [
  ['trend', ['id="trend-plot"', 'id="trend-secondary-plot"']],
  ['shape', ['class="shape-grid"']],
  ['map', ['class="map-viewport"']]
]) {
  test(panel + ' visuals precede the filter slot inside the panel', () => {
    const start = html.indexOf('<section id="' + panel + '-panel"');
    assert.ok(start >= 0);
    const content = html.slice(start, html.indexOf('</section>', start));
    const slot = content.indexOf('class="view-filter-slot"');
    assert.ok(slot >= 0);
    for (const hero of heroes) {
      assert.ok(content.indexOf(hero) >= 0);
      assert.ok(content.indexOf(hero) < slot);
    }
  });
}

test('demo chip follows every analytical panel and precedes the footer', () => {
  const chip = html.indexOf('id="active-demo"');
  for (const panel of ['trend', 'shape', 'map']) {
    const start = html.indexOf('id="' + panel + '-panel"');
    const end = html.indexOf('</section>', start);
    assert.ok(start >= 0 && end > start && chip > end);
  }
  assert.ok(chip < html.indexOf('<footer class="app-footer"'));
});
