/**
 * The block Ⅱ golden federation (W5, RFC W5 §9 金样联邦; evidence grade: scripted fixture).
 *
 * Three real civ-v5 member definitions (`@aivilization/content/civilization2024V5`, the published
 * parameters, banks, stations, lines and `civ` clauses), each founded with exactly the eight people
 * the Wave 0 snapshot casts for it (`specs/data/w5-civ/w5-civ-fixture-v1.json`, ids already in the
 * town's namespace) instead of the 150-person county opening. The cast lives in the county homes of
 * its household and starts with an even purse; the Li and Wang adults open at the passenger
 * station, the Zhou household at home. Children are dependents of nobody until a script records a
 * guardianship. Founding goes through the ordinary manifest path, so every W1–W5 slice
 * (W3 live cadences, W4 opening banks, the block Ⅱ founding slice) is the one a real town gets.
 *
 * Pure and clock-free: the same manifests come out on every call.
 */
import {
  civV5MemberDefinitions,
  CIV_V5_TOWNS,
  type CivV5TownId,
} from '@aivilization/content/civilization2024V5';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import type { GeneratedPopulationTerms, TownDefinition } from '@aivilization/world';
import { createOpenSocietyManifest } from '../manifest';
import { COUNTY_V2_COMMERCE, TOWN_FEATURES } from '../runProfile';
import type { OpenSocietyManifest } from '../types';
import { civFederationFixture, type CivFixtureTown } from '../goldenTown/civFederationFixture';

/** Every golden-federation resident opens with 3,000 元 (whole cents). */
export const GOLDEN_FEDERATION_OPENING_BALANCE = 300_000;

function newcomerSeries(prefix: string): GeneratedPopulationTerms {
  const v0 = TOWN_DEFINITION_V0.founding.population;
  if (v0.kind !== 'generated') throw new Error('golden-federation-v0-population');
  return {
    ...v0,
    series: { ...v0.series, idPrefix: `${prefix.replace(/[^a-z0-9]/gu, '')}-newcomer` },
    // County goods and trades: a newcomer arrives with no goods and, if settled, farms.
    settled: {
      ...v0.settled,
      inventory: [],
      jobsByMinimumEducation: [
        { minimumEducation: 0, options: [{ occupation: '农民', share: 1 }] },
      ],
    },
  };
}

/** One member definition with the fixture cast as its whole founding population. */
export function goldenMemberDefinition(base: TownDefinition, town: CivFixtureTown): TownDefinition {
  const spatial = base.spatial;
  if (spatial.layout !== 'explicit-areas') throw new Error('golden-federation-layout');
  const homes = spatial.places.filter((place) => place.type === '住宅').map((p) => p.locationId);
  const households = [...new Set(town.people.map((person) => person.householdId))];
  const station = base.civ?.trade?.federation?.passengerStationId;
  if (station === undefined) throw new Error('golden-federation-not-federated');
  const residents = town.people.map((person) => {
    const home = homes[households.indexOf(person.householdId) % homes.length]!;
    // The Li and Wang adults wait at the passenger station; the Zhou household stays home.
    const travelling = person.lifeStage === 'adult' && !person.householdId.endsWith('hh-zhou');
    return {
      id: person.id,
      displayName: person.displayName,
      background: person.lifeStage === 'adult' ? person.role : 'dependent',
      acquaintances: town.people
        .filter((other) => other.householdId === person.householdId && other.id !== person.id)
        .map((other) => other.id),
      locationId: travelling ? station : home,
      residenceLocationId: home,
      educationScore: person.lifeStage === 'adult' ? 60 : 30,
      balance: GOLDEN_FEDERATION_OPENING_BALANCE,
      residentialTier: 1,
      job: null,
      inventory: {},
    };
  });
  const adults = residents.filter((resident) => resident.background !== 'dependent');
  const w4 = base.w4;
  const banking = w4?.banking;
  return {
    ...base,
    id: `${base.id}+golden-federation-v1`,
    founding: {
      ...base.founding,
      population: {
        ...base.founding.population,
        kind: 'explicit',
        residents,
        // Founding refuses households (the county reader keeps them in its opening).
        households: [],
        // The v0 newcomer series under this town's prefix: a town may then enable its voted
        // immigration ceiling (the quota inter-town arrivals obey).
        newcomers: newcomerSeries(town.namespacePrefix),
      },
    },
    // The county remittances name county people; the cast has none.
    ...(base.w1 === undefined
      ? {}
      : { w1: { ...base.w1, transfers: { ...base.w1.transfers, rules: [] } } }),
    ...(banking?.bank?.openingBanks === undefined
      ? {}
      : {
          w4: {
            ...w4,
            banking: {
              ...banking,
              bank: {
                ...banking.bank,
                // One cast adult officer per opening bank, from the end of the cast.
                openingBanks: banking.bank.openingBanks.map((bank, index) => ({
                  ...bank,
                  officerIds: [adults[adults.length - 1 - index]!.id],
                })),
              },
            },
          },
        }),
  };
}

/** The three golden manifests, keyed by town id, founded the ordinary way. */
export function goldenFederationManifests(
  immigration: Partial<
    Record<CivV5TownId, { readonly maxArrivalsPerInterval: number; readonly maxPopulation: number }>
  > = {},
): Readonly<Record<CivV5TownId, OpenSocietyManifest>> {
  const fixture = civFederationFixture();
  const members = civV5MemberDefinitions();
  return Object.fromEntries(
    CIV_V5_TOWNS.map(({ townId }) => {
      const town = fixture.towns.find((entry) => entry.townId === townId)!;
      const definition = goldenMemberDefinition(members[townId], town);
      const manifest = createOpenSocietyManifest({
        definition,
        simulationId: `golden-federation-${townId}`,
        seed: `golden-federation-${townId}`,
        ...TOWN_FEATURES,
        ...COUNTY_V2_COMMERCE,
        ...(immigration[townId] === undefined ? {} : { immigration: immigration[townId] }),
      });
      return [townId, manifest];
    }),
  ) as Record<CivV5TownId, OpenSocietyManifest>;
}
