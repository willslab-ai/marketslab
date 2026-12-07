import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { gunzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

test('both distributions contain a working offline library graph and all three scenarios', () => {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
  const html = read('dist/marketslab.html');
  assert.equal(html, read('dist/index.html'));
  assert.ok(Buffer.byteLength(html) < 500_000);
  assert.doesNotMatch(html, /<!-- (?:INLINE_|BUILD_CSP)/);
  assert.doesNotMatch(html, /<(?:link|script)\b[^>]*(?:href|src)\s*=\s*["'](?:https?:)?\/\//i);
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  for (const source of scripts) new vm.Script(source);
  // Execute the actual emitted modules and app imports up to DOM startup.
  const bundle = scripts.at(-1);
  const boot = bundle.indexOf("const picker = document.querySelector('#csv')");
  assert.ok(boot > 0);
  const context = { window: {}, URL };
  vm.runInNewContext(bundle.slice(0, boot) + 'window.check = { inspectCsv, fitSales, verificationFit, addressKey }; })();', context);
  const embedded = context.window.__MARKETSLAB_SCENARIOS__;
  assert.deepEqual(Object.keys(embedded).sort(), ['inflection-turn', 'rural-acreage', 'sonoma-mixed']);
  for (const { gzip, file } of Object.values(embedded)) {
    const csv = gunzipSync(Buffer.from(gzip, 'base64')).toString('utf8');
    assert.equal(csv, read('dist/sample/' + file));
    const { closedSales } = context.window.check.inspectCsv(csv);
    assert.ok(closedSales.length >= 100);
    assert.ok(context.window.check.fitSales(closedSales));
    assert.ok(context.window.check.addressKey(closedSales[0].address));
  }
});
