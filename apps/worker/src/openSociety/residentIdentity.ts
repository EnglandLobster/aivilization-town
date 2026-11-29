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
/** Every resident now in town, in ID order (creation and arrival order). O(population). */
export function residentIds(state: OpenSocietyState): string[] {
  return Object.keys(state.residents).sort();
}
