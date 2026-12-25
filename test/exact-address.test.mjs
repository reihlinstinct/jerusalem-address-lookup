import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileExactIndex, compileExactPoints, exactAddress } from '../src/exact-address.mjs';
import { compilePoints, streetIndex } from '../src/lookup.mjs';
import worker from '../src/worker.mjs';

const post = (address, suffix = '') => new Request('https://lookup.test/v1/resolve-address' + suffix, {
  method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({address}),
});

test('typed Hebrew address returns canonical city fields and building ITM, not phone GPS', async () => {
  const response = await worker.fetch(post('רחוב הפלמ״ח 1'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {CaseStreetCode: '1630', CaseStreetName: 'הפלמח',
    CaseHouseNumber: '1', CoordinateX: 220333, CoordinateY: 630644, AddressMatchType: 'exact_text'});
  const gps = worker.fetch(new Request('https://lookup.test/v1/lookup?lat=31.7683&lon=35.2137'));
  assert.equal((await gps.json()).CoordinateY, 630626);
});

test('unmatched text is never reflected, fuzzy-matched or replaced by another house', async () => {
  for (const [address, code, error] of [['invented sensitive text 1',404,'address_not_found'],
    ['הפלמח 9999',404,'address_not_found'], ['הפלמח',400,'invalid_address'],
    ['הפלמח\n1',400,'invalid_address'], ['a'.repeat(161),400,'invalid_address']]) {
    const response = await worker.fetch(post(address));
    assert.equal(response.status, code);
    assert.deepEqual(await response.json(), {error});
  }
});

test('street, point and geographic ambiguity refuse; an identical duplicate does not', () => {
  const streets = streetIndex([
    {StreetCode: '1', StreetName: 'שדה', aliases: ['משותף']},
    {StreetCode: '2', StreetName: 'גינה', aliases: ['משותף']},
  ], {});
  const first = [100,200,'1','1','שדה'];
  const rows = [first, first, [100,200,'2 ב','1','שדה'], [101,200,'2 ב','1','שדה'], [100,200,'3','1','שדה']];
  const index = compileExactIndex(streets, [[null,null,rows]], [[[100,200,'3','1','שדה']]]);
  assert.equal(exactAddress(index, 'שדה 1').AddressMatchType, 'exact_text');
  for (const address of ['משותף 1','שדה 2ב','שדה 3']) assert.deepEqual(exactAddress(index,address), {error:'address_ambiguous'});
  for (const address of ['הערכה 1','שדה 4','constructor 1']) assert.deepEqual(exactAddress(index,address), {error:'address_not_found'});
});

test('manual address only accepts bounded POST JSON with one field and no URL query', async () => {
  const bad = new Request('https://lookup.test/v1/resolve-address');
  const denied = await worker.fetch(bad);
  assert.equal(denied.status, 405);
  assert.equal(denied.headers.get('allow'), 'POST');
  assert.equal((await worker.fetch(post('הפלמח 1','?address=private'))).status, 400);
  for (const [body, type, status] of [['x'.repeat(1025), 'application/json', 413],
    ['{"address":"x","private":"y"}', 'application/json', 400], ['{"address":', 'application/json', 400],
    ['{"address":"x"}', 'text/plain', 415]]) {
    const request = new Request('https://lookup.test/v1/resolve-address', {method:'POST', headers:{'Content-Type':type}, body});
    const response = await worker.fetch(request);
    assert.equal(response.status, status);
  }
});

test('a conflict with a verified alias is ambiguous for typed lookup but leaves GPS linking alone', () => {
  const rows = [
    {StreetCode: '1', StreetName: 'Field', aliases: ['Cross Road']},
    {StreetCode: '2', StreetName: 'Garden'},
  ];
  const streets = streetIndex(rows, {'Cross Road': 'Garden', 'Garden Lane': 'Garden'});
  assert.deepEqual([...streets.aliases.get('CrossRoad')], ['1']);
  assert.deepEqual([...streets.aliases.get('GardenLane')], ['2']);
  const points = [[100,200,'1','1','Field'], [101,201,'1','2','Garden']];
  const index = compileExactIndex(streets, [[null,null,points]], []);
  assert.deepEqual(exactAddress(index, 'Cross Road 1'), {error:'address_ambiguous'});
  assert.equal(exactAddress(index, 'Field 1').CaseStreetCode, '1');
  assert.equal(exactAddress(index, 'Garden Lane 1').CaseStreetCode, '2');
});

test('typed house keys never join separated digits, but accept a spaced letter suffix', () => {
  const streets = streetIndex([{StreetCode: '1', StreetName: 'Field'}], {});
  const points = [[100,200,'1 2','1','Field'], [101,201,'34','1','Field'],
    [102,202,'5 B','1','Field'], [103,203,'6 ב','1','Field']];
  const outside = [[[104,204,'3 4','1','Field']]];
  const index = compileExactIndex(streets, [[null,null,points]], outside);
  assert.deepEqual(exactAddress(index, 'Field 12'), {error:'address_not_found'});
  assert.equal(exactAddress(index, 'Field 34').CaseHouseNumber, '34');
  assert.equal(exactAddress(index, 'Field 5b').CaseHouseNumber, '5b');
  assert.equal(exactAddress(index, 'Field 6 ב').CaseHouseNumber, '6ב');
});

test('a source point with competing street identities cannot yield a canonical exact result', () => {
  const streets = streetIndex([
    {StreetCode: '1', StreetName: 'Field', aliases: ['Cross Road']},
    {StreetCode: '2', StreetName: 'Garden'},
  ], {'Cross Road': 'Garden'});
  const source = [[31.77,35.21,'7','Cross Road'], [31.77,35.22,'7','Field'],
    [31.78,35.21,'8','Field'], [31.78,35.22,'9','Field']];
  const outside = [[31.79,35.21,'8','Cross Road']];
  assert.deepEqual(compilePoints(source, streets).map(row => row[3]), ['1','1','1','1']);
  const typed = compileExactIndex(streets, [[null,null,compileExactPoints(source, streets)]], [compileExactPoints(outside, streets)]);
  assert.deepEqual(exactAddress(typed, 'Field 7'), {error:'address_ambiguous'});
  assert.deepEqual(exactAddress(typed, 'Garden 7'), {error:'address_ambiguous'});
  assert.deepEqual(exactAddress(typed, 'Field 8'), {error:'address_ambiguous'});
  assert.equal(exactAddress(typed, 'Field 9').CaseStreetCode, '1');
});

test('typed source grammar keeps conflict rows that the GPS house filter rejects', () => {
  const streets = streetIndex([{StreetCode: '1', StreetName: 'Field'}], {});
  const source = [[31.77,35.21,'7B','Field'], [31.77,35.22,'7\tB','Field'],
    [31.78,35.21,'8','Field'], [31.78,35.22,'9','Field']];
  const outside = [[31.79,35.21,'\t8 ','Field']];
  assert.deepEqual(compilePoints(source, streets).map(row => row[2]), ['7B','8','9']);
  assert.deepEqual(compilePoints(outside, streets), []);
  const index = compileExactIndex(streets, [[null,null,compileExactPoints(source, streets)]], [compileExactPoints(outside, streets)]);
  assert.deepEqual(exactAddress(index, 'Field 7B'), {error:'address_ambiguous'});
  assert.deepEqual(exactAddress(index, 'Field 8'), {error:'address_ambiguous'});
  assert.equal(exactAddress(index, 'Field 9').CaseStreetCode, '1');
});
