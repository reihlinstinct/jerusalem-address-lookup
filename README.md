# Jerusalem Address Lookup

[![CI](https://github.com/reihlinstinct/jerusalem-address-lookup/actions/workflows/ci.yml/badge.svg)](https://github.com/reihlinstinct/jerusalem-address-lookup/actions/workflows/ci.yml)

A read-only, Cloudflare Workers Free API for turning a Jerusalem photo's GPS into the street, house number and ITM coordinates used by the 106 case form. It does not contact the municipality, upload a photo or file a case.

## Apple Shortcuts

1. Read latitude and longitude from the **photo's** location, not the phone's current location. If the photo has no GPS, stop or ask for the address.
2. Add **Get Contents of URL**, method **GET**, to `https://jerusalem-address-lookup.reihlinstinct.workers.dev/v1/lookup?lat=<Latitude>&lon=<Longitude>`. Substitute the decimal latitude and longitude variables with a period as the decimal separator. Send no headers, photos or credentials.
3. On success, read the five case fields below. The optional source and distance fields are informational; do not send them to the city. On an error, stop and ask for a manual address. **Do not file a case from an error response.**

## API

[Try a live example](https://jerusalem-address-lookup.reihlinstinct.workers.dev/v1/lookup?lat=31.7683&lon=35.2137): `GET /v1/lookup?lat=31.7683&lon=35.2137`

```json
{
  "CaseStreetCode": "1630",
  "CaseStreetName": "הפלמח",
  "CaseHouseNumber": "1",
  "CoordinateX": 220333,
  "CoordinateY": 630626
}
```

Street code and house number are strings; a house number can have a Hebrew suffix. ITM easting/northing (EPSG:2039) are integers projected from the photo's GPS, not from the address point. Every successful lookup has those five fields. `HouseNumberSource: "nearest_of_ambiguous"` means another distinct address was less than 8 m farther away than the selected usable point (it can also be closer if unusable). `StreetSource: "nearest_of_ambiguous"` also appears if a close contender has a different or unknown street code. If there is no usable point within 35 m, the service searches all in-coverage shards without a distance cap. It adds `AddressMatchType: "nearest_far"` and `DistanceMeters`, the distance to the reference point rounded to a whole meter. The street and number are a reference address, not a claim that the GPS is at that building. Neither the flags nor the distance change the photo's coordinates. If your form also needs `CaseAddressText`, join `CaseStreetName` and `CaseHouseNumber` with a space.

- `400 invalid_coordinate`: supply two WGS84 decimal coordinates, exactly once each.
- `404 outside_coverage`: GPS point is outside the published Jerusalem CBS 2022 coverage. A coverage boundary is not proof of the current municipal boundary.
- `422 address_not_clear`: an outside-coverage point within 35 m is closer than every usable in-coverage point, or no in-coverage address has a usable municipal street code and house number. Check a manual address.
- `404 not_found`: the path does not exist.
- `405 method_not_allowed`: all routes accept GET only, not even HEAD. The response includes `Allow: GET`.
- `414 invalid_request`: the full request URL exceeds 1,024 characters.

Errors return `{"error":"<code>"}`. API responses are not cacheable. Latitude and longitude travel in the GET URL query string. The Worker itself writes no logs and does not store submitted coordinates. Cloudflare receives the URL and client IP to serve the request. Its edge, network intermediaries or the client may retain URL or connection metadata outside the Worker's control. Workers observability, Logpush and tail consumers are off for this deployment; Cloudflare may still report aggregate usage. Do not put credentials in the URL. Use the Android app's on-device lookup if you do not want to send coordinates to the hosted service.

## Data and attribution

- **Address points:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The [corresponding published v1 database](https://github.com/reihlinstinct/parking-reporter-app/tree/02346098300e7148398eb36844808431cec58661/tools/address-lookup/data/v1) and builder in this repo make the derived lookup data available under ODbL 1.0. The app project records a legacy source-verification caveat for the original bytes in its [provenance and licence notes](https://github.com/reihlinstinct/parking-reporter-app/blob/02346098300e7148398eb36844808431cec58661/docs/address-lookup.md).
- **Street names and codes:** the published v1 app registry, from the Israel Population and Immigration Authority's [national street registry](https://data.gov.il/he/datasets/population_authority/321/9ad3862c-8391-4b2f-84a4-2d4c68625f4b), as documented in the linked upstream notes. [data.gov.il terms of use](https://data.gov.il/terms-of-use). The legacy street-input caveat also applies.
- **Coverage:** Israel Central Bureau of Statistics (CBS), Statistical Areas 2022, Jerusalem locality 3000 subset. [CBS source and licence notice](https://github.com/reihlinstinct/parking-reporter-app/blob/02346098300e7148398eb36844808431cec58661/app/src/main/assets/licenses/CBS.txt). Geography is unmodified from the published app shards; CBS does not endorse this service.

Code is MIT; data retains its respective terms. The build hashes public input files against the pinned index and never reads a private repository. Lookup builds no request-dependent URL and makes no network requests at runtime.

## Develop and deploy

Node 22.12+ and npm are required. `npm run build:data -- /path/to/parking-reporter-app` uses a local checkout of the pinned inputs if public GitHub raw data is temporarily unreachable.

```sh
npm ci
npm run build:data
npm test
npm run build:worker
npm run dev
```

Test locally with `curl 'http://localhost:8787/v1/lookup?lat=31.7683&lon=35.2137'`. Deploy a reviewed version with `npm run deploy` from a Cloudflare Workers Free account. Keep Workers Logs, invocation logs, traces, tail consumers and preview URLs off. Verify the account is on Workers Free and use the dedicated deployment credential from secure storage. See [design](ARCHITECTURE.md) and [responsible disclosure](SECURITY.md).
