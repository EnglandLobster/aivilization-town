/**
 * W5 Wave 0 seam pins (RFC W5 §6 S18). Blocks Ⅰ–Ⅲ must not edit this file: every assertion here
 * holds before, during and after the three blocks, and only W5.F revisits it (a block that wires a
 * stand-in changes what its own test sees, never what is pinned here).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  canonicalJsonDigest,
  civEnvelopeFamily,
  civEnvelopeId,
  civWatermarkAdd,
  compareCivDelivery,
  CIV_ENVELOPE_KINDS,
  EMPTY_CIV_WATERMARK,
  type CivEnvelope,
} from '@aivilization/sim-core';
import {
  applyInterTownMigrationEvent,
  applyInterTownTradeEvent,
  assertTownDefinition,
  civilizationFoundingFailures,
  INTER_TOWN_EVENT_OWNERS,
  INTER_TOWN_EVENT_TYPES,
  INTER_TOWN_MIGRATION_EVENT_TYPES,
  INTER_TOWN_RECEIPT_EVENTS,
  INTER_TOWN_TRADE_EVENT_TYPES,
  isResidentPresent,
  passiveResidentIds,
  townDefinitionDigest,
  writeCivPresence,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { COUNTY_TOWN_2024_DEFINITION, TOWN_DEFINITION_V0 } from '@aivilization/content';
import { COUNTY_TOWN_2024_V2_DEFINITION } from '@aivilization/content/countyTown2024V2';
import { countyTownV2bDefinitionFor } from '@aivilization/content/countyTown2024V2b';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import { metroTownV4DefinitionFor } from '@aivilization/content/metro2024V4';
import {
  civilization2024V5Definition,
  civV5FederationTerms,
  type CivV5TownId,
} from '@aivilization/content/civilization2024V5';
import {
  FEATURE_REGISTRY,
  W5_FEATURE_BLOCKS,
  W5_FEATURE_KEYS,
  W5_FEATURE_REGISTRY,
  assertFeatureRegistry,
} from './featureRegistry';
import { enabledW5FeaturesOf } from './w5FeatureSelection';
import {
  INTER_TOWN_FEATURE_OPERATIONS,
  INTER_TOWN_OPERATION_NAMES,
  interTownOperationFeature,
} from './featureOperations/catalog';
import {
  FEATURE_OPERATION_REGISTRY,
  runRegisteredFeatureOperation,
} from './featureOperations/registry';
import { TRADE_ENVELOPE_HANDLER } from './trade/receive';
import { MIGRATION_ENVELOPE_HANDLER } from './migration/receive';
import { DOMAIN_CADENCE_REGISTRY, dueDomainCadences } from './cadences/registry';
import { FEATURE_OPERATIONS } from './featureCommandTool';
import { OPEN_CAPABILITY_CATALOG_VERSION, OPEN_SOCIETY_TOOLS } from './catalog';
import { receiveFederationEnvelope } from './federation/receive';
import { isInterTownObservedType } from './observation/facts/interTown';
import { interTownCityViewsFor } from './interTownCityViews';
import { createTownManifest } from './runProfile';
import { civFederationFixture } from './goldenTown/civFederationFixture';
import type { FeatureOperationContext } from './featureOperations';

const repo = (path: string): string =>
  fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const source = (path: string): string => readFileSync(repo(path), 'utf8');

/** The 13 operation names frozen in Wave 0, block Ⅰ then block Ⅱ (RFC W5 §6). */
const FROZEN_OPERATIONS = [
  'trade.routes',
  'trade.board',
  'trade.offer',
  'trade.withdraw',
  'trade.accept',
  'trade.ship',
  'trade.contracts',
  'civ.towns',
  'civ.gazette',
  'migrate.plan',
  'migrate.depart',
  'migrate.return',
  'migrate.status',
];

/** A v0-shaped member town of civ-v5 (real member definitions are block Ⅱ's). */
const member = (townId: CivV5TownId): TownDefinition => ({
  ...TOWN_DEFINITION_V0,
  id: `w5-seam-${townId}`,
  civ: {
    trade: { federation: civV5FederationTerms(townId), trade: { version: 'inter-town-trade-v1' } },
    migration: {
      migration: { version: 'inter-town-migration-v1' },
      gazette: { version: 'town-gazette-v1', publishMinute: 0 },
    },
  },
});

describe('W5 registry (S8, R5)', () => {
  test('7 W5 rows, all off by default, 3/2/2 by block; the registry holds 80 keys', () => {
    expect(W5_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...W5_FEATURE_KEYS]);
    expect(W5_FEATURE_REGISTRY.every((row) => row.wave === 'w5')).toBe(true);
    expect(W5_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    expect(W5_FEATURE_REGISTRY.every((row) => /^(civ|policy)\./.test(row.manifestParameter))).toBe(
      true,
    );
    expect(W5_FEATURE_REGISTRY.some((row) => row.catalogFragment !== undefined)).toBe(false);
    // Generation 1 ends here; generation-2 rows are pinned in `g2Seams.test.ts`.
    expect(FEATURE_REGISTRY.filter((row) => row.wave !== 'g2')).toHaveLength(80);
    const perBlock = (block: string) =>
      W5_FEATURE_KEYS.filter((key) => W5_FEATURE_BLOCKS[key] === block).length;
    expect([perBlock('trade'), perBlock('migration'), perBlock('engine')]).toEqual([3, 2, 2]);
    expect(() => assertFeatureRegistry()).not.toThrow();
  });

  test('a town selects a W5 key only from its civ clauses or an explicit founding policy', () => {
    for (const definition of [TOWN_DEFINITION_V0, COUNTY_TOWN_2024_V3_DEFINITION])
      expect(enabledW5FeaturesOf({ definition })).toEqual([]);
    expect(enabledW5FeaturesOf({ definition: member('dongdu') })).toEqual([
      'civilization-federation-v1',
      'inter-town-trade-v1',
      'inter-town-migration-v1',
      'town-gazette-v1',
    ]);
    const guarded = createTownManifest({ count: 3, bankDistributionGuard: true });
    expect(guarded.enabledW5Features).toEqual(['bank-capital-distribution-v1']);
    expect(guarded.policy.bankDistribution).toEqual({ version: 'bank-capital-distribution-v1' });
    expect(() => createTownManifest({ count: 3, bodyInputV2: true })).toThrow(
      'body-input-v2-requires-body',
    );
  });
});

describe('W5 vocabulary (S4, S6, Z1, Z2)', () => {
  test('16 types in two disjoint families, one owner each, and new to the repository', () => {
    expect([INTER_TOWN_TRADE_EVENT_TYPES.length, INTER_TOWN_MIGRATION_EVENT_TYPES.length]).toEqual([
      11, 5,
    ]);
    expect(new Set(INTER_TOWN_EVENT_TYPES).size).toBe(16);
    for (const type of INTER_TOWN_TRADE_EVENT_TYPES)
      expect(INTER_TOWN_EVENT_OWNERS[type]).toBe('interTownTradeApplier');
    for (const type of INTER_TOWN_MIGRATION_EVENT_TYPES)
      expect(INTER_TOWN_EVENT_OWNERS[type]).toBe('interTownMigrationApplier');
    // No earlier payload map or event constant names any of them.
    const earlier = [
      'packages/world/src/events.ts',
      'packages/world/src/w1Events.ts',
      'packages/world/src/w2aEvents.ts',
      'packages/world/src/w2bEvents.ts',
      'packages/world/src/w2bCommerceEvents.ts',
      'packages/world/src/w3Events.ts',
      'packages/world/src/w4BankingEvents.ts',
      'packages/world/src/w4MetroEvents.ts',
    ].map(source);
    for (const type of INTER_TOWN_EVENT_TYPES)
      for (const text of earlier) expect(new RegExp(`\\b${type}\\b`).test(text), type).toBe(false);
  });

  test('9 envelope kinds: 7 trade, 2 migration; each is received as an event of its own family', () => {
    expect(CIV_ENVELOPE_KINDS).toHaveLength(9);
    expect(CIV_ENVELOPE_KINDS.filter((kind) => civEnvelopeFamily(kind) === 'trade')).toHaveLength(
      7,
    );
    for (const kind of CIV_ENVELOPE_KINDS) {
      const owner = INTER_TOWN_EVENT_OWNERS[INTER_TOWN_RECEIPT_EVENTS[kind]];
      expect(owner, kind).toBe(
        civEnvelopeFamily(kind) === 'trade' ? 'interTownTradeApplier' : 'interTownMigrationApplier',
      );
    }
  });

  test('envelope ids, delivery order and the exactly-once watermark', () => {
    expect(civEnvelopeId('civ', 'beiling', 'dongdu', 3)).toBe('civ:beiling>dongdu:3');
    const at = (fromTown: string, channelSeq: number, deliverAt: number) =>
      ({ fromTown, toTown: 'qingshui', channelSeq, deliverAt }) as CivEnvelope;
    const sorted = [at('dongdu', 1, 9), at('beiling', 2, 5), at('beiling', 1, 5)].sort(
      compareCivDelivery,
    );
    expect(sorted.map((e) => `${e.fromTown}:${e.channelSeq}`)).toEqual([
      'beiling:1',
      'beiling:2',
      'dongdu:1',
    ]);
    const watermark = [2, 1, 4].reduce(civWatermarkAdd, EMPTY_CIV_WATERMARK);
    expect(watermark).toEqual({ low: 2, above: [4] });
    expect(() => civWatermarkAdd(watermark, 1)).toThrow('civ-envelope-duplicate:1');
  });

  test('Z2/Z3: each of the 16 types has exactly one applier case; other types pass through', () => {
    for (const type of ['TradeExecuted', 'AgentLocationChanged']) {
      const event = { type, payload: {} } as never;
      expect(applyInterTownTradeEvent({} as WorldProjection, event)).toBeUndefined();
      expect(applyInterTownMigrationEvent({} as WorldProjection, event)).toBeUndefined();
    }
    for (const type of INTER_TOWN_MIGRATION_EVENT_TYPES)
      expect(applyInterTownTradeEvent({} as WorldProjection, { type, payload: {} } as never)).toBe(
        undefined,
      );
    for (const type of INTER_TOWN_TRADE_EVENT_TYPES)
      expect(
        applyInterTownMigrationEvent({} as WorldProjection, { type, payload: {} } as never),
      ).toBeUndefined();
    // Z3: scan every non-test module of the world package for `case '<Type>':` labels.
    const worldSrc = repo('packages/world/src');
    const modules = readdirSync(worldSrc, { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
    );
    const owners = new Map<string, string[]>();
    for (const file of modules) {
      const text = readFileSync(`${worldSrc}/${file}`, 'utf8');
      for (const type of INTER_TOWN_EVENT_TYPES)
        if (text.includes(`case '${type}':`)) owners.set(type, [...(owners.get(type) ?? []), file]);
    }
    for (const type of INTER_TOWN_EVENT_TYPES)
      expect(owners.get(type), type).toEqual([`${INTER_TOWN_EVENT_OWNERS[type]}.ts`]);
    expect(source('packages/world/src/projection.ts')).not.toMatch(
      /InterTown|TownGazette|FromTown/,
    );
    for (const type of INTER_TOWN_EVENT_TYPES) expect(isInterTownObservedType(type)).toBe(true);
    expect(isInterTownObservedType('TradeExecuted')).toBe(false);
  });
});

describe('W5 operations, cadences and the receive seam (S9–S11, R3)', () => {
  test('13 frozen names behind feature.invoke: unique, new, appended last, keyed by their block', () => {
    expect(INTER_TOWN_OPERATION_NAMES).toEqual(FROZEN_OPERATIONS);
    const shared = FEATURE_OPERATIONS.map((entry) => entry.name);
    expect(new Set(shared).size).toBe(shared.length);
    expect(shared.slice(-13)).toEqual(FROZEN_OPERATIONS);
    expect(INTER_TOWN_FEATURE_OPERATIONS.every((entry) => entry.payload?.startsWith('{'))).toBe(
      true,
    );
    for (const name of FROZEN_OPERATIONS)
      expect(W5_FEATURE_BLOCKS[interTownOperationFeature(name)!], name).toBe(
        name.startsWith('trade.') ? 'trade' : 'migration',
      );
  });

  test('a key the town did not enable is refused by name; every enabled name is wired', () => {
    const context = (enabledW5Features: readonly string[]) =>
      ({
        state: undefined,
        manifest: { enabledW5Features },
        definition: undefined,
        actorId: 'r-1',
        requestId: 'req',
        payload: {},
      }) as unknown as FeatureOperationContext;
    for (const name of FROZEN_OPERATIONS) {
      expect(runRegisteredFeatureOperation(name, context([]))).toEqual({
        kind: 'refused',
        reason: 'feature-not-enabled',
      });
      expect(FEATURE_OPERATION_REGISTRY[name]?.key, name).toBe(interTownOperationFeature(name));
    }
    expect(Object.keys(FEATURE_OPERATION_REGISTRY)).toEqual(FROZEN_OPERATIONS);
    for (const domain of ['trade', 'migration'])
      expect(source(`apps/worker/src/openSociety/${domain}/operations.ts`)).not.toContain(
        'notWiredOperation',
      );
    expect(runRegisteredFeatureOperation('bank.dividend', context([]))).toBeUndefined();
  });

  test('two cadence slots, unique, run after W3 and W4, due only with their keys on', () => {
    expect(DOMAIN_CADENCE_REGISTRY.map((entry) => [entry.id, entry.domain])).toEqual([
      ['inter-town-ship-deadline', 'trade'],
      ['town-gazette-publish', 'migration'],
    ]);
    const manifest = {
      enabledW3Features: ['live-cadences-v1'],
      enabledW5Features: [...W5_FEATURE_KEYS],
    } as never;
    expect(dueDomainCadences(manifest).map((entry) => entry.id)).toEqual([
      'inter-town-ship-deadline',
      'town-gazette-publish',
    ]);
    expect(
      dueDomainCadences({
        enabledW3Features: ['live-cadences-v1'],
        enabledW5Features: [],
      } as never),
    ).toEqual([]);
    expect(dueDomainCadences({ enabledW5Features: [...W5_FEATURE_KEYS] } as never)).toEqual([]);
    const runtime = source('apps/worker/src/openSociety/runtime.ts');
    const w3 = runtime.indexOf('advanceW3Cadences({');
    const w4 = runtime.indexOf('advanceW4Cadences({');
    const domain = runtime.indexOf('advanceDomainCadences({');
    expect(w3).toBeGreaterThan(0);
    expect([w3 < w4, w4 < domain]).toEqual([true, true]);
  });

  test('an envelope reaches no town that did not join a federation; 9 kinds, one handler each', () => {
    const envelope: CivEnvelope = {
      version: 'civ-envelope-v1',
      envelopeId: civEnvelopeId('civilization-2024-v5', 'beiling', 'dongdu', 1),
      civilizationId: 'civilization-2024-v5',
      kind: 'trade.offer',
      fromTown: 'beiling',
      toTown: 'dongdu',
      channelSeq: 1,
      sentAt: 0,
      deliverAt: 3_600_000,
      payload: {},
    };
    const receive = (enabledW5Features: readonly string[], value: CivEnvelope) =>
      receiveFederationEnvelope({
        state: undefined as never,
        manifest: { enabledW5Features } as never,
        definition: member('dongdu'),
        envelope: value,
      });
    expect(receive([], envelope)).toEqual({ kind: 'refused', reason: 'feature-not-enabled' });
    const federated = ['civilization-federation-v1'];
    expect(receive(federated, { ...envelope, deliverAt: 0 })).toEqual({
      kind: 'refused',
      reason: 'invalid-civ-envelope:deliver-at',
    });
    const handled = [...TRADE_ENVELOPE_HANDLER.kinds, ...MIGRATION_ENVELOPE_HANDLER.kinds];
    expect([...handled].sort()).toEqual([...CIV_ENVELOPE_KINDS].sort());
    for (const kind of TRADE_ENVELOPE_HANDLER.kinds) expect(civEnvelopeFamily(kind)).toBe('trade');
    for (const kind of MIGRATION_ENVELOPE_HANDLER.kinds)
      expect(civEnvelopeFamily(kind)).toBe('migration');
  });
});

describe('W5 civilization, presence and the golden federation (S1, S3, S5, S15, S16)', () => {
  test('civ-v5 over three federated towns passes CF1–CF6; a two-hour epoch fails CF1', () => {
    const members = {
      qingshui: member('qingshui'),
      dongdu: member('dongdu'),
      beiling: member('beiling'),
    };
    for (const town of Object.values(members))
      expect(() => assertTownDefinition(town)).not.toThrow();
    const civ = civilization2024V5Definition(members);
    expect(civilizationFoundingFailures(civ, Object.values(members))).toEqual([]);
    const slow = civilizationFoundingFailures(
      { ...civ, epochMs: 7_200_000 },
      Object.values(members),
    );
    expect(slow).toContain('CF1:qingshui-dongdu:journey');
    expect(slow).toContain('CF1:qingshui-dongdu:message');
    const { civ: _civ, ...unfederated } = members.beiling;
    void _civ;
    expect(
      civilizationFoundingFailures(civ, [members.qingshui, members.dongdu, unfederated]),
    ).toContain('shape:missing-town:beiling');
  });

  test('presence: no slice means everyone is here; away or departed leaves the four entries', () => {
    const projection = {
      agents: { 'qs:r-a': {}, 'qs:r-b': {} },
    } as unknown as WorldProjection;
    expect(isResidentPresent(projection, 'qs:r-a')).toBe(true);
    expect([...passiveResidentIds(projection)]).toEqual(['qs:r-a', 'qs:r-b']);
    const away = writeCivPresence(projection, {
      residents: { 'qs:r-b': { status: 'away', townId: 'dongdu', since: 0 } },
    });
    expect(isResidentPresent(away, 'qs:r-b')).toBe(false);
    expect([...passiveResidentIds(away)]).toEqual(['qs:r-a']);
    // S5: the four call sites are written once in Wave 0 and blocks never move them.
    for (const [file, call] of [
      ['packages/world/src/handlers/timeAdvance.ts', 'passiveResidentIds(input.projection)'],
      [
        'apps/worker/src/openSociety/roundSchedule.ts',
        'isResidentPresent(state.world, resident.actorId)',
      ],
      [
        'apps/worker/src/openSociety/interrupts/interruptDelivery.ts',
        'isResidentPresent(state.world, hit.residentId)',
      ],
      [
        'apps/worker/src/openSociety/nearby/nearbyIndex.ts',
        'isResidentPresent(state.world, residentId)',
      ],
    ] as const)
      expect(source(file), file).toContain(call);
  });

  test('the golden federation snapshot equals its generator: 3 towns × 8, disjoint ids', () => {
    const snapshot = JSON.parse(source('specs/data/w5-civ/w5-civ-fixture-v1.json')) as unknown;
    const fixture = civFederationFixture();
    expect(snapshot).toEqual(fixture);
    expect(fixture.towns.map((town) => town.people.length)).toEqual([8, 8, 8]);
    const ids = fixture.towns.flatMap((town) =>
      town.people.map((person) => {
        expect(person.id.startsWith(town.namespacePrefix)).toBe(true);
        return person.id;
      }),
    );
    expect(new Set(ids).size).toBe(24);
    expect(fixture.genesisLedger.records).toEqual([]);
  });
});

describe('W5 zero drift (R2) and red lines', () => {
  test('old definitions keep their digests and select no W5 key', () => {
    expect({
      v0: townDefinitionDigest(TOWN_DEFINITION_V0),
      v1: townDefinitionDigest(COUNTY_TOWN_2024_DEFINITION),
      v2: townDefinitionDigest(COUNTY_TOWN_2024_V2_DEFINITION),
      v2b: townDefinitionDigest(countyTownV2bDefinitionFor(150)),
      v3: townDefinitionDigest(COUNTY_TOWN_2024_V3_DEFINITION),
      metroV4: townDefinitionDigest(metroTownV4DefinitionFor(500)),
    }).toEqual({
      v0: 'f486561866694f9e8eb6f6f4408e4b306c8f63119f4a276ed437bf466ad883e8',
      v1: 'd9836b4a8054dea008920983bcb76c3daf155be1bfae1bc993098ceb39fceae4',
      v2: '8f3ce7957a3f5444c0bb79391ce0169c17eba3277e5c0ae6e56f1ef11c54a778',
      v2b: 'd78d08858222f9c9efdbb118cdb5e5003219088480a8445fc5d92bcbbe73d7e1',
      v3: '26018b9512b55ea2a95d91a81f9c1e1ec83b3ea1d7fbd96fc5da1fbae6add674',
      metroV4: '821fb890216a1ebb9fce7e0571ffb4708b71876f257df3b143612dd43722a29b',
    });
  });

  test('without a W5 key the manifest bytes carry no W5 field and no view is listed', () => {
    for (const manifest of [
      createTownManifest({ count: 3 }),
      createTownManifest({ profile: 'county-v3' }),
    ]) {
      const bytes = JSON.stringify(manifest);
      for (const field of [
        'enabledW5Features',
        'bankDistribution',
        'inputTolerance',
        'civPresence',
      ])
        expect(bytes.includes(`"${field}"`), field).toBe(false);
      expect(bytes.includes('"scaleEngine"'), 'scaleEngine').toBe(false);
      expect(interTownCityViewsFor(manifest)).toEqual([]);
    }
  }, 120_000);

  test('zero new static tools; the tool table, catalog and prompt versions do not move', () => {
    expect(OPEN_SOCIETY_TOOLS.some((tool) => FROZEN_OPERATIONS.includes(tool.name))).toBe(false);
    expect(canonicalJsonDigest(OPEN_SOCIETY_TOOLS)).toBe(
      '770a7e2696417bd2f7f15ba7f5accaf34745adccb668d896bcd97857194a35ac',
    );
    expect(OPEN_CAPABILITY_CATALOG_VERSION).toBe('open-capabilities-v103');
    expect(source('apps/residents/src/residentAgentPrompt.ts')).toContain(
      "RESIDENT_AGENT_PROMPT_VERSION = 'resident-agent-prompt-v21'",
    );
  });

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
