/**
 * W4 Wave 0 seam pins (RFC W4 §6 S18). Blocks Ⅰ–Ⅲ must not edit this file: every assertion here
 * holds before, during and after the three blocks, and only W4.F revisits it. W4.F published the
 * canonical `metro-town-2024-v4` (every block clause mounted, its digest pinned here); the skeleton
 * still founds with every W3/W4 key off and every key stays default-off in the registry.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  assertTownDefinition,
  townDefinitionDigest,
  W4_BANKING_EVENT_TYPES,
  W4_EVENT_TYPES,
  W4_METRO_EVENT_TYPES,
} from '@aivilization/world';
import { COUNTY_TOWN_2024_DEFINITION, TOWN_DEFINITION_V0 } from '@aivilization/content';
import { COUNTY_TOWN_2024_V2_DEFINITION } from '@aivilization/content/countyTown2024V2';
import { countyTownV2bDefinitionFor } from '@aivilization/content/countyTown2024V2b';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import {
  metroTownV4DefinitionFor,
  metroTownV4SkeletonFor,
} from '@aivilization/content/metro2024V4';
import {
  FEATURE_REGISTRY,
  W4_FEATURE_BLOCKS,
  W4_FEATURE_KEYS,
  W4_FEATURE_REGISTRY,
  assertFeatureRegistry,
  featureRegistration,
} from './featureRegistry';
import { enabledW4FeaturesOfDefinition } from './w4FeatureSelection';
import { W4_CADENCE_REGISTRY, advanceW4Cadences, dueW4Cadences } from './w4Cadences';
import {
  W4_BANKING_FEATURE_OPERATION_KEYS,
  W4_FEATURE_OPERATIONS,
  W4_METRO_FEATURE_OPERATION_KEYS,
  W4_OPERATION_NAMES,
} from './w4OperationCatalog';
import { isW4FeatureOperation, runW4FeatureOperation } from './w4FeatureOperations';
import { FEATURE_OPERATIONS, featureOperationNames } from './featureCommandTool';
import { OPEN_CAPABILITY_CATALOG_VERSION, OPEN_SOCIETY_TOOLS } from './catalog';
import { W4_CITY_VIEWS, w4CityViewsFor } from './w4CityViews';
import { isW4ObservedType, translateW4Fact } from './observation/facts/w4';
import { brainTierPolicyOf } from './brainTier/policy';
import { scaleEnginePolicyOf } from './scaleEngine/policy';
import { createTownManifest } from './runProfile';
import type { FeatureOperationContext } from './featureOperations';

const repo = (path: string): string =>
  fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

/** The canonical slice (N = 500, default seed) published at W4.F. */
const METRO_V4_CANONICAL_DIGEST =
  '821fb890216a1ebb9fce7e0571ffb4708b71876f257df3b143612dd43722a29b';

/** The metro definition with one W4 key's clause removed (the withdrawal drill). */
function withoutW4Key(
  definition: ReturnType<typeof metroTownV4DefinitionFor>,
  key: (typeof W4_FEATURE_KEYS)[number],
): ReturnType<typeof metroTownV4DefinitionFor> {
  const part: Record<(typeof W4_FEATURE_KEYS)[number], readonly [string, string]> = {
    'local-commercial-bank-v1': ['banking', 'bank'],
    'bank-liquidity-v1': ['banking', 'liquidity'],
    'deposit-insurance-v1': ['banking', 'depositInsurance'],
    'bank-resolution-v1': ['banking', 'bankResolution'],
    'tax-collection-v1': ['metro', 'tax'],
    'tiered-public-services-v1': ['metro', 'publicServices'],
    'multi-branch-enterprise-v1': ['metro', 'branches'],
    'district-administration-v1': ['metro', 'districtAdmin'],
    'heterogeneous-brain-v1': ['brain', 'brainTiers'],
    'scale-engine-v2': ['brain', 'scaleEngine'],
  };
  const [group, clause] = part[key];
  const w4 = definition.w4 as Record<string, Record<string, unknown>>;
  const { [clause]: _removed, ...rest } = w4[group]!;
  void _removed;
  return { ...definition, w4: { ...w4, [group]: rest } };
}

/** The 37 operation names frozen in Wave 0, block Ⅰ then block Ⅱ (RFC W4 §6). */
const FROZEN_OPERATIONS = [
  'bank.charter',
  'bank.account.open',
  'bank.deposit',
  'bank.withdraw',
  'bank.transfer',
  'bank.term.open',
  'bank.term.close',
  'bank.rates.post',
  'bank.loan.offer',
  'bank.loan.accept',
  'bank.loan.repay',
  'bank.loan.writeoff',
  'bank.dividend',
  'bank.statement',
  'bank.sheet',
  'bank.interbank.offer',
  'bank.interbank.accept',
  'bank.window.draw',
  'bank.window.repay',
  'bank.insurance.status',
  'bank.resolution.bid',
  'tax.statement',
  'tax.pay',
  'tax.ledger',
  'services.directory',
  'service.refer',
  'service.admit',
  'service.discharge',
  'school.enroll',
  'branch.open',
  'branch.close',
  'branch.manager',
  'branch.transfer',
  'branch.report',
  'district.budget',
  'district.act',
];

/** The 12 cadence ids, block Ⅰ then block Ⅱ (RFC W4 §6 节拍). */
const FROZEN_CADENCES = [
  'bank-interest-day-end',
  'term-deposit-maturity',
  'liquidity-window-maturity',
  'bank-sheet-month-end',
  'deposit-insurance-premium-month-end',
  'bank-capital-month-end',
  'tax-assessment-month-start',
  'tax-due-day-end',
  'fiscal-revenue-month-end',
  'district-budget-month-start',
  'school-term-boundary',
];

describe('W4 registry (S7, R5)', () => {
  test('the W4 rows, all off by default; the registry holds 80 keys', () => {
    expect(W4_FEATURE_REGISTRY).toHaveLength(10);
    expect(W4_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...W4_FEATURE_KEYS]);
    expect(W4_FEATURE_REGISTRY.every((row) => row.wave === 'w4')).toBe(true);
    expect(W4_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    expect(W4_FEATURE_REGISTRY.every((row) => row.manifestParameter.startsWith('w4.'))).toBe(true);
    // W5 appends its 7 rows (pinned in `w5Seams.test.ts`). Gen2 removed W1 secured credit and
    // standing orders, W2a guarantees and directives, the W2b adjudicator, W3 covenants and
    // mortgages, W4 pledge enforcement and the insolvency switch.
    expect(FEATURE_REGISTRY.filter((row) => row.wave !== 'g2')).toHaveLength(80);
    const perWave = (wave: string) => FEATURE_REGISTRY.filter((row) => row.wave === wave).length;
    expect(['w1', 'w2a', 'w2b', 'w3', 'w4', 'social-lab'].map((wave) => perWave(wave))).toEqual([
      8, 16, 18, 18, 10, 3,
    ]);
    expect(() => assertFeatureRegistry()).not.toThrow();
  });

  test('blocks own 4 / 4 / 2 keys and every dependency closure stays inside the registry', () => {
    const count = (block: string) =>
      W4_FEATURE_KEYS.filter((key) => W4_FEATURE_BLOCKS[key] === block).length;
    expect([count('banking'), count('metro'), count('brain')]).toEqual([4, 4, 2]);
    for (const key of W4_FEATURE_KEYS) {
      const closure = new Set<string>();
      const visit = (current: string) => {
        for (const dependency of featureRegistration(current).dependsOn)
          if (!closure.has(dependency)) {
            closure.add(dependency);
            visit(dependency);
          }
      };
      visit(key);
      expect(closure.has(key), key).toBe(false);
      // A W4 key never depends on a W4 key of another block (pluggable per block).
      for (const dependency of closure)
        if ((W4_FEATURE_KEYS as readonly string[]).includes(dependency))
          expect(W4_FEATURE_BLOCKS[dependency as (typeof W4_FEATURE_KEYS)[number]], key).toBe(
            W4_FEATURE_BLOCKS[key],
          );
    }
  });

  test('a definition without w4 selects nothing; the metro skeleton founds with every W3/W4 key off', () => {
    expect(enabledW4FeaturesOfDefinition(undefined)).toEqual([]);
    expect(enabledW4FeaturesOfDefinition({})).toEqual([]);
    expect(enabledW4FeaturesOfDefinition({ w4: { banking: {}, metro: {}, brain: {} } })).toEqual(
      [],
    );
    for (const definition of [TOWN_DEFINITION_V0, COUNTY_TOWN_2024_V3_DEFINITION])
      expect(enabledW4FeaturesOfDefinition(definition)).toEqual([]);
    const skeleton = metroTownV4SkeletonFor(500);
    expect(() => assertTownDefinition(skeleton)).not.toThrow();
    expect(skeleton.w3).toBeUndefined();
    expect(skeleton.w4).toBeUndefined();
  });

  test('W4.F publishes metro-town-2024-v4: all 12 keys selected, digest pinned, registry still off', () => {
    const metro = metroTownV4DefinitionFor(500);
    expect(() => assertTownDefinition(metro)).not.toThrow();
    expect(metro.id).toBe('metro-town-2024-v4');
    expect(enabledW4FeaturesOfDefinition(metro)).toEqual([...W4_FEATURE_KEYS]);
    expect(metro.w4?.banking?.bank?.openingBanks?.map((bank) => bank.bankId)).toEqual([
      'mtv4-bank-a',
      'mtv4-bank-b',
    ]);
    expect(metro.w3?.districts?.districts.map((district) => district.function)).toEqual([
      'old-town-center',
      'central-business',
      'west-residential',
      'east-industrial-logistics',
      'south-science-education',
    ]);
    expect(townDefinitionDigest(metro)).toBe(METRO_V4_CANONICAL_DIGEST);
    // Withdrawal drill (R4/R5 spirit): the registry never turns a key on by itself.
    expect(W4_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    for (const key of W4_FEATURE_KEYS) {
      const derived = withoutW4Key(metro, key);
      expect(enabledW4FeaturesOfDefinition(derived), key).not.toContain(key);
      expect(() => assertTownDefinition(derived), key).not.toThrow();
    }
  });
});

describe('W4 vocabulary seen from the worker (Z1)', () => {
  test('42 world-event types in two disjoint families', () => {
    expect(W4_EVENT_TYPES).toHaveLength(42);
    const banking = new Set<string>(W4_BANKING_EVENT_TYPES);
    expect(W4_METRO_EVENT_TYPES.some((type) => banking.has(type))).toBe(false);
  });

  test('the v6 translator index never claims a type outside the W4 families', () => {
    const own = new Set<string>(W4_EVENT_TYPES);
    for (const type of ['TradeExecuted', 'CustodyOpened', 'LoanIssued', 'ResidentTimeSettled']) {
      expect(isW4ObservedType(type)).toBe(false);
      expect(translateW4Fact({ type, payload: {}, at: 0, eventIndex: 0 })).toBeUndefined();
    }
    for (const type of W4_EVENT_TYPES) if (isW4ObservedType(type)) expect(own.has(type)).toBe(true);
  });
});

describe('W4 operations (S10, R3)', () => {
  test('36 frozen names behind feature.invoke: unique, new and appended after every earlier row', () => {
    expect(W4_OPERATION_NAMES).toEqual(FROZEN_OPERATIONS);
    expect(Object.keys(W4_BANKING_FEATURE_OPERATION_KEYS)).toHaveLength(21);
    expect(Object.keys(W4_METRO_FEATURE_OPERATION_KEYS)).toHaveLength(15);
    expect(new Set(W4_OPERATION_NAMES).size).toBe(36);
    // W5 Wave 0 appends its 13 names after these (pinned in `w5Seams.test.ts`).
    const shared = FEATURE_OPERATIONS.map((entry) => entry.name).slice(0, -13);
    expect(new Set(shared).size).toBe(shared.length);
    expect(shared.slice(-36)).toEqual(FROZEN_OPERATIONS);
    const earlier = new Set(shared.slice(0, -36));
    expect(FROZEN_OPERATIONS.filter((name) => earlier.has(name))).toEqual([]);
    expect(W4_FEATURE_OPERATIONS.map((entry) => entry.name)).toEqual(FROZEN_OPERATIONS);
  });

  test('each operation is enabled by a W4 key of its own block, with help and a payload', () => {
    for (const [name, feature] of Object.entries(W4_BANKING_FEATURE_OPERATION_KEYS))
      expect(W4_FEATURE_BLOCKS[feature], name).toBe('banking');
    for (const [name, feature] of Object.entries(W4_METRO_FEATURE_OPERATION_KEYS))
      expect(W4_FEATURE_BLOCKS[feature], name).toBe('metro');
    for (const entry of W4_FEATURE_OPERATIONS) {
      expect(entry.description.length, entry.name).toBeGreaterThan(0);
      expect(entry.payload?.startsWith('{'), entry.name).toBe(true);
    }
    // Block Ⅲ has no operation; every bank.* operation names a commercial bank explicitly.
    for (const [name, help] of Object.entries(W4_FEATURE_OPERATIONS))
      if (help.name.startsWith('bank.') && help.name !== 'bank.charter')
        expect(help.payload, name).toContain('"bankId"');
  });

  test('zero new static tools; the tool table, catalog and prompt versions do not move', () => {
    expect(OPEN_SOCIETY_TOOLS.some((tool) => W4_OPERATION_NAMES.includes(tool.name))).toBe(false);
    expect(canonicalJsonDigest(OPEN_SOCIETY_TOOLS)).toBe(
      '3e5e4d0b290dad06aaff8f59f8dce9838af3d0a4160d7934357ca685cc80c116',
    );
    expect(OPEN_CAPABILITY_CATALOG_VERSION).toBe('open-capabilities-v101');
    expect(readFileSync(repo('apps/residents/src/residentAgentPrompt.ts'), 'utf8')).toContain(
      "RESIDENT_AGENT_PROMPT_VERSION = 'resident-agent-prompt-v21'",
    );
    // gen2: standing orders (a buy habit), pledges and loans (agreements) and the port entry
    // (the outside-market menu) are gone.
    expect(featureOperationNames([])).toEqual(['lease.sign', 'report.period', 'attributes.reveal']);
  });

  test('a town that did not enable a W4 key lists none and is refused by name, reading no state', () => {
    const manifest = { enabledW3Features: ['live-cadences-v1'] } as never;
    const context = (operation: string) =>
      ({
        state: undefined,
        manifest,
        definition: undefined,
        actorId: 'r-1',
        requestId: `req-${operation}`,
        payload: {},
      }) as unknown as FeatureOperationContext;
    for (const name of FROZEN_OPERATIONS) {
      expect(isW4FeatureOperation(name)).toBe(true);
      expect(runW4FeatureOperation(name, context(name))).toEqual({
        kind: 'refused',
        reason: 'feature-not-enabled',
      });
    }
    expect(isW4FeatureOperation('bank.borrow')).toBe(false);
    expect(runW4FeatureOperation('insolvency.file', context('insolvency.file'))).toBeUndefined();
  });
});

describe('W4 cadences, views and policy seams (S8, S9, S11, S13)', () => {
  test('eleven cadence ids, unique, block Ⅰ before block Ⅱ, each owned by its block’s key', () => {
    expect(W4_CADENCE_REGISTRY.map((entry) => entry.id)).toEqual(FROZEN_CADENCES);
    expect(W4_CADENCE_REGISTRY.map((entry) => entry.block)).toEqual([
      ...Array<string>(6).fill('banking'),
      ...Array<string>(5).fill('metro'),
    ]);
    for (const entry of W4_CADENCE_REGISTRY)
      expect(W4_FEATURE_BLOCKS[entry.feature]).toBe(entry.block);
  });

  test('nothing is due without live cadences and the entry’s own key', () => {
    const allKeys = { enabledW4Features: [...W4_FEATURE_KEYS] };
    expect(dueW4Cadences(allKeys as never)).toEqual([]);
    expect(dueW4Cadences({ enabledW3Features: ['live-cadences-v1'] } as never)).toEqual([]);
    const input = {
      state: undefined,
      manifest: { enabledW3Features: ['live-cadences-v1'] },
      requestId: 'r',
      from: 0,
      now: 86_400_000,
    };
    expect(advanceW4Cadences(input as never)).toBeUndefined();
  });

  test('views, brain tiers and the scale engine stay absent for a town without W4 keys', () => {
    for (const view of W4_CITY_VIEWS) expect(W4_FEATURE_BLOCKS[view.feature]).not.toBe('brain');
    expect(w4CityViewsFor({})).toEqual([]);
    expect(brainTierPolicyOf({})).toBeUndefined();
    expect(scaleEnginePolicyOf({})).toBeUndefined();
  });
});

describe('W4 zero drift (R2) and red lines', () => {
  test('old definitions keep their digests', () => {
    expect({
      v0: townDefinitionDigest(TOWN_DEFINITION_V0),
      v1: townDefinitionDigest(COUNTY_TOWN_2024_DEFINITION),
      v2: townDefinitionDigest(COUNTY_TOWN_2024_V2_DEFINITION),
      v2b: townDefinitionDigest(countyTownV2bDefinitionFor(150)),
      v3: townDefinitionDigest(COUNTY_TOWN_2024_V3_DEFINITION),
    }).toEqual({
      v0: 'f486561866694f9e8eb6f6f4408e4b306c8f63119f4a276ed437bf466ad883e8',
      v1: 'd9836b4a8054dea008920983bcb76c3daf155be1bfae1bc993098ceb39fceae4',
      v2: '8f3ce7957a3f5444c0bb79391ce0169c17eba3277e5c0ae6e56f1ef11c54a778',
      v2b: 'd78d08858222f9c9efdbb118cdb5e5003219088480a8445fc5d92bcbbe73d7e1',
      v3: '26018b9512b55ea2a95d91a81f9c1e1ec83b3ea1d7fbd96fc5da1fbae6add674',
    });
  });

  test('without w4 the manifest bytes carry no W4 field (v0, county-v3 and the metro skeleton)', () => {
    for (const manifest of [
      createTownManifest({ count: 3 }),
      createTownManifest({ profile: 'county-v3' }),
      createTownManifest({ definition: metroTownV4SkeletonFor(500) }),
    ]) {
      const bytes = JSON.stringify(manifest);
      for (const field of ['enabledW4Features', 'scaleEnginePolicy', 'brainTiers'])
        expect(bytes.includes(`"${field}"`), field).toBe(false);
    }
  }, 120_000);

  test('the root instructions stay at 17,593 bytes and projection.ts is untouched', () => {
    const bytes = ['AGENTS.md', 'CLAUDE.md'].map((file) => readFileSync(repo(file)).length);
    expect(bytes[0]! + bytes[1]!).toBe(17_593);
    expect(
      createHash('sha256')
        .update(readFileSync(repo('packages/world/src/projection.ts')))
        .digest('hex'),
    ).toBe('7d7511b27945e10ef0786ab0dc6924a0fb56545b02a687a03837aa8f69f1bd9b');
  });
});
