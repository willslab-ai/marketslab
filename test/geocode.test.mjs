import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addressKey,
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
  assert.equal(addressKey('500 Main Street, Portland, OR'), 'addr|500mainst');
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
