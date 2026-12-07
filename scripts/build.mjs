import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';
import { demoScenarios } from '../src/lib/scenarios.js';
import { addressKey, countyAddresses, nominatimSearchUrl } from '../src/lib/geocode.js';
import { mapSources } from '../src/lib/map-layers.js';
import { parseCsv } from '../src/lib/csv.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = join(root, 'src');
const samples = join(root, 'sample-data');
const dist = join(root, 'dist');
const webSamples = join(dist, 'sample');
mkdirSync(webSamples, { recursive: true });

const modules = new Map();
const visiting = new Set();
const definitions = [];
const namedImport = /^import\s*\{([^}]*)\}\s*from\s*['"](\.\/[^'"]+)['"]\s*;/gm;
const namedExport = /^export\s+(?=(?:async\s+)?(?:function|const|let|class)\s+([$\w]+))/gm;

// Traverse the actual imports and retain each module's lexical scope. Reject
// unsupported syntax or missing bindings instead of producing a partial bundle.
function compile(file, entry = false) {
  if (visiting.has(file)) throw new Error('Circular module import: ' + file);
  if (modules.has(file)) return modules.get(file);
  visiting.add(file);
  const source = readFileSync(file, 'utf8');
  const exports = new Set();
  const code = source.replace(namedImport, (_, names, specifier) => {
    const path = resolve(dirname(file), specifier);
    if (!path.startsWith(join(src, 'lib') + sep)) {
      throw new Error('Modules must be in src/lib: ' + specifier);
    }
    const dependency = compile(path);
    const bindings = names.split(',').map(name => name.trim()).filter(Boolean).map(name => {
      const [original, alias] = name.split(/\s+as\s+/);
      if (!dependency.exports.has(original)) throw new Error(file + ' imports missing symbol ' + name);
      return alias ? original + ': ' + alias : original;
    });
    return 'const { ' + bindings.join(', ') + ' } = ' + dependency.variable + ';';
  }).replace(namedExport, (_, name) => {
    exports.add(name);
    return '';
  });
  if (/^\s*(?:import|export)\b(?!\s*:)/m.test(code)) throw new Error('Unsupported module syntax in ' + file);
  visiting.delete(file);
  const variable = 'module' + modules.size;
  const label = '/* ' + relative(root, file).replaceAll('\\', '/') + ' */\n';
  definitions.push(label + (entry ? code : 'const ' + variable + ' = (() => {\n' + code + '\nreturn { ' + [...exports].join(', ') + ' };\n})();'));
  const compiled = { variable, exports };
  modules.set(file, compiled);
  return compiled;
}

compile(join(src, 'app.js'), true);
const projectFile = 'sonoma-synthetic-sample.market-project.json';
const original = JSON.parse(readFileSync(join(samples, projectFile), 'utf8'));
const [, ...pointPool] = parseCsv(original.csv.text);
const embedded = Object.fromEntries(demoScenarios.map(({ id, file }) => {
  const data = readFileSync(join(samples, file));
  copyFileSync(join(samples, file), join(webSamples, file));
  // Reserved public points for teaching subjects, drawn from the same snapshot.
  let address = original.subject.address;
  let point = original.geocodes[addressKey(address)];
  if (id !== 'sonoma-mixed') {
    const used = new Set(parseCsv(data.toString('utf8')).slice(1).map(row => row[1]));
    const row = pointPool.find(row => !used.has(row[1]));
    if (!row) throw new Error('No unused public address point for ' + id);
    address = row[1];
    point = [Number(row[11]), Number(row[10])];
  }
  if (!point) throw new Error('Missing public subject point for ' + id);
  return [id, { file, address, point, gzip: gzipSync(data, { level: 9 }).toString('base64') }];
}));
copyFileSync(join(samples, projectFile), join(webSamples, projectFile));

const origins = [...new Set([...Object.values(mapSources), ...countyAddresses.map(s => s.url), nominatimSearchUrl]
  .map(url => new URL(url).origin))].sort();
const policy = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  'img-src data: blob:', 'connect-src blob: ' + origins.join(' '), "base-uri 'none'", "form-action 'none'"
].join('; ');
const js = "(() => {\n'use strict';\nwindow.__MARKETSLAB_SCENARIOS__ = " + JSON.stringify(embedded)
  + ';\n' + definitions.join('\n\n') + '\n})();';
const template = readFileSync(join(src, 'index.html'), 'utf8');
for (const marker of ['BUILD_CSP', 'INLINE_STYLES', 'INLINE_SCRIPTS']) {
  if (template.split('<!-- ' + marker + ' -->').length !== 2) throw new Error('Expected one HTML build marker: ' + marker);
}
const html = template
  .replace('<!-- BUILD_CSP -->', () => '<meta http-equiv="Content-Security-Policy" content="' + policy + '">')
  .replace('<!-- INLINE_STYLES -->', () => '<style>\n' + readFileSync(join(src, 'styles.css'), 'utf8') + '</style>')
  .replace('<!-- INLINE_SCRIPTS -->', () => '<script>\n' + js.replace(/<\/script>/gi, '<\\/script>') + '\n</script>');
for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
const bytes = Buffer.byteLength(html);
if (bytes >= 500_000) throw new Error('Standalone HTML is ' + bytes + ' bytes, exceeding the < 500,000 byte budget.');
for (const file of ['marketslab.html', 'index.html']) writeFileSync(join(dist, file), html);
console.log('Built dist/marketslab.html and dist/index.html (' + bytes + ' bytes each), plus dist/sample/.');
