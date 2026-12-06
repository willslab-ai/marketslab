import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, sellingDate, inspectCsv } from '../src/lib/csv.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

test('parseCsv handles RFC-4180 quotes, commas, BOM, and CRLF', () => {
  const rows = parseCsv('\uFEFF"Address","Sale Price"\r\n"123 Main St, ""Apt 2""","$1,250,000"\r\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ['Address', 'Sale Price']);
  assert.equal(rows[1][0], '123 Main St, "Apt 2"');
  assert.equal(rows[1][1], '$1,250,000');
  assert.throws(() => parseCsv('a,b\n1,"unterminated'), /missing its closing quote/);
});

test('sellingDate accepts US slash formats and ISO 8601 dates', () => {
  assert.equal(sellingDate('01/31/25'), '2025-01-31');
  assert.equal(sellingDate('11/17/2025'), '2025-11-17');
  assert.equal(sellingDate('2026-04-09'), '2026-04-09');
  assert.equal(sellingDate('2026-04-09T14:30:00Z'), '2026-04-09');
  assert.equal(sellingDate('02/30/2025'), null);
  assert.equal(sellingDate('not-a-date'), null);
});

test('inspectCsv supports generic MLS/RESO column aliases and state-agnostic addresses', () => {
  const csv = [
    'MLS #,Street,City,State,Postal Code,MLS Status,Close Date,Close Price,GLA,Lot Acres,Year Built,CDOM,Original Price,Lat,Lng',
    'M1,100 Oak Ave,Austin,TX,78704,Sold,2026-01-15,"$625,000",1850,0.25,2012,14,"$640,000",30.248,-97.765',
    'M2,200 Pine St,Austin,TX,78704,Sold Off MLS,2026-02-01,"$700,000",2000,0.30,2015,0,"$700,000",30.250,-97.760',
    'M3,300 Cedar Rd,Austin,TX,78704,Active,,,"2100",0.20,2018,5,"$720,000",30.252,-97.758'
  ].join('\n');

  const report = inspectCsv(csv);
  assert.equal(report.count, 3);
  assert.equal(report.closedSales.length, 1);
  const sale = report.closedSales[0];
  assert.equal(sale.listing, 'M1');
  assert.equal(sale.address, '100 Oak Ave, Austin, TX 78704');
  assert.equal(sale.price, 625000);
  assert.equal(sale.living, 1850);
  assert.equal(sale.lot, Math.round(0.25 * 43560));
  assert.equal(sale.year, 2012);
  assert.equal(sale.dom, 14);
  assert.equal(sale.originalListPrice, 640000);
  assert.deepEqual(sale.location, [-97.765, 30.248]);
});

test('bundled synthetic sample CSV parses cleanly with zero warnings', () => {
  const sampleCsv = readFileSync(join(__dirname, '..', 'sample-data', 'sonoma-synthetic-sample.csv'), 'utf8');
  const report = inspectCsv(sampleCsv);
  assert.equal(report.warnings.length, 0);
  assert.equal(report.closedSales.length, 400);
  assert.ok(report.closedSales.every((s) => s.location !== null));
});
