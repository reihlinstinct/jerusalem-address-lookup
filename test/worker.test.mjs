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
test('nearest address skips unusable points and keeps the 35 m flag boundary', () => {
  const point = (x, house, code='101') => [x, 0, house, code, 'דוגמה'];
  assert.equal(nearest([[point(36, '1')]], 0, 0).AddressMatchType, 'nearest_far');
  assert.equal(nearest([[point(1, '12345678901234567')]], 0, 0), null);
  assert.equal(nearest([[point(1, '1', 'not-numeric')]], 0, 0), null);
  assert.deepEqual(nearest([[point(35, '1')]], 0, 0), {CaseStreetCode:'101', CaseStreetName:'דוגמה', CaseHouseNumber:'1', CoordinateX:0, CoordinateY:0});
  const skipped = nearest([[point(1, '1', null), point(9, '2')]], 0, 0);
  assert.equal(skipped.CaseHouseNumber, '2');
  assert.equal(skipped.StreetSource, 'nearest_of_ambiguous');
  assert.equal(skipped.AddressMatchType, undefined);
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
test('missing coverage refuses, and there is no write route', async () => {
  const outside = request('/v1/lookup?lat=31.732972&lon=35.155405');
  assert.equal(outside.status, 404);
  assert.deepEqual(await outside.json(), {error: 'outside_coverage'});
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


test('covered GPS uses all geographic shards for a rounded far fallback without a radius cap', async () => {
  const [x, y] = itm(31.7683, 35.2137);
  const localBox = [35.21, 31.76, 35.22, 31.78];
  const localPolygon = [[35.21,31.76],[35.22,31.76],[35.22,31.78],[35.21,31.78]];
  const farBox = [35.23, 31.76, 35.24, 31.78];
  const farPolygon = [[35.23,31.76],[35.24,31.76],[35.24,31.78],[35.23,31.78]];
  const address = [x + 1600, y + 50, '40', '10', 'בדיקה'];
  const contender = [x + 1604, y + 50, '42', '11', 'חלופה'];
  const unusable = [x + 15, y, '12345678901234567', '10', 'בדיקה'];
  const query = new Request('https://lookup.test/v1/lookup?lat=31.7683&lon=35.2137');
  const dataset = {regions: [[localBox, [[localPolygon]], [unusable]], [farBox, [[farPolygon]], [address, contender]]], outside: []};
  const response = makeWorker(dataset).fetch(query);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    CaseStreetCode:'10', CaseStreetName:'בדיקה', CaseHouseNumber:'40', CoordinateX:x, CoordinateY:y,
    HouseNumberSource:'nearest_of_ambiguous', StreetSource:'nearest_of_ambiguous',
    AddressMatchType:'nearest_far', DistanceMeters:1601,
  });
  const none = makeWorker({regions: [dataset.regions[0]], outside: [[[x+36,y,'55','11','חלופה']]]}).fetch(query);
  assert.equal(none.status, 422);
  assert.deepEqual(await none.json(), {error:'address_not_clear'});
});


test('close contenders preserve the five case fields and mark only ambiguous fields', async () => {
  const [x, y] = itm(31.7683, 35.2137);
  const box = [35.21, 31.76, 35.22, 31.78];
  const outer = [[35.21,31.76],[35.22,31.76],[35.22,31.78],[35.21,31.78]];
  const point = (offset, house, code = '10') => [x + offset, y, house, code, code === '10' ? 'בדיקה' : 'חלופה'];
  const fetch = async (points) => {
    const testWorker = makeWorker({regions: [[box, [[outer]], points]], outside: []});
    const res = testWorker.fetch(new Request('https://lookup.test/v1/lookup?lat=31.7683&lon=35.2137'));
    assert.equal(res.status, 200);
    return res.json();
  };
  const winner = point(9, '35');
  const sameStreet = point(12, '37');
  const differentStreet = point(15, '35', '11');
  const unknownStreet = point(16, '35', null);
  const exactThreshold = point(17, '53', '12');
  const sameAddress = point(10, '35');
  const baseline = {CaseStreetCode:'10', CaseStreetName:'בדיקה', CaseHouseNumber:'35', CoordinateX:x, CoordinateY:y};
  const flaggedHouse = {...baseline, HouseNumberSource:'nearest_of_ambiguous'};
  const flaggedBoth = {...flaggedHouse, StreetSource:'nearest_of_ambiguous'};
  assert.deepEqual(await fetch([winner, sameAddress, exactThreshold]), baseline);
  assert.deepEqual(await fetch([winner, sameStreet, exactThreshold]), flaggedHouse);
  assert.deepEqual(await fetch([winner, sameStreet, differentStreet]), flaggedBoth);
  assert.deepEqual(await fetch([winner, sameStreet, unknownStreet]), flaggedBoth);
  assert.deepEqual(await fetch([winner, point(9, '35', '11')]), flaggedBoth);
});


test('outside-shard points compete near an edge but cannot be returned as the address', async () => {
  const [x, y] = itm(31.7683, 35.2137);
  const box = [35.21, 31.76, 35.21372, 31.78];
  const outer = [[35.21,31.76],[35.21372,31.76],[35.21372,31.78],[35.21,31.78]];
  const fetch = (insideDistance, outsideDistance, unusableDistance) => {
    const inside = [x - insideDistance, y, '20', '10', 'בדיקה'];
    const outside = [x + outsideDistance, y, '40', '11', 'חלופה'];
    const points = unusableDistance === undefined ? [inside] : [[x - unusableDistance, y, '19', null, 'לא ממופה'], inside];
    return makeWorker({regions: [[box, [[outer]], points]], outside: [[outside]]})
      .fetch(new Request('https://lookup.test/v1/lookup?lat=31.7683&lon=35.2137'));
  };
  const outsideWins = fetch(40, 5);
  assert.equal(outsideWins.status, 422);
  assert.deepEqual(await outsideWins.json(), {error:'address_not_clear'});
  assert.equal(fetch(4, 3).status, 422); // No promotion to a farther inside candidate.
  for (const usableDistance of [4, 1000]) {
    const maskedOutsideWinner = fetch(usableDistance, 3, 2);
    assert.equal(maskedOutsideWinner.status, 422);
    assert.deepEqual(await maskedOutsideWinner.json(), {error:'address_not_clear'});
  }
  assert.equal(fetch(3, 3, 2).status, 200); // A usable inside point wins the tie.
  const closeCompetitor = fetch(34, 36);
  assert.equal(closeCompetitor.status, 200);
  assert.deepEqual(await closeCompetitor.json(), {
    CaseStreetCode:'10', CaseStreetName:'בדיקה', CaseHouseNumber:'20', CoordinateX:x, CoordinateY:y,
    HouseNumberSource:'nearest_of_ambiguous', StreetSource:'nearest_of_ambiguous',
  });
});
