import type { OpenSocietyManifest, OpenSocietyState, ResidentIdentity } from './types';

const byManifest = new WeakMap<OpenSocietyManifest, ReadonlyMap<string, ResidentIdentity>>();
/**
 * A resident's identity: from the manifest for the initial residents, from state for those who
 * arrived later. A map lookup, built once per manifest object.
 */
export function residentIdentity(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  id: string,
): ResidentIdentity | undefined {
  const arrived = state.arrivedResidents;
  if (arrived !== undefined && Object.hasOwn(arrived, id)) return arrived[id];
  let initial = byManifest.get(manifest);
  if (initial === undefined) {
    initial = new Map(manifest.residents.map((r) => [r.id, r]));
    byManifest.set(manifest, initial);
  }
  return initial.get(id);
}
/**
 * Every resident now in town, in ID order: a stable order to iterate in. It is the arrival order
 * only while serials fit the series' width; use `arrivedResidentIds` where that matters.
 * O(population).
 */
export function residentIds(state: OpenSocietyState): string[] {
  return Object.keys(state.residents).sort();
}
/**
 * The residents who arrived after the founding, in arrival order. They all come from the one
 * newcomer series (`<prefix>-<serial>`, zero-padded and never truncated), so a longer ID is a
 * later serial and IDs of one length compare as text. Independent of the table's key order.
 */
export function arrivedResidentIds(state: Pick<OpenSocietyState, 'arrivedResidents'>): string[] {
  return Object.keys(state.arrivedResidents ?? {}).sort(
    (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0),
  );
}
