import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import { createPremisesPolicy } from '@aivilization/premises';
import { describe, expect, test } from 'vitest';
import { FIXTURE_PREMISES_POLICY } from './testFixtures/premisesPolicy';
import {
  assertTownDefinition,
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from './index';

const copy = () => structuredClone(COUNTY_TOWN_2024_G2_DEFINITION);

describe('assertTownDefinition', () => {
  test('accepts county-g2 and a copy with other values', () => {
    expect(() => assertTownDefinition(COUNTY_TOWN_2024_G2_DEFINITION)).not.toThrow();
    const village = copy();
    expect(() =>
      assertTownDefinition({
        ...village,
        id: 'village',
        credit: { bank: { ...village.credit.bank, loanDailyInterestRate: 0.0001 } },
      }),
    ).not.toThrow();
  });

  test('checks what crosses parts: goods and occupations named outside their own part', () => {
    const v0 = copy();
    const { society } = v0;
    const withSociety = (part: Partial<TownDefinition['society']>): TownDefinition => ({
      ...v0,
      society: { ...society, ...part },
    });
    expect(() =>
      assertTownDefinition(
        withSociety({
          occupations: {
            ...society.occupations,
            jobLadder: society.occupations.jobLadder!.map((rung) =>
              rung.tier === 2 ? { ...rung, prerequisiteCommodity: 'Truffle' } : rung,
            ),
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-good:job-ladder-prerequisite:Truffle');
    expect(() =>
      assertTownDefinition(
        withSociety({
          education: {
            ...society.education,
            investment: { ...society.education.investment, inventoryCostsPerHour: { Slate: 1 } },
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-good:education-investment-inventory:Slate');
    expect(() =>
      assertTownDefinition(
        withSociety({
          jobApplication: {
            ...society.jobApplication,
            recruitmentCycle: {
              ...society.jobApplication.recruitmentCycle,
              occupationCapacityOverrides: { Astronaut: 2 },
            },
          },
        }),
      ),
    ).toThrow('invalid-town-definition:unknown-occupation:recruitment-capacity:Astronaut');
  });

  test('names the part whose own validator refused it', () => {
    const v0 = copy();
    expect(() =>
      assertTownDefinition({
        ...v0,
        economy: { ...v0.economy, goods: { ...v0.economy.goods, rewardGood: 'Mooncake' } },
      }),
    ).toThrow('invalid-town-definition:economy:invalid-goods-catalog:reward-good-unknown:Mooncake');
    expect(() =>
      assertTownDefinition({
        ...v0,
        society: { ...v0.society, wage: { ...v0.society.wage, maxShortTermAdjustment: -1 } },
      }),
    ).toThrow(
      'invalid-town-definition:society:invalid-society-terms:wage-max-short-term-adjustment',
    );
    expect(() =>
      assertTownDefinition({ ...v0, credit: { bank: { ...v0.credit.bank, policyVersion: ' ' } } }),
    ).toThrow(/^invalid-town-definition:credit:/);
    expect(() => assertTownDefinition({ ...v0, id: '' })).toThrow('invalid-town-definition:id');
    expect(() =>
      assertTownDefinition({ ...v0, version: 'town-definition-v0' } as unknown as TownDefinition),
    ).toThrow('invalid-town-definition:version:town-definition-v0');
  });
});

describe('townDefinitionDigest', () => {
  test('covers every part and ignores key order', () => {
    const v0 = copy();
    const reordered = Object.fromEntries(Object.entries(v0).reverse()) as TownDefinition;
    expect(townDefinitionDigest(reordered)).toBe(townDefinitionDigest(COUNTY_TOWN_2024_G2_DEFINITION));
    const varied = {
      ...v0,
      society: {
        ...v0.society,
        occupations: {
          ...v0.society.occupations,
          occupations: v0.society.occupations.occupations.map((o, i) =>
            i === 0 ? { ...o, baseWage: o.baseWage + 1 } : o,
          ),
        },
      },
    };
    expect(townDefinitionDigest(varied)).not.toBe(townDefinitionDigest(COUNTY_TOWN_2024_G2_DEFINITION));
    expect(townDefinitionReference(COUNTY_TOWN_2024_G2_DEFINITION)).toBe(
      `county-town-2024-g2@${townDefinitionDigest(COUNTY_TOWN_2024_G2_DEFINITION)}`,
    );
  });
});

test('the founding parts are checked against the goods, occupations and places they name', () => {
  const v0 = copy();
  const premises = { ...v0.premises.policy, baseMaterialsPerArea: { Mooncake: 1 } };
  expect(() =>
    assertTownDefinition({ ...v0, premises: { ...v0.premises, policy: premises } }),
  ).toThrow('invalid-town-definition:unknown-good:premises-materials:Mooncake');
  const population = v0.founding.population;
  if (population.kind !== 'generated') throw Error('v0 generates its population');
  const jobs = [{ minimumEducation: 0, options: [{ occupation: 'Astronaut', share: 1 }] }];
  expect(() =>
    assertTownDefinition({
      ...v0,
      founding: {
        ...v0.founding,
        population: {
          ...population,
          settled: { ...population.settled, jobsByMinimumEducation: jobs },
        },
      },
    }),
  ).toThrow('invalid-town-definition:unknown-occupation:population:Astronaut');
  expect(() =>
    assertTownDefinition({
      ...v0,
      founding: { ...v0.founding, endowmentByArea: { harbour: v0.founding.endowment } },
    }),
  ).toThrow('invalid-town-definition:unknown-settlement-area:endowment:harbour');
  expect(() =>
    assertTownDefinition({ ...v0, materials: { ...v0.materials, goodIds: { Wood: '木' } } }),
  ).toThrow('invalid-town-definition:materials:invalid-materials-terms:good-id:木');
});

test('institutions and features: optional entries, each by its owner, nothing else', () => {
  const v0 = copy();
  // A town may have none of them.
  expect(() => assertTownDefinition({ ...v0, institutions: {}, features: {} })).not.toThrow();
  const institutions = (part: Record<string, unknown>) =>
    assertTownDefinition({
      ...v0,
      institutions: { ...v0.institutions, ...part },
    });
  expect(() => institutions({ transit: { ...v0.institutions.transit!, fare: 100_000 } })).toThrow(
    'invalid-town-definition:institutions:transit:',
  );
  expect(() => institutions({ courts: { ...v0.institutions.courts!, filingFee: -1 } })).toThrow(
    'invalid-town-definition:institutions:courts:court-terms-outside-bounds',
  );
  expect(() => institutions({ offices: [] })).toThrow(
    'invalid-town-definition:institutions:offices:invalid-public-offices',
  );
  expect(() => institutions({ publicEmployment: { recruitmentCapacity: 'per-street' } })).toThrow(
    'invalid-town-definition:institutions:publicEmployment:',
  );
  expect(() => institutions({ mint: {} })).toThrow(
    'invalid-town-definition:institutions:unknown:mint',
  );
  const features = (part: Record<string, unknown>) =>
    assertTownDefinition({
      ...v0,
      features: { ...v0.features, ...part },
    });
  expect(() => features({ weather: v0.features.townWeather })).toThrow(
    'invalid-town-definition:features:unknown:weather',
  );
  expect(() =>
    features({ townConflict: { ...v0.features.townConflict!, minDamage: 50, maxDamage: 40 } }),
  ).toThrow('invalid-town-definition:features:townConflict:');
  expect(() =>
    features({ townBulletin: { ...v0.features.townBulletin!, source: undefined } }),
  ).toThrow('invalid-town-definition:features:townBulletin:source');
  // Goods a feature names are the town's goods.
  expect(() =>
    features({
      townConstruction: { ...v0.features.townConstruction!, inventoryCosts: { Mooncake: 2 } },
    }),
  ).toThrow('invalid-town-definition:unknown-good:construction-materials:Mooncake');
});

test('the world test fixtures restate the v0 premises calibration exactly', () => {
  expect(FIXTURE_PREMISES_POLICY).toEqual(createPremisesPolicy(COUNTY_TOWN_2024_G2_DEFINITION.premises.policy));
});
