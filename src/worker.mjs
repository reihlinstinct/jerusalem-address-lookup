import dataset from '../generated/data.json' with {type: 'json'};
import { lookup } from './lookup.mjs';
import { exactAddress } from './exact-address.mjs';

const repo = 'https://github.com/reihlinstinct/jerusalem-address-lookup';
const attribution = '© OpenStreetMap contributors (ODbL 1.0), Israel Population and Immigration Authority (street registry), and Israel Central Bureau of Statistics (2022 statistical area boundaries).';
const security = `Contact: ${repo}/security/advisories/new\nExpires: 2027-06-30T00:00:00Z\nPreferred-Languages: en, he\nPolicy: ${repo}/blob/main/SECURITY.md\n`;
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
  Link: `<${repo}#data-and-attribution>; rel="describedby", <https://www.openstreetmap.org/copyright>; rel="license"`,
};
const json = (data, status = 200, extra = {}) => Response.json(data, {status, headers: {...headers, ...extra}});
const numberPattern = /^-?\d{1,3}(?:\.\d{1,16})?$/;
const maxBody = 1024;

async function resolveText(request, url, index) {
  if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405, {Allow: 'POST'});
  if (url.search) return json({error: 'invalid_request'}, 400);
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? ''))
    return json({error: 'unsupported_media_type'}, 415);
  if (!request.body) return json({error: 'invalid_request'}, 400);
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBody);
  let count = 0, value;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (count + part.value.length > maxBody) {
        try { await reader.cancel(); } catch { /* refuse even when cancellation fails */ }
        return json({error: 'request_too_large'}, 413);
      }
      bytes.set(part.value, count);
      count += part.value.length;
    }
    value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, count)));
  } catch {
    return json({error: 'invalid_request'}, 400);
  } finally {
    reader.releaseLock();
  }
  if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).length !== 1 ||
      !Object.hasOwn(value, 'address')) return json({error: 'invalid_request'}, 400);
  if (!index) return json({error: 'address_data_unavailable'}, 503);
  const result = exactAddress(index, value.address);
  const status = {invalid_address: 400, address_not_found: 404, address_ambiguous: 422}[result.error] ?? 200;
  return json(result, status);
}

export function makeWorker(data) {
  return {
    fetch(request) {
      if (request.url.length > 1024) return json({error: 'invalid_request'}, 414);
      const url = new URL(request.url);
      if (url.pathname === '/v1/resolve-address') return resolveText(request, url, data.exact);
      if (request.method !== 'GET') return json({error: 'method_not_allowed'}, 405, {Allow: 'GET'});
      if (url.pathname === '/.well-known/security.txt') {
        return new Response(security, {headers: {...headers, 'Content-Type': 'text/plain; charset=utf-8'}});
      }
      if (url.pathname === '/') return json({service: 'Jerusalem Address Lookup', version: '1.0.0', lookup: '/v1/lookup?lat=31.7683&lon=35.2137', documentation: repo, attribution});
      if (url.pathname !== '/v1/lookup') return json({error: 'not_found'}, 404);
      const lat = url.searchParams.get('lat'), lon = url.searchParams.get('lon');
      const keys = [...url.searchParams.keys()];
      if (keys.length !== 2 || !keys.includes('lat') || !keys.includes('lon') || !numberPattern.test(lat ?? '') || !numberPattern.test(lon ?? '') || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180)
        return json({error: 'invalid_coordinate'}, 400);
      const result = lookup(data, Number(lat), Number(lon));
      if (result.error === 'outside_coverage') return json(result, 404);
      if (result.error === 'address_not_clear') return json(result, 422);
      return json(result);
    },
  };
}

export default makeWorker(dataset);
