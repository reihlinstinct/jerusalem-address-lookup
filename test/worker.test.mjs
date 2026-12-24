import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itm } from '../src/itm.mjs';
import { inPolygon, nearest } from '../src/lookup.mjs';
import worker, { makeWorker } from '../src/worker.mjs';
const request = (path, init) => worker.fetch(new Request(`https://lookup.test${path}`, init));

const golden = [
  [31.7683, 35.2137, 220333, 630626], [31.732972, 35.155405, 214809, 626709],
  [31.7515, 35.1905, 218135, 628763], [31.7964, 35.223, 221213, 633742], [32, 35, 200137, 656336],
];
test('ITM matches the app and pyproj golden coordinates', () => {
  for (const [lat, lon, x, y] of golden) assert.deepEqual(itm(lat, lon), [x, y]);
  assert.throws(() => itm(NaN, 35));
});
test('polygon coverage excludes hole interiors but allows shared boundaries', () => {
  const poly = [[[0,0],[0,4],[4,4],[4,0]], [[1,1],[1,2],[2,2],[2,1]]];
  for (const [x, y, expected] of [[0,0,true], [1,1.5,true], [1.5,1.5,false], [3,3,true], [5,3,false]]) {
    assert.equal(inPolygon(poly, x, y), expected);
  }
});
test('nearest distinct address guards: 35 m maximum, unmapped winner and <8 m separation', () => {
  const point = (x, house, code='101') => [x, 0, house, code, 'דוגמה'];
  assert.equal(nearest([[point(36, '1')]], 0, 0), null);
  assert.equal(nearest([[point(1, '12345678901234567')]], 0, 0), null);
  assert.equal(nearest([[point(1, '1', 'not-numeric')]], 0, 0), null);
  assert.equal(nearest([[point(35, '1')]], 0, 0).CaseHouseNumber, '1');
  assert.equal(nearest([[point(1, '1', null), point(9, '2')]], 0, 0), null);
  assert.equal(nearest([[point(1, '1'), point(8, '2')]], 0, 0), null);
  assert.equal(nearest([[point(1, '1'), point(2, '1'), point(9, '2')]], 0, 0).CaseHouseNumber, '1');
});
test('known Jerusalem fixtures return exact CreateCase street fields and input GPS ITM integers', async () => {
  const res = request('/v1/lookup?lat=31.7683&lon=35.2137');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(res.headers.get('link'), /openstreetmap\.org\/copyright/);
  assert.deepEqual(await res.json(), {CaseStreetCode: '1630', CaseStreetName: 'הפלמח', CaseHouseNumber: '1', CoordinateX: 220333, CoordinateY: 630626});
  assert.deepEqual(await request('/v1/lookup?lat=31.7964&lon=35.223').json(),
    {CaseStreetCode:'236', CaseStreetName:'ארץ חפץ', CaseHouseNumber:'102', CoordinateX:221213, CoordinateY:633742});
});
test('bad coordinates, duplicate fields, and additional data are rejected without reflecting inputs', async () => {
  for (const q of ['', '?lat=31.7683', '?lat=&lon=35', '?lat=NaN&lon=35', '?lat=91&lon=35', '?lat=31&lon=181', '?lat=31&lat=32', '?lat=31&lat=32&lon=35', '?lat=31&lon=35&lon=36', '?lat=31&lon=35&token=do-not-log', '?lat=31,5&lon=35', '?lat=31e0&lon=35']) {
    const res = request(`/v1/lookup${q}`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {error: 'invalid_coordinate'});
  }
  assert.equal(request(`/v1/lookup?lat=${'3'.repeat(1024)}`).status, 414);
});
test('missing coverage and ambiguous addresses refuse, and there is no write route', async () => {
  const outside = request('/v1/lookup?lat=31.732972&lon=35.155405');
  assert.equal(outside.status, 404);
  assert.deepEqual(await outside.json(), {error: 'outside_coverage'});
  const ambiguous = request('/v1/lookup?lat=31.7515&lon=35.1905');
  assert.equal(ambiguous.status, 422);
  assert.deepEqual(await ambiguous.json(), {error: 'address_not_clear'});
  const write = request('/v1/lookup', {method: 'POST'});
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET');
  const missing = request('/not-a-route');
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {error: 'not_found'});
  assert.equal(request('/.well-known/security.txt', {method: 'HEAD'}).status, 405);
});
test('attribution and RFC 9116 security policy are discoverable', async () => {
  assert.match((await request('/').json()).attribution, /OpenStreetMap contributors/);
  assert.match(await request('/.well-known/security.txt').text(), /Contact: https:\/\/github\.com\/.*\/security\/advisories\/new\nExpires: /);
});


test('inside coverage, a sole address 36 m away is refused as unclear', async () => {
  const [x, y] = itm(31.7683, 35.2137);
  const box = [35.21, 31.76, 35.22, 31.78];
  const outer = [[35.21,31.76],[35.22,31.76],[35.22,31.78],[35.21,31.78]];
  const distant = makeWorker({regions: [[box, [[outer]], [[x + 36, y, '1', '10', 'בדיקה']]]], outside: []});
  const result = distant.fetch(new Request('https://lookup.test/v1/lookup?lat=31.7683&lon=35.2137'));
  assert.equal(result.status, 422);
  assert.deepEqual(await result.json(), {error: 'address_not_clear'});
});
