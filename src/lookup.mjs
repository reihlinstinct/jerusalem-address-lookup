import { itm } from './itm.mjs';

const finals = {'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ'};
export const normalizeStreet = text => text.normalize('NFKC').replace(/[ךםןףץ]/g, char => finals[char]).replace(/[^\p{L}\p{Nd}]/gu, '');
const normalize = normalizeStreet;
const lookupBounds = (lat, lon) => lat >= 31.65 && lat <= 31.95 && lon >= 35.05 && lon <= 35.35;

export function streetIndex(streetRows, verifiedAliases) {
  const streets = new Map(), aliases = new Map();
  for (const row of streetRows) {
    const code = String(row.StreetCode), name = row.StreetName;
    streets.set(code, name);
    for (const alias of [name, row.StreetArabicName, ...(row.aliases ?? [])]) {
      const key = typeof alias === 'string' && normalize(alias);
      if (!key) continue;
      if (!aliases.has(key)) aliases.set(key, new Set());
      aliases.get(key).add(code);
    }
  }
  // Typed addresses must see conflicts that the existing GPS lookup ignores.
  const exactAliases = new Map([...aliases].map(([key, codes]) => [key, new Set(codes)]));
  for (const [alias, full] of Object.entries(verifiedAliases)) {
    const codes = [...streets].filter(([, name]) => normalize(name) === normalize(full)).map(([code]) => code);
    const key = normalize(alias), existing = aliases.get(key);
    if (key && codes.length) {
      if (!exactAliases.has(key)) exactAliases.set(key, new Set());
      for (const code of codes) exactAliases.get(key).add(code);
    }
    if (codes.length === 1 && (!existing || (existing.size === 1 && existing.has(codes[0])))) aliases.set(key, new Set(codes));
  }
  return {streets, aliases, exactAliases};
}

// Compile before deployment, so coordinate projection and normalization of all
// source points never run on the Worker. Keep unmapped points for ambiguity.
export function compilePoints(rows, streetLookup) {
  return projectReferencePoints(rows, streetLookup, house => /^\p{Nd}+[\p{L}\p{N} /-]*$/u.test(house));
}

export function projectReferencePoints(rows, {aliases, streets}, acceptsHouse) {
  return rows.flatMap(([lat, lon, house, street]) => {
    const text = String(house);
    if (!lookupBounds(lat, lon) || !acceptsHouse(text)) return [];
    const identity = normalize(street), codes = aliases.get(identity);
    const code = codes?.size === 1 ? codes.values().next().value : null;
    return [[...itm(lat, lon), text, code, code ? streets.get(code) : identity]];
  });
}

export function ringPosition(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    if (Math.abs((lat - ay)*(bx - ax) - (lon - ax)*(by - ay)) <= 1e-12 &&
        lon >= Math.min(ax, bx) - 1e-12 && lon <= Math.max(ax, bx) + 1e-12 &&
        lat >= Math.min(ay, by) - 1e-12 && lat <= Math.max(ay, by) + 1e-12) return 0;
    if ((ay > lat) !== (by > lat) && lon < (bx - ax)*(lat - ay)/(by - ay) + ax) inside = !inside;
  }
  return inside ? 1 : -1;
}

export function inPolygon(polygon, lon, lat) {
  const [outer, ...holes] = polygon.map(ring => ringPosition(ring, lon, lat));
  return outer === 0 || holes.includes(0) || (outer === 1 && !holes.includes(1));
}

// StreetDirectory is also used for display. A selected row must satisfy the
// additional CreateCase field validation before it is returned to a Shortcut.
const usable = ([, , house, code]) => !!code && /^[0-9]+$/.test(code) &&
  /^[0-9]+[\p{L}\p{N}_ /-]*$/u.test(house) && house.length <= 16;
const squaredDistance = ([e, n], x, y) => (e - x)**2 + (n - y)**2;
const nearbyLimit = 35;

function result(groups, winner, x, y) {
  const [squared, [, , house, code, street]] = winner;
  const meters = Math.sqrt(squared);
  const cutoff = (meters + 8)**2;
  let addressAmbiguous = false, streetAmbiguous = false;
  contenders: for (const points of groups) for (const row of points) {
    const [, , secondHouse, secondCode] = row;
    if (secondCode === code && secondHouse === house) continue;
    const distance = squaredDistance(row, x, y);
    if (distance > cutoff || Math.sqrt(distance) - meters >= 8) continue;
    addressAmbiguous = true;
    if (secondCode !== code) { streetAmbiguous = true; break contenders; }
  }
  const approximation = 'nearest_of_ambiguous';
  // X/Y always come from the photo's GPS, not the reference building.
  return {
    CaseStreetCode: code, CaseStreetName: street, CaseHouseNumber: house, CoordinateX: x, CoordinateY: y,
    ...(addressAmbiguous && {HouseNumberSource: approximation}),
    ...(streetAmbiguous && {StreetSource: approximation}),
    ...(meters > nearbyLimit && {AddressMatchType: 'nearest_far', DistanceMeters: Math.round(meters)}),
  };
}

export function nearest(pointGroups, x, y, outsideGroups = [], fallbackGroups = pointGroups) {
  let near, far;
  const limit = nearbyLimit**2;
  // One pass over local regions. Strict comparison preserves input order on ties.
  for (const points of pointGroups) for (const row of points) {
    const distance = squaredDistance(row, x, y);
    if (distance <= limit && (!near || distance < near[0]) && usable(row)) near = [distance, row];
  }
  // A close outside point can beat a usable in-coverage candidate. An
  // unusable in-coverage row must not hide it. Ties favor the usable row.
  for (const points of outsideGroups) for (const row of points) {
    const distance = squaredDistance(row, x, y);
    if (distance <= limit && (!near || distance < near[0])) return null;
  }
  if (near) return result([...pointGroups, ...outsideGroups], near, x, y);

  // Outside shards can affect confidence but are never eligible for the fallback.
  // Scan every in-coverage shard, not just the local routing halo.
  for (const points of fallbackGroups) for (const row of points) {
    const distance = squaredDistance(row, x, y);
    if ((!far || distance < far[0]) && usable(row)) far = [distance, row];
  }
  return far ? result([...fallbackGroups, ...outsideGroups], far, x, y) : null;
}

export function lookup(data, lat, lon) {
  if (!lookupBounds(lat, lon)) return {error: 'outside_coverage'};
  const regions = data.regions.filter(([b]) => lon >= b[0] - .003 && lon <= b[2] + .003 && lat >= b[1] - .003 && lat <= b[3] + .003);
  if (!regions.some(([, polygons]) => polygons.some(poly => inPolygon(poly, lon, lat)))) return {error: 'outside_coverage'};
  return nearest(regions.map(([, , points]) => points), ...itm(lat, lon), data.outside, data.regions.map(([, , points]) => points)) ?? {error: 'address_not_clear'};
}
