/**
 * The civ-v5 id namespaces (W5 Wave 0, RFC W5 D6, CF3): every id a member town founds (residents,
 * enterprises, places, stocks, banks) carries its town's prefix, so an actorId is unique across the
 * civilization. Data and one pure string transform; block Ⅱ applies it to the town definitions.
 */
export const CIV_V5_TOWNS = [
  { townId: 'qingshui', namespacePrefix: 'qs:', name: '清水' },
  { townId: 'dongdu', namespacePrefix: 'dd:', name: '东渡' },
  { townId: 'beiling', namespacePrefix: 'bl:', name: '北岭' },
] as const;
export type CivV5TownId = (typeof CIV_V5_TOWNS)[number]['townId'];

export function civV5Prefix(townId: CivV5TownId): string {
  return CIV_V5_TOWNS.find((town) => town.townId === townId)!.namespacePrefix;
}

/** `qs:` + id; an id already in the namespace is returned unchanged (idempotent). */
export function namespacedId(prefix: string, id: string): string {
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
}
