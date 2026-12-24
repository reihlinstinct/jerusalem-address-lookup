import { itm } from './itm.mjs';

const finals = {'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ'};
const normalize = text => text.normalize('NFKC').replace(/[ךםןףץ]/g, char => finals[char]).replace(/[^\p{L}\p{Nd}]/gu, '');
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
  for (const [alias, full] of Object.entries(verifiedAliases)) {
    const codes = [...streets].filter(([, name]) => normalize(name) === normalize(full)).map(([code]) => code);
    const key = normalize(alias), existing = aliases.get(key);
    if (codes.length === 1 && (!existing || (existing.size === 1 && existing.has(codes[0])))) aliases.set(key, new Set(codes));
  }
  return {streets, aliases};
}

// Compile before deployment, so coordinate projection and normalization of all
// source points never run on the Worker. Keep unmapped points for ambiguity.
export function compilePoints(rows, {aliases, streets}) {
  return rows.flatMap(([lat, lon, house, street]) => {
    if (!lookupBounds(lat, lon) || !/^\p{Nd}+[\p{L}\p{N} /-]*$/u.test(String(house))) return [];
    const identity = normalize(street), codes = aliases.get(identity);
    const code = codes?.size === 1 ? codes.values().next().value : null;
    return [[...itm(lat, lon), String(house), code, code ? streets.get(code) : identity]];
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

export function nearest(pointGroups, x, y, outsideGroups = []) {
  // Stable sort mirrors Kotlin for equal distances. Dedup by street/house,
  // retaining the nearest point for that address.
  const local = [];
  const collect = (groups, outside) => {
    for (const points of groups) for (const row of points) {
      const squared = (row[0] - x)**2 + (row[1] - y)**2;
      if (squared <= 150**2) local.push([squared, row, outside]);
    }
  };
  collect(pointGroups, false);
  collect(outsideGroups, true);
  local.sort(([a], [b]) => a - b);
  if (!local.length || local[0][0] > 35**2) return null;
  const [distance, [, , house, code, street], outside] = local[0];
  if (outside) return null;
  // StreetDirectory is also used for display. A winning row must meet the
  // additional exact CreateCase format before we return it to a Shortcut.
  if (!code || !/^[0-9]+$/.test(code) || !/^[0-9]+[\p{L}\p{N}_ /-]*$/u.test(house) || house.length > 16) return null;
  // Only distinct addresses less than 8 m farther away affect confidence.
  // Keep the closest valid point and mark the fields affected by ambiguity.
  const closestMeters = Math.sqrt(distance);
  let addressAmbiguous = false, streetAmbiguous = false;
  for (const [squared, [, , secondHouse, secondCode]] of local) {
    if (Math.sqrt(squared) - closestMeters >= 8) break;
    if (secondCode !== code) { addressAmbiguous = streetAmbiguous = true; break; }
    if (secondHouse !== house) addressAmbiguous = true;
  }
  const approximation = 'nearest_of_ambiguous';
  // X/Y always come from the photo's GPS, not the reference building.
  return {
    CaseStreetCode: code, CaseStreetName: street, CaseHouseNumber: house, CoordinateX: x, CoordinateY: y,
    ...(addressAmbiguous && {HouseNumberSource: approximation}),
    ...(streetAmbiguous && {StreetSource: approximation}),
  };
}

export function lookup(data, lat, lon) {
  if (!lookupBounds(lat, lon)) return {error: 'outside_coverage'};
  const regions = data.regions.filter(([b]) => lon >= b[0] - .003 && lon <= b[2] + .003 && lat >= b[1] - .003 && lat <= b[3] + .003);
  if (!regions.some(([, polygons]) => polygons.some(poly => inPolygon(poly, lon, lat)))) return {error: 'outside_coverage'};
  return nearest(regions.map(([, , points]) => points), ...itm(lat, lon), data.outside) ?? {error: 'address_not_clear'};
}
