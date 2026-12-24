import dataset from '../generated/data.json' with {type: 'json'};
import { lookup } from './lookup.mjs';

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

export function makeWorker(data) {
  return {
    fetch(request) {
      if (request.url.length > 1024) return json({error: 'invalid_request'}, 414);
      const url = new URL(request.url);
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
