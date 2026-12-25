import { normalizeStreet, projectReferencePoints } from './lookup.mjs';

// Validate before cleanup so spaces can separate a suffix, never two digits.
function houseKey(value) {
  const match = /^([0-9]{1,4})(?:[ \t]*([A-Za-zא-ת]))?$/u.exec(value.trim());
  return match ? match[1] + (match[2] ?? '').toLowerCase() : null;
}
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

// Keep GPS point attribution untouched. For an ambiguous typed attribution,
// the projector preserves the normalized source identity instead of a code.
export function compileExactPoints(rows, streetLookup) {
  return projectReferencePoints(rows, {aliases: streetLookup.exactAliases, streets: streetLookup.streets},
    house => houseKey(house) !== null);
}

// Compile once using the existing public, pinned registry and reference points.
// A conflicting point or outside shard prevents picking an exact address.
export function compileExactIndex(streetLookup, regions, outside) {
  const names = Object.create(null), aliases = Object.create(null), addresses = Object.create(null);
  for (const [code, name] of streetLookup.streets) names[code] = name;
  for (const [alias, codes] of streetLookup.exactAliases) aliases[alias] = codes.size === 1 ? [...codes][0] : null;
  const candidates = (code, identity) => code ? [code] : streetLookup.exactAliases.get(identity) ?? [];
  for (const [, , points] of regions) for (const [x, y, house, code, identity] of points) {
    const number = houseKey(house);
    if (number === null || !Number.isInteger(x) || !Number.isInteger(y)) continue;
    for (const candidate of candidates(code, identity)) {
      if (!Object.hasOwn(names, candidate)) continue;
      const key = `${candidate}/${number}`;
      // Do not let another point or spelling conceal ambiguous attribution.
      if (!code) addresses[key] = null;
      else {
        const row = [x, y, number];
        if (!Object.hasOwn(addresses, key)) addresses[key] = row;
        else if (addresses[key] && !samePoint(addresses[key], row)) addresses[key] = null;
      }
    }
  }
  for (const points of outside) for (const [, , house, code, identity] of points) {
    const number = houseKey(house);
    if (number === null) continue;
    for (const candidate of candidates(code, identity)) {
      const key = `${candidate}/${number}`;
      if (Object.hasOwn(addresses, key)) addresses[key] = null;
    }
  }
  return {names, aliases, addresses};
}

export function exactAddress(index, query) {
  if (typeof query !== 'string' || query.length > 160 || /[\p{C}\r\n]/u.test(query)) return {error: 'invalid_address'};
  // Accept only an address with a house number, not free-form search or fuzzy
  // guesses. Aliases must exist in the verified Jerusalem street index.
  const input = query.normalize('NFKC').trim().replace(/^(?:רחוב|רח['׳.]|street)\s+/iu, '');
  const match = /^(\S.*?)[ \t]+([0-9]{1,4}(?:[ \t]*[A-Za-zא-ת])?)$/u.exec(input);
  if (!match || !/[\p{L}]/u.test(match[1])) return {error: 'invalid_address'};
  const alias = normalizeStreet(match[1]);
  if (!Object.hasOwn(index.aliases, alias)) return {error: 'address_not_found'};
  const code = index.aliases[alias];
  if (code === null) return {error: 'address_ambiguous'};
  const key = `${code}/${houseKey(match[2])}`;
  if (!Object.hasOwn(index.addresses, key)) return {error: 'address_not_found'};
  const value = index.addresses[key];
  if (value === null) return {error: 'address_ambiguous'};
  return {CaseStreetCode: code, CaseStreetName: index.names[code], CaseHouseNumber: value[2],
          CoordinateX: value[0], CoordinateY: value[1], AddressMatchType: 'exact_text'};
}
