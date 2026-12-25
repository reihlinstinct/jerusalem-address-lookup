import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { compilePoints, streetIndex } from '../src/lookup.mjs';
import { compileExactIndex, compileExactPoints } from '../src/exact-address.mjs';

const revision = '02346098300e7148398eb36844808431cec58661';
const indexPin = '3d56c9386db6d48d655ce72141bc224da1233f6ba90374ba7f2471f084ef5dd8';
const aliasPin = '0fa3801b2916b25823f6a1223b3bcddef3e8df52e2348133c85ea1ccebfd83f4';
const root = process.argv[2];
async function load(path, pin) {
  let body;
  if (root) body = await readFile(resolve(root, path));
  else {
    const res = await fetch(`https://raw.githubusercontent.com/reihlinstinct/parking-reporter-app/${revision}/${path}`, {
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw Error(`Pinned source fetch failed (${res.status}): ${path}`);
    body = Buffer.from(await res.arrayBuffer());
  }
  if (createHash('sha256').update(body).digest('hex') !== pin) throw Error(`Pinned source mismatch: ${path}`);
  return JSON.parse(body);
}
const index = await load('app/src/main/assets/address-index.json', indexPin);
const aliases = await load('app/src/main/resources/municipal/verified-street-aliases.json', aliasPin);
const streets = streetIndex(index.streets, aliases);
const regions = [], outside = [], typedRegions = [], typedOutside = [];
// Preserve index order. A bounded fan-out avoids a burst against the public host.
for (let i = 0; i < index.regions.length; i += 8) {
  const docs = await Promise.all(index.regions.slice(i, i + 8).map(async region => [region, await load(
    `tools/address-lookup/data/v1/${region.id}.json`, region.sha256,
  )]));
  for (const [{bbox}, doc] of docs) {
    const points = compilePoints(doc.addresses, streets);
    const typedPoints = compileExactPoints(doc.addresses, streets);
    if (bbox) {
      regions.push([bbox, doc.polygons, points]);
      typedRegions.push([bbox, doc.polygons, typedPoints]);
    } else {
      outside.push(points);
      typedOutside.push(typedPoints);
    }
  }
}
if (regions.length !== 243 || outside.length !== 1) throw Error('Incomplete address coverage bundle.');
const output = new URL('../generated/', import.meta.url);
await mkdir(output, {recursive: true});
await writeFile(new URL('data.json', output), JSON.stringify({regions, outside,
  exact: compileExactIndex(streets, typedRegions, typedOutside)}));
console.log(`Verified and built ${regions.length} geographic shards plus the outside-coverage ambiguity shard.`);
