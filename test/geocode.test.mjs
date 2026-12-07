import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressKey, makeCensusChunks, readCensusResults, joinCensusResults,
  formatSubjectAddress,
  lookupAddressParts,
  matchesAddressLookup,
  extentFor,
  insideExtent
} from '../src/lib/geocode.js';

test('addressKey normalizes street types and state/zip cleanly across states', () => {
  assert.equal(addressKey('1417 Mission Boulevard, Santa Rosa, CA 95409'), '95409|1417missionblvd');
  assert.equal(addressKey('1417 Mission Blvd, Santa Rosa, CA 95409-1234'), '95409|1417missionblvd');
  assert.equal(addressKey('742 Evergreen Terrace, Austin, TX 78704'), '78704|742evergreenter');
  assert.equal(addressKey('500 Main Street, Portland, OR'), 'addr|500mainst|portland|or');
});

test('formatSubjectAddress and lookupAddressParts work for any US state', () => {
  assert.equal(formatSubjectAddress('100 Oak Ave', 'Denver', 'CO', '80202', ''), '100 Oak Ave, Denver, CO 80202');
  const parts = lookupAddressParts('100 Oak Ave, Denver, CO 80202');
  assert.equal(parts.street, '100 Oak Ave');
  assert.equal(parts.place, 'Denver');
  assert.equal(parts.zip, '80202');
  assert.equal(matchesAddressLookup('100 Oak Avenue, Denver, CO 80202', lookupAddressParts('100 oak, denver'), '100'), true);
});

test('extentFor encloses all projected input coordinates', () => {
  const pts = [
    [-122.71, 38.44],
    [-122.65, 38.48],
    [-122.68, 38.46]
  ];
  const extent = extentFor(pts);
  for (const pt of pts) {
    assert.equal(insideExtent(pt, extent), true);
  }
});
test('Census files preserve unit identity, contain only export columns and handle ragged status rows', () => {
  assert.equal(addressKey('10 Oak St, Apt 3, Albany, NY'),addressKey('10 Oak St #3, Albany, NY'));
  assert.notEqual(addressKey('10 Oak St, Apt 2, Albany, NY'),addressKey('10 Oak St, Apt 3, Albany, NY'));
  const sales=[1,2,3,4].map(i=>({rowId:'r'+i,street:i+' Oak St',unit:'3',city:'Albany',state:'NY',zip:'12201',address:i+' Oak St #3, Albany, NY 12201',price:500000,listing:'private',location:null}));
  const chunks=makeCensusChunks(sales,'batch01',{rows:2,bytes:160});
  assert.equal(chunks.length,2);
  assert.doesNotMatch(chunks.join(''), /private|500000/);
  const [first,second]=chunks[0].trim().split(/\r?\n/).map(s=>s.split(',')[0]);
  const results=readCensusResults(first+',"1 Oak St #3, Albany, NY, 12201",Match,Exact,matched,"-73.7,42.6"\n'+second+',"2 Oak St #3, Albany, NY, 12201",No_Match\nunknown,"3 Oak St #3, Albany, NY, 12201",Match,Non_Exact,matched,"-73.8,42.7"\nunknown,"4 Oak St #3, Albany, NY, 12201",Tie');
  const applied=joinCensusResults(sales,results,'batch01');
  assert.deepEqual(applied.matches.r1,[-73.7,42.6]);
  assert.deepEqual(applied.matches.r3,[-73.8,42.7]);
  assert.equal(applied.quality['No Match'],1);
  assert.equal(applied.quality.Tie,1);
  sales[0].location=[-73,42];
  assert.equal(joinCensusResults(sales,results,'batch01').matches.r1,undefined);
});
test('unmatched downloads contain only reported failures from completed chunks', async () => {
  const { unmatchedCensusSales } = await import('../src/lib/geocode.js');
  const rows=['a','b','c','d'].map(rowId=>({rowId}));
  assert.deepEqual(unmatchedCensusSales(rows,{a:'No Match',b:'Exact',c:'Tie'}),[rows[0],rows[2]]);
});
test('unit abbreviation normalization preserves street names such as Stevens', () => {
  assert.equal(addressKey('2 Stevens Drive Apt #4, Albany, NY 12201'), '12201|2stevensdr#4');
});
test('legacy ZIP-less geocodes migrate only across one unique full postal identity', async () => {
  const { restoreProjectGeocodes } = await import('../src/lib/geocode.js');
  const point=[-122.6,45.5];
  const old={'addr|500mainst':point};
  const address='500 Main Street, Portland, OR';
  const restored=restoreProjectGeocodes(old,[address,address]);
  assert.deepEqual(restored[addressKey(address)],point);
  assert.equal(restored['addr|500mainst'],undefined);
  assert.deepEqual(Object.keys(restoreProjectGeocodes(old,[address,'500 Main St, Salem, OR'])),[]);
  assert.deepEqual(Object.keys(restoreProjectGeocodes(old,[address,address.replace('Street','Street #2')])),[]);
  const keyed={'addr|500mainst#2':point};
  const unit='500 Main St #2, Salem, OR';
  assert.deepEqual(restoreProjectGeocodes(keyed,[address,unit])[addressKey(unit)],point);
  assert.deepEqual(Object.keys(restoreProjectGeocodes(old,['500 Main St'])),[]);
});
test('a recognized batch ID joins corrected addresses and earlier chunk exports', () => {
  const sale={rowId:'scope-r1',street:'1 Wrong Rd',city:'Denver',state:'CO',zip:'80201',address:'1 Wrong Rd, Denver, CO 80201'};
  const results=readCensusResults('first-r1,"1 Corrected Rd, Denver, CO 80201",Match,Exact,matched,"-105,39"');
  assert.deepEqual(joinCensusResults([sale],results,['first','second']).matches['scope-r1'],[-105,39]);
  assert.deepEqual(Object.keys(joinCensusResults([sale],results,['unrelated']).matches),[]);
});
test('Census chunks respect 10,000 rows and encoded byte limits without splitting an address', () => {
  const makeSale=i=>({rowId:'import-r'+i, street:'10 Peña Rd',city:'Salem',state:'OR',zip:'97301'});
  const rows=Array.from({length:10001},(_,i)=>makeSale(i));
  const chunks=makeCensusChunks(rows,'batch');
  assert.deepEqual(chunks.map(text=>text.trim().split('\r\n').length),[10000,1]);
  const bytes=Buffer.byteLength(makeCensusChunks([rows[0]],'batch')[0]);
  assert.equal(makeCensusChunks(rows.slice(0,2),'batch',{rows:10000,bytes:bytes*2-1}).length,2);
  assert.throws(()=>makeCensusChunks([rows[0]],'batch',{rows:10000,bytes:bytes-1}),/size limit/);
});
