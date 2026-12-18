import { parcelName, type TownAtlas } from '@aivilization/observability';

/**
 * Human labels for what the fishbowl names. An internal id (`parcel-grant-west-2`, `cg:r100`, a
 * migrant cohort serial) is a key for clicking, never text: a label falls back to a plain
 * description of what the thing is.
 */
export { parcelName };

/** An address, a parcel, or a plain 「镇上某处」. Never the location id. */
export function placeName(data: Pick<TownAtlas, 'sites' | 'map'>, id: string): string {
  const site =
    data.sites.find((s) => s.id === 'place:' + id) ??
    data.sites.find((s) => s.id === id) ??
    data.sites.find((s) => s.locationId === id && s.id.startsWith('place:'));
  if (site) return site.name;
  const lot = id.replace(/^parcel:/u, '');
  if (data.map?.parcels.some((p) => p.parcelId === lot)) return parcelName(data.map, lot);
  return '镇上某处';
}

/** Someone the record gives no name: a migrant by trade, otherwise only as a person. */
export const nameless = (occupation?: string) =>
  occupation ? '一位外地' + occupation : '一位居民';

/** A firm that is not on the map at this commit. */
export const firmName = (data: Pick<TownAtlas, 'sites'>, id: string) =>
  data.sites.flatMap((s) => s.firms).find((f) => f.id === id)?.name ?? '一家企业';
