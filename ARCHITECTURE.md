# Architecture

```mermaid
flowchart LR
  A[Public app revision and v1 address shards] --> B[Build: verify hashes, project points]
  B --> W[Read-only Worker bundle]
  S[Shortcut: photo latitude and longitude] --> W
  W --> R[Five CreateCase fields or an explicit error]
  R --> C[Confirm the suggested address on device]
```

The build reproduces the Android lookup's pinned national street-name index, vetted alias map and v1 CBS routing shards. It projects address points to integer ITM once at build time and retains unmapped points for ambiguity checks. Point-in-polygon uses the WGS84 longitude/latitude plane used by the app, with shared edges included and hole interiors excluded. Candidate boxes have the same 0.003-degree halo. Addresses in the outside shard can compete for nearest place but cannot establish coverage. Runtime requests inspect only candidate-region points plus that outside shard, with no runtime data fetching or logging.

Success requires the unique closest numbered address with a street code, within 35 m and at least 8 m ahead of the next distinct address. A missing GPS field or an error should stop the Shortcut before a case is filed. There is no persistence, queue, database write, municipal credential or submission API in this service. The compiled address data contains public street-reference data only, never query coordinates.
