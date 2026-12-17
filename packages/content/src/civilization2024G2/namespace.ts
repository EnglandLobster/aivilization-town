/**
 * The multi-town generation-2 preset (`civilization-2024-g2`): three 100-person member towns
 * sharing the existing county-g2 map, each with its own resource/industry endowment:
 *
 * - `lingkou` (岭口): resource town — clay, sand, timber, brick kilns, farming;
 * - `hewan` (河湾): processing town — cement, timber/furniture, textiles, garments, shoes,
 *   hardware and repair;
 * - `chengguan` (城关): county seat — commerce, food processing/catering, services, public
 *   administration, education/health and banking.
 *
 * The preset is separate from `civilization-2024-v5` and from the single-town `county-g2`
 * profile: old definitions and old archives are untouched. Data only.
 */
export const CIVILIZATION_2024_G2_ID = 'civilization-2024-g2' as const;
/** The versioned preset whose member towns found with the full county-g2 town offices. */
export const CIVILIZATION_2024_G2_V2_ID = 'civilization-2024-g2-v2' as const;
/** The versioned ten-town preset: the three core towns plus seven more 100-person members. */
export const CIVILIZATION_2024_G2_X10_ID = 'civilization-2024-g2-x10' as const;
export const CIV_G2_EPOCH_MS = 3_600_000;
export const CIV_G2_DAY_MS = 86_400_000;
export const CIV_G2_STARTS_AT = 0;
export const CIV_G2_TOWN_SIZE = 100 as const;

export const CIV_G2_TOWNS = [
  { townId: 'lingkou', namespacePrefix: 'lk:', name: '岭口' },
  { townId: 'hewan', namespacePrefix: 'hw:', name: '河湾' },
  { townId: 'chengguan', namespacePrefix: 'cg:', name: '城关' },
] as const;

/** The ten member towns of `civilization-2024-g2-x10`; the first three are the core preset. */
export const CIV_G2_X10_TOWNS = [
  ...CIV_G2_TOWNS,
  { townId: 'shiqiao', namespacePrefix: 'sq:', name: '石桥' },
  { townId: 'nanpo', namespacePrefix: 'np:', name: '南坡' },
  { townId: 'dongdu', namespacePrefix: 'dd:', name: '东渡' },
  { townId: 'beigang', namespacePrefix: 'bg:', name: '北港' },
  { townId: 'yunxi', namespacePrefix: 'yx:', name: '云溪' },
  { townId: 'xinzhen', namespacePrefix: 'xz:', name: '新镇' },
  { townId: 'fengqiao', namespacePrefix: 'fq:', name: '凤桥' },
] as const;

export type CivG2CoreTownId = (typeof CIV_G2_TOWNS)[number]['townId'];
export type CivG2TownId = (typeof CIV_G2_X10_TOWNS)[number]['townId'];

export const CIV_G2_TOWN_IDS: readonly CivG2CoreTownId[] = CIV_G2_TOWNS.map((town) => town.townId);
export const CIV_G2_X10_TOWN_IDS: readonly CivG2TownId[] = CIV_G2_X10_TOWNS.map(
  (town) => town.townId,
);

export function civG2Prefix(townId: CivG2TownId): string {
  return CIV_G2_X10_TOWNS.find((town) => town.townId === townId)!.namespacePrefix;
}

export function civG2TownName(townId: string): string {
  return CIV_G2_X10_TOWNS.find((town) => town.townId === townId)?.name ?? townId;
}

export function namespacedId(prefix: string, id: string): string {
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
}
