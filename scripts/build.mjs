import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const srcDir = join(rootDir, 'src');
const sampleDir = join(rootDir, 'sample-data');
const distDir = join(rootDir, 'dist');
const distSampleDir = join(distDir, 'sample');

mkdirSync(distSampleDir, { recursive: true });

function stripModuleSyntax(code) {
  // Remove static ES import blocks referencing local ./lib/ or sibling modules
  let out = code.replace(/^import\s+[\s\S]*?from\s+['"]\.\/[^'"]+['"];\r?\n?/gm, '');
  // Strip leading `export ` keyword on declarations
  out = out.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '');
  return out.trim();
}

const moduleOrder = [
  join(srcDir, 'lib', 'theme.js'),
  join(srcDir, 'lib', 'csv.js'),
  join(srcDir, 'lib', 'stats.js'),
  join(srcDir, 'lib', 'geocode.js'),
  join(srcDir, 'app.js')
];

const bundledParts = moduleOrder.map((filePath) => {
  const rel = filePath.slice(rootDir.length + 1).replace(/\\/g, '/');
  return `/* === ${rel} === */\n${stripModuleSyntax(readFileSync(filePath, 'utf8'))}`;
});

// Embed lightweight synthetic CSV + sample subject metadata for offline file:// fallback
let sampleEmbed = '';
const sampleCsvPath = join(sampleDir, 'sonoma-synthetic-sample.csv');
const sampleProjectPath = join(sampleDir, 'sonoma-synthetic-sample.market-project.json');
if (existsSync(sampleCsvPath)) {
  const csvText = readFileSync(sampleCsvPath, 'utf8');
  let meta = { name: 'Sonoma Synthetic Demo', subject: {}, geocodes: {} };
  if (existsSync(sampleProjectPath)) {
    const proj = JSON.parse(readFileSync(sampleProjectPath, 'utf8'));
    meta = {
      name: proj.name,
      subject: proj.subject,
      geocodes: proj.geocodes
    };
  }
  sampleEmbed =
    `window.__MARKETSLAB_SAMPLE_CSV__ = ${JSON.stringify(csvText)};\n` +
    `window.__MARKETSLAB_SAMPLE_META__ = ${JSON.stringify(meta)};\n`;
}

const bundledJs = `(() => {\n'use strict';\n${sampleEmbed}\n${bundledParts.join('\n\n')}\n})();`;

// Syntax-validate the bundled script before writing
new vm.Script(bundledJs, { filename: 'marketslab.bundle.js' });

const css = readFileSync(join(srcDir, 'styles.css'), 'utf8').trim();
const htmlTemplate = readFileSync(join(srcDir, 'index.html'), 'utf8');

// Escape </script> defensively inside inline script payload
const safeJs = bundledJs.replace(/<\/script>/gi, '<\\/script>');
// Use callback replacers so $ patterns (e.g. unit: '$') are never interpolated by String.prototype.replace
const outputHtml = htmlTemplate
  .replace('<!-- INLINE_STYLES -->', () => `<style>\n${css}\n  </style>`)
  .replace('<!-- INLINE_SCRIPTS -->', () => `<script>\n${safeJs}\n  </script>`);

if (outputHtml.includes('<!-- INLINE_STYLES -->') || outputHtml.includes('<!-- INLINE_SCRIPTS -->')) {
  throw new Error('Build failed: template placeholders were not replaced.');
}

// Post-assembly verification: syntax-validate the exact inline <script> extracted from outputHtml
const scriptBlocks = [...outputHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (!scriptBlocks.length) {
  throw new Error('Build failed: inline <script> block missing from assembled HTML.');
}
for (const [idx, match] of scriptBlocks.entries()) {
  new vm.Script(match[1], { filename: `dist/index.html#script-${idx}` });
}

writeFileSync(join(distDir, 'marketslab.html'), outputHtml, 'utf8');
writeFileSync(join(distDir, 'index.html'), outputHtml, 'utf8');

if (existsSync(sampleCsvPath)) {
  copyFileSync(sampleCsvPath, join(distSampleDir, 'sonoma-synthetic-sample.csv'));
}
if (existsSync(sampleProjectPath)) {
  copyFileSync(sampleProjectPath, join(distSampleDir, 'sonoma-synthetic-sample.market-project.json'));
}

const kb = (Buffer.byteLength(outputHtml, 'utf8') / 1024).toFixed(1);
console.log(`Built dist/marketslab.html and dist/index.html (${kb} KB single-file, zero dependencies).`);
