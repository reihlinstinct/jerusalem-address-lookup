# Architecture

```mermaid
flowchart LR
  A[Public app revision and v1 address shards] --> B[Build: verify hashes, project points]
  B --> W[Read-only Worker bundle]
  S[Shortcut: photo latitude and longitude] --> W
  W --> R[Five CreateCase fields, optional source and distance fields, or an explicit error]
  R --> C[Use the case fields without changing the input GPS]
```

The build reproduces the Android lookup's pinned national street-name index, vetted alias map and v1 CBS routing shards. It projects address points to integer ITM once at build time and retains unmapped points for ambiguity checks. Point-in-polygon uses the WGS84 longitude/latitude plane used by the app, with shared edges included and hole interiors excluded. Candidate boxes have the same 0.003-degree halo. Addresses in the outside shard can compete for nearest place but cannot establish coverage. The nearby search inspects candidate-region points plus the outside shard. If needed, the fallback searches all in-coverage shards. No request fetches data or writes logs.

The app uses a dataset filter at build time and a separate municipal payload check after it picks an address. We preserve that split so points the app includes can still count toward ambiguity. Points outside the app's bounding rectangle or without an app-recognized number are excluded at build time, even in the outside shard. The photo GPS must pass the published coverage check. Near an edge, outside-shard points can affect confidence but can neither establish coverage nor be returned as the address. An outside-shard point within 35 m that is closer than any usable in-coverage point returns `address_not_clear`. Unusable in-coverage points do not override this guard. The API additionally refuses a selected code or house number that would not pass the case form.

Selection skips in-coverage points with an unusable street code or house number. If no usable point is within 35 m, the Worker picks the nearest usable point across all in-coverage shards and returns `AddressMatchType: "nearest_far"` with rounded `DistanceMeters`. A distinct address closer than or less than 8 m farther away triggers `HouseNumberSource: "nearest_of_ambiguous"`; a contender with a different or unknown street code also triggers `StreetSource: "nearest_of_ambiguous"`. Ties keep the pinned candidate order, so repeated lookups make the same choice. This Worker policy differs from the Android app, which refuses distant or ambiguous matches. A missing GPS field or an error should stop the Shortcut before a case is filed. There is no persistence, queue, database write, municipal credential or submission API in this service. The compiled address data contains public street-reference data only, never query coordinates.
