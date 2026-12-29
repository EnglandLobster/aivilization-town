/** The county with a handful of residents, for tests that need a town but not its 150 people. */
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import type { ExplicitResident, TownDefinition } from '@aivilization/world';

const HOME = 'county-home-1';
const residents = (count: number): ExplicitResident[] =>
  Array.from({ length: count }, (_, index) => {
    const serial = String(index + 1).padStart(4, '0');
    return {
      id: `resident-${serial}`,
      displayName: `市民 ${serial}`,
      background: '喜欢倾听与记录，对人的不同看法感到好奇。',
      locationId: HOME,
      residenceLocationId: HOME,
      educationScore: index * 80,
      balance: 10_000 + index * 2_500,
      residentialTier: 1,
      job: null,
      inventory: {},
    };
  });

export function smallCounty(count: number): TownDefinition {
  const { gen2: rawGen2, w2: _w2, w2b: _w2b, ...baseDef } = COUNTY_TOWN_2024_G2_DEFINITION;
  void _w2;
  void _w2b;
  const cleanGen2 =
    rawGen2 === undefined
      ? undefined
      : (() => {
          const {
            opening: _opening,
            scheduling: _scheduling,
            lifeScheduler: _lifeScheduler,
            temperament: _temperament,
            intentions: _intentions,
            circumstances: _circumstances,
            // Nor do hundreds of ordinary households stand around a handful of people.
            settlement: _settlement,
            ...restGen2
          } = rawGen2;
          void _opening;
          void _scheduling;
          void _lifeScheduler;
          void _temperament;
          void _intentions;
          void _circumstances;
          void _settlement;
          return restGen2;
        })();
  const { w1 } = baseDef;
  return {
    ...baseDef,
    id: 'small-county-test',
    // Nobody of the county's families is here to be sent money.
    ...(w1 === undefined
      ? {}
      : {
          w1: {
            ...w1,
            transfers: {
              ...w1.transfers,
              rules: w1.transfers.rules.filter((rule) => rule.kind !== 'remittance'),
            },
          },
        }),
    ...(cleanGen2 === undefined ? {} : { gen2: cleanGen2 }),
    founding: {
      ...baseDef.founding,
      population: { kind: 'explicit', residents: residents(count), households: [] },
    },
  };
}

export { createOpenSocietyManifest, createTownManifest } from './manifests';
