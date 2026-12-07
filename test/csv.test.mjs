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
test('mapper recognizes split RESO addresses and units and parses pasted TSV rows with irregular widths', () => {
  const csv = 'StreetNumber\tStreetDirPrefix\tStreetName\tStreetSuffix\tUnitNumber\tCity\tState\tPostalCode\tClosePrice\tCloseDate\tStandardStatus\tLotSize\tLat/Lon\tLivingArea\tYearBuilt\tDaysOnMarket\tOriginalListPrice\n100\tN\tOak\tRd\t2\tAustin\tTX\t78701\t300000\tJan 5, 2026\tSold\t0.25 ac\t30,-97\t1600\t2005\t10\t320000\n101\tS\tPine\tSt\t\tAustin\tTX\t78701\t310000\t1-6-2026\tSLD\t8,500 sf\t31,-97';
  const report = inspectCsv(csv);
  assert.deepEqual(report.unrecognizedStatuses, ['SLD']);
  assert.equal(report.needsMapping, true);
  const parsed = inspectCsv(csv, {...report.mapping, includedStatuses: ['Sold','SLD']});
  assert.equal(parsed.closedSales.length, 2);
  const [a,b] = parsed.closedSales;
  assert.deepEqual([a.street,a.unit,a.city,a.state,a.zip], ['100 N Oak Rd','2','Austin','TX','78701']);
  assert.equal(a.address,'100 N Oak Rd #2, Austin, TX 78701');
  assert.deepEqual(a.location,[-97,30]);
  assert.equal(a.lot,10890);
  assert.equal(b.lot,8500);
  assert.deepEqual([a.living,a.year,a.dom,a.originalListPrice], [1600,2005,10,320000]);
  assert.notEqual(a.rowId, b.rowId);
  assert.deepEqual(inspectCsv(csv, parsed.mapping).closedSales, parsed.closedSales);
  assert.ok(parsed.warnings.some(([,msg]) => /column/.test(msg)));
});

test('mapping resolves competing price fields, missing status and ambiguous numeric lots', () => {
  const csv='Close Price;SoldPrice;CloseDate;Lot Size;Street\n210000;250000;2/3/25;140;100 Oak "Rear" St';
  const initial=inspectCsv(csv);
  assert.deepEqual(initial.ambiguousFields,['Sale Price']);
  assert.ok(initial.missingRequired.includes('Status'));
  assert.equal(initial.suggestedLotUnit,'acres');
  const mapped=inspectCsv(csv,{...initial.mapping,columns:{...initial.mapping.columns,price:1},statusMode:'all',lotUnit:'sf'});
  assert.equal(mapped.needsMapping,false);
  assert.equal(mapped.closedSales[0].price,250000);
  assert.equal(mapped.closedSales[0].street,'100 Oak "Rear" St');
  assert.equal(mapped.closedSales[0].lot,140);
});
test('cached maps keep known choices while recognizing newly seen standard closed statuses', async () => {
  const { mappingForHeaders } = await import('../src/lib/csv.js');
  const first=inspectCsv('Close Date,Close Price,Status\n1/1/26,5,Sold\n1/2/26,6,SLD');
  const next=inspectCsv('Close Date\tClose Price\tStatus\n1/1/26\t5\tClosed\n1/2/26\t6\tSLD');
  const mapped=mappingForHeaders(next,{mapping:first.mapping,statuses:[...first.statuses.keys()]});
  assert.deepEqual(mapped.includedStatuses,['Closed']);
  assert.equal(mapped.delimiter,'\t');
});

test('rows fall back to acres when an explicitly labeled square-foot column is blank', () => {
  const text='CloseDate,ClosePrice,Status,LotSizeAcres,LotSizeSquareFeet\n2026-01-05,5,Sold,2,\n2026-02-05,5,Sold,9,10000';
  const report=inspectCsv(text);
  assert.deepEqual(report.closedSales.map(s=>s.lot),[87120,10000]);
  assert.deepEqual(inspectCsv(text,report.mapping).closedSales,report.closedSales);
});
test('cached custom status columns preserve confirmed labels when headers repeat', async () => {
  const { mappingForHeaders } = await import('../src/lib/csv.js');
  const text='Close Date,Close Price,Disposition\n1/1/26,5,SLD';
  const first=inspectCsv(text);
  const saved=inspectCsv(text,{columns:{status:2},includedStatuses:['SLD']});
  const mapped=mappingForHeaders(first,{mapping:saved.mapping,statuses:['SLD']},text);
  assert.deepEqual(inspectCsv(text,mapped).closedSales, saved.closedSales);
});

test('standalone inspection scopes stable row IDs to their source', () => {
  const first='CloseDate,ClosePrice,Status\n1/1/26,5,Sold';
  const second=first.replace(',5,',',6,');
  assert.notEqual(inspectCsv(first).closedSales[0].rowId,inspectCsv(second).closedSales[0].rowId);
});

test('full-address components and alternate structured components produce a single postal address', () => {
  const text='CloseDate,ClosePrice,Status,FullAddress,Street,UnitNumber\n1/1/26,5,Sold,"110 Oak Road, Albany, NY 12201",110 Oak Rd,2';
  const [sale]=inspectCsv(text).closedSales;
  assert.equal(sale.city,'Albany');
  assert.equal(sale.address,'110 Oak Rd #2, Albany, NY 12201');
});

test('pre-mapper project imports preserve v1 field precedence and numeric lot units', () => {
  const csv = 'Status Display,Close Price,Close Date,Lot Size,Status,Sale Price,Sale Date\nActive,600000,2026-02-10,250,Sold,480000,2026-01-02';
  assert.equal(inspectCsv(csv).needsMapping, true);
  const restored = inspectCsv(csv, null, 'old-import', true);
  assert.equal(restored.closedSales.length, 1);
  assert.equal(restored.closedSales[0].lot, 250);
  assert.equal(restored.closedSales[0].price, 480000);
  assert.equal(restored.closedSales[0].date, Date.UTC(2026, 0, 2));
  assert.deepEqual(inspectCsv(csv, restored.mapping, 'old-import').closedSales, restored.closedSales);
});

test('supplemental MLS measurements fill empty primary cells after project hydration and re-save', () => {
  const csv = [
    'Status,Sale Date,Sale Price,Living Area SF,Square Footage and Source,Lot Area SF,Lot Size and Source,Days on Market,DOM/CDOM,Original List Price,Original Price Display',
    'Sold,2026-01-02,480000,,1800 Approx SqFt Tax Records,,0.5 Approx Lot Size Acres,,45/75,,510000'
  ].join('\n');
  const initial = inspectCsv(csv, null, 'old-import', true);
  for (const report of [initial, inspectCsv(csv, initial.mapping, 'old-import'), inspectCsv(csv)]) {
    const {living, lot, dom, originalListPrice} = report.closedSales[0];
    assert.deepEqual({living, lot, dom, originalListPrice}, {living:1800, lot:21780, dom:45, originalListPrice:510000});
  }
  const disabled = { ...initial.mapping, columns: {...initial.mapping.columns, living:-1, lot:-1, dom:-1, originalListPrice:-1} };
  const row = inspectCsv(csv, disabled, 'old-import').closedSales[0];
  assert.deepEqual([row.living, row.lot, row.dom, row.originalListPrice], [null, null, null, null]);
});
