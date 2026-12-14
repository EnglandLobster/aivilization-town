import type { BirthRegistration } from '@aivilization/society';
import type { OpenSocietyManifest, OpenSocietyState, ResidentIdentity } from './types';

const byManifest = new WeakMap<OpenSocietyManifest, ReadonlyMap<string, ResidentIdentity>>();
const birthsByResident = new WeakMap<
  Readonly<Record<string, BirthRegistration>>,
  ReadonlyMap<string, BirthRegistration>
>();
/**
 * The birth registration a born resident carries, by resident ID. The life-course ledger is where
 * a birth is recorded; the identity an arrival table holds came later, so journals committed before
 * it have the registration alone. Built once per births table.
 */
function birthOfResident(state: OpenSocietyState, id: string) {
  const births = state.lifeCourse?.births;
  if (births === undefined) return undefined;
  let byResident = birthsByResident.get(births);
  if (byResident === undefined) {
    byResident = new Map(Object.values(births).map((birth) => [birth.residentId, birth]));
    birthsByResident.set(births, byResident);
  }
  return byResident.get(id);
}
/**
 * A resident's identity: from the manifest for the initial residents, from state for those who
 * arrived later, and from the life-course ledger for a birth whose arrival identity an older
 * journal never recorded. A map lookup, built once per table object.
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
  const known = initial.get(id);
  if (known !== undefined) return known;
  // Compatibility for a journal from before a birth recorded an arrival identity: the life-course
  // registration is the identity fact. A body that has left town no longer carries the name, so
  // the resident ID is the name of record.
  const birth = birthOfResident(state, id);
  if (birth === undefined) return undefined;
  return {
    id,
    displayName: state.world.agents[id]?.registration?.displayName ?? id,
    background: 'dependent',
    acquaintances: [...birth.partnerIds],
  };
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
