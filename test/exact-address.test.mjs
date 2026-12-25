import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileExactIndex, exactAddress } from '../src/exact-address.mjs';
import { streetIndex } from '../src/lookup.mjs';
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
