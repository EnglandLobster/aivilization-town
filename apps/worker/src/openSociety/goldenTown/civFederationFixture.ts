/**
 * The W5 golden federation (W5 Wave 0, RFC W5 §6 S16, §9 金样联邦): three towns of eight people.
 *
 * A scripted fixture, never a live civilization and never a claim about scale. The generator is
 * pure and clock-free: the same JSON comes out on every run, and `w5Seams.test.ts` opens the
 * committed snapshot in `specs/data/w5-civ/` once and compares it with the generator. Golden town v4
 * is not edited: its digest is recorded, and every member town casts the same three households from
 * it (Zhou's noodle shop, Li's kiln, Wang's repair shop) under its own id namespace, so a person's
 * id is unique across the civilization (CF3). Each town has a passenger and a freight station, one
 * commercial bank (Li Guo is its officer) and one manufacturer (the kiln); Beiling adds a trader
 * (Wang Qi). The genesis ledger is empty: its head is the genesis hash of the skeleton.
 *
 * The beats are not in the snapshot: each block writes its own (`tradeBeats.ts`,
 * `migrationBeats.ts`, `engineBeats.ts`), so no two blocks ever edit one file.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  CIV_V5_EPOCH_MS,
  CIV_V5_ROUTES,
  CIV_V5_TOWNS,
  CIVILIZATION_2024_V5_ID,
  namespacedId,
  type CivV5TownId,
} from '@aivilization/content/civilization2024V5';
import { W5_FEATURE_KEYS, type W5FeatureKey } from '../featureRegistry';
import type { W2aPerson } from './w2aCountyFixture';
import { w3CountyFixture } from './w3CountyFixture';

export const CIV_FEDERATION_FIXTURE_VERSION = 'w5-civ-fixture-v1' as const;

/** The three households each member town casts from golden town v4 (8 people). */
const CAST_HOUSEHOLDS = ['hh-zhou', 'hh-li', 'hh-wang'] as const;

export type CivFixtureTown = {
  readonly townId: CivV5TownId;
  readonly namespacePrefix: string;
  readonly name: string;
  readonly people: readonly W2aPerson[];
  readonly stations: { readonly passengerStationId: string; readonly freightStationId: string };
  readonly institutions: {
    readonly commercialBank: { readonly bankId: string; readonly officerId: string };
    readonly manufacturer: { readonly enterpriseId: string; readonly placeId: string };
    readonly trader?: { readonly enterpriseId: string; readonly ownerId: string };
  };
};

export type CivFederationFixture = {
  readonly version: typeof CIV_FEDERATION_FIXTURE_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly civilizationId: typeof CIVILIZATION_2024_V5_ID;
  readonly epochMs: number;
  readonly base: {
    readonly fixtureVersion: 'w3-county-fixture-v1';
    readonly digest: string;
    readonly households: readonly string[];
  };
  readonly towns: readonly CivFixtureTown[];
  readonly routes: typeof CIV_V5_ROUTES;
  readonly genesisLedger: { readonly head: string; readonly records: readonly never[] };
  readonly keys: readonly W5FeatureKey[];
  readonly beatFiles: readonly string[];
};

function castFor(prefix: string, people: readonly W2aPerson[]): W2aPerson[] {
  const ns = (id: string) => namespacedId(prefix, id);
  return people
    .filter((person) => (CAST_HOUSEHOLDS as readonly string[]).includes(person.householdId))
    .map((person) => ({
      ...person,
      id: ns(person.id),
      householdId: ns(person.householdId),
      placeId: ns(person.placeId),
      ...(person.employerId === undefined ? {} : { employerId: ns(person.employerId) }),
    }));
}

export function civFederationFixture(): CivFederationFixture {
  const base = w3CountyFixture();
  const towns: CivFixtureTown[] = CIV_V5_TOWNS.map((town) => {
    const ns = (id: string) => namespacedId(town.namespacePrefix, id);
    return {
      townId: town.townId,
      namespacePrefix: town.namespacePrefix,
      name: town.name,
      people: castFor(town.namespacePrefix, base.people),
      stations: {
        passengerStationId: ns('passenger-station'),
        freightStationId: ns('freight-station'),
      },
      institutions: {
        commercialBank: { bankId: ns('bank'), officerId: ns('r-li-guo') },
        manufacturer: { enterpriseId: ns('e-kiln'), placeId: ns('kiln') },
        ...(town.townId === 'beiling'
          ? { trader: { enterpriseId: ns('e-trader'), ownerId: ns('r-wang-qi') } }
          : {}),
      },
    };
  });
  const skeleton = { civilizationId: CIVILIZATION_2024_V5_ID, routes: CIV_V5_ROUTES, towns };
  return {
    version: CIV_FEDERATION_FIXTURE_VERSION,
    evidence: 'scripted-fixture',
    civilizationId: CIVILIZATION_2024_V5_ID,
    epochMs: CIV_V5_EPOCH_MS,
    base: {
      fixtureVersion: 'w3-county-fixture-v1',
      digest: canonicalJsonDigest(base),
      households: [...CAST_HOUSEHOLDS],
    },
    towns,
    routes: CIV_V5_ROUTES,
    genesisLedger: { head: `genesis:${canonicalJsonDigest(skeleton)}`, records: [] },
    keys: [...W5_FEATURE_KEYS],
    beatFiles: ['tradeBeats.ts', 'migrationBeats.ts', 'engineBeats.ts'],
  };
}
