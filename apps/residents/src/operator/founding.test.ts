import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTownManifest, TOWN_DEFINITION_V0, TOWN_INFRASTRUCTURE } from '@aivilization/worker';
import { describe, expect, test } from 'vitest';
import { foundingManifest, immigrationOption, PHASE_B_FLAGS, SAFEGUARD_FLAGS } from './founding';
import type { OperatorValues } from './options';
import { failingDefinition, gatedDefinition } from '../testFixtures/w1GatedDefinition';

type TownInput = Parameters<typeof createTownManifest>[0];
const values = (overrides: Record<string, unknown> = {}): OperatorValues =>
  ({ root: ['.'], ...overrides }) as OperatorValues;
const BASE: TownInput = { count: 3, initialization: 'settled' };

/** The flags found the same town as the founding input they name, or fail the same way. */
function expectFounds(flags: Record<string, unknown>, input: TownInput): void {
  const outcome = (found: () => unknown) => {
    try {
      return { manifest: found() };
    } catch (error) {
      return { error: (error as Error).message };
    }
  };
  expect(
    outcome(() => foundingManifest(values(flags))),
    JSON.stringify(flags),
  ).toEqual(outcome(() => createTownManifest(input)));
}

describe('the operator flags found the town they name', () => {
  test('no flags found the default settled town of three', () => {
    expectFounds({}, BASE);
    expectFounds(
      { count: '5', initialization: 'newcomers', seed: 'chosen' },
      {
        count: 5,
        initialization: 'newcomers',
        seed: 'chosen',
      },
    );
    expectFounds({ profile: 'town-v1' }, { ...BASE, profile: 'town-v1' });
    expectFounds({ profile: 'not-a-profile' }, BASE);
  });

  test('each feature flag sets exactly its founding inputs, with the flags it implies', () => {
    const implied: [string, Partial<TownInput>][] = [
      ['open-residence', { openResidence: true }],
      ['resident-memory', { residentMemory: true }],
      ['addressed-wake', { addressedWake: true }],
      ['resident-products', { residentProducts: true }],
      ['vitality', { vitality: true }],
      ['town-facilities', { townFacilities: true }],
      ['public-payments', { publicPayments: true }],
      ['public-offices', { publicPayments: true, publicOffices: true }],
      ['open-labor', { openLabor: true }],
      ['outside-trader', { outsideTrader: true }],
      ['public-registries', { publicRegistries: true }],
      ['skilled-work', { skilledWork: true }],
      ['market-street', { publicRegistries: true, marketStreet: true }],
      ['resident-provision', { residentProvision: true }],
      ['resident-spending', { residentSpending: true }],
      ['transit', { transit: true }],
      ['public-services', { publicServices: true }],
      ['logistics', { logistics: true }],
      ['courts', { publicPayments: true, publicOffices: true, courts: true }],
      ['town-archive', { publicRegistries: true, townArchive: true }],
      ['balance-of-payments', { balanceOfPayments: true }],
      ['infrastructure', TOWN_INFRASTRUCTURE],
      ...SAFEGUARD_FLAGS.filter(([flag]) => !flag.endsWith('-checks')).map(
        ([flag, key]): [string, Partial<TownInput>] => [flag, { [key]: true }],
      ),
      ...PHASE_B_FLAGS.map(([flag, key]): [string, Partial<TownInput>] => [flag, { [key]: true }]),
    ];
    for (const [flag, input] of implied) expectFounds({ [flag]: true }, { ...BASE, ...input });
    expectFounds(
      { 'office-checks': true },
      { ...BASE, officeChecks: true, publicPayments: true, publicOffices: true },
    );
    expectFounds(
      { 'court-checks': true },
      { ...BASE, courtChecks: true, publicPayments: true, publicOffices: true, courts: true },
    );
  });

  test('districts, residence capacity and immigration caps are bounded integers', () => {
    expectFounds(
      { districts: '2', 'residence-capacity': '12' },
      {
        ...BASE,
        districts: 2,
        residenceCapacity: 12,
      },
    );
    expect(() => foundingManifest(values({ districts: '0' }))).toThrow();
    expect(() => foundingManifest(values({ count: 'many' }))).toThrow();
    expect(immigrationOption(values())).toEqual({});
    expect(
      immigrationOption(
        values({ 'immigration-max-per-day': '2', 'immigration-max-population': '40' }),
      ),
    ).toEqual({ immigration: { maxArrivalsPerInterval: 2, maxPopulation: 40 } });
    for (const half of [{ 'immigration-max-per-day': '2' }, { 'immigration-max-population': '40' }])
      expect(() => immigrationOption(values(half))).toThrow(
        'immigration-requires-max-per-day-and-max-population',
      );
  });

  test('a definition that declares the audit gate must pass it before founding', () => {
    const root = mkdtempSync(join(tmpdir(), 'founding-gate-'));
    try {
      const pass = join(root, 'pass.json');
      writeFileSync(pass, JSON.stringify(gatedDefinition()));
      expect(() => foundingManifest(values({ definition: pass }))).not.toThrow();

      const fail = join(root, 'fail.json');
      writeFileSync(fail, JSON.stringify(failingDefinition()));
      expect(() => foundingManifest(values({ definition: fail }))).toThrow(
        /definition-audit-gate-failed/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('with a definition file, count and initialization default to what it says', () => {
    const root = mkdtempSync(join(tmpdir(), 'founding-'));
    try {
      const file = join(root, 'town.json');
      writeFileSync(file, JSON.stringify(TOWN_DEFINITION_V0));
      const fromFile = foundingManifest(values({ definition: file }));
      expect(fromFile.residents.length).toBeGreaterThan(0);
      const chosen = foundingManifest(
        values({ definition: file, count: '2', initialization: 'newcomers' }),
      );
      expect(chosen.residents).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('life-default profiles (W3 soak P2-1)', () => {
  test('county-v3 and metro-v4 found with --life --vitality; other profiles keep their defaults', () => {
    const sizes: Record<string, string> = {
      'county-v3': '150',
      'metro-v4': '500',
      'county-v2b': '150',
    };
    for (const profile of ['county-v3', 'metro-v4']) {
      const count = sizes[profile];
      const plain = foundingManifest(values({ profile, count }));
      expect(plain).toEqual(
        foundingManifest(values({ profile, count, life: true, vitality: true })),
      );
      // Nearby sight and face-to-face speech are on (the soak's 54 `nearby-not-enabled`).
      expect(plain.policy.nearby, profile).toBeDefined();
      expect(plain.policy.interrupts, profile).toBeDefined();
      expect(plain.initialWorld.residentVitality, profile).toBeDefined();
      // social-lab-v1: typed appointments and company as a body state, founding-time only.
      expect(plain.policy.appointments?.version, profile).toBe('appointments-v1');
      expect(plain.policy.socialNeed?.version, profile).toBe('social-need-v1');
    }
    // The metro's brain tiers ride on the interrupt hook the life layer brings.
    expect(
      foundingManifest(values({ profile: 'metro-v4', count: '500' })).policy.brainTiers,
    ).toBeDefined();
    const county = foundingManifest(values({ profile: 'county-v2b', count: '150' }));
    expect(county.policy.nearby).toBeUndefined();
    expect(county.policy.appointments).toBeUndefined();
    expect(county.policy.socialNeed).toBeUndefined();
    expectFounds({ profile: 'town-v1' }, { ...BASE, profile: 'town-v1' });
  }, 120_000);
});
