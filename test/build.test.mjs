import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

test('build produces valid standalone HTML with parseable inline script and sample payload', () => {
  execFileSync(process.execPath, [join(rootDir, 'scripts', 'build.mjs')], { stdio: 'pipe' });

  const indexHtml = readFileSync(join(rootDir, 'dist', 'index.html'), 'utf8');
  const standaloneHtml = readFileSync(join(rootDir, 'dist', 'marketslab.html'), 'utf8');
  assert.equal(indexHtml, standaloneHtml);
  assert.equal(indexHtml.includes('<!-- INLINE_STYLES -->'), false);
  assert.equal(indexHtml.includes('<!-- INLINE_SCRIPTS -->'), false);

  const scriptBlocks = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptBlocks.length >= 2, 'Expected early theme script and main app bundle');

  for (const [idx, match] of scriptBlocks.entries()) {
    assert.doesNotThrow(
      () => new vm.Script(match[1], { filename: `dist/index.html#script-${idx}` }),
      `Inline script #${idx} must be syntactically valid`
    );
  }

  const mainScript = scriptBlocks.at(-1)[1];
  assert.ok(mainScript.includes('window.__MARKETSLAB_SAMPLE_CSV__'));
  assert.ok(mainScript.includes('window.__MARKETSLAB_SAMPLE_META__'));
  assert.ok(mainScript.includes("unit: '$'"), "Literal unit: '$' must survive HTML assembly intact");
});
