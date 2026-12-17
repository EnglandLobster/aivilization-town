/**
 * Wiring audit P2-6 and P1-11, and the private-message reach (live runs 5–6): what a generation-2
 * resident wakes with by default. A county-g2 town founds with resident-memory-v2 and runs with
 * resident-memory-v2 unless the run says `off`; an older g2 town keeps memory-continuity-v1;
 * following and appointments are off by ROI; the dossier says who can be messaged and whom one met
 * lately.
 */
import { expect, test } from 'vitest';
import { createTownManifest } from '@aivilization/worker';
import { civMemberManifest } from './civilization/civInit';
import { foundingManifest } from './operator/founding';
import type { OperatorValues } from './operator/options';
import { withTownMemoryDefault, type ResidentDriverConfig } from './residentDriver';
import { renderDossier } from './brainInput/dossier';

const values = (overrides: Record<string, unknown> = {}): OperatorValues =>
  ({ root: ['.'], ...overrides }) as OperatorValues;

test('a county-g2 town founds with notebook memory, without appointments or following', () => {
  const manifest = foundingManifest(values({ profile: 'county-g2', count: '40' }));
  expect(manifest.policy.memory).toBeDefined();
  expect(manifest.policy.appointments).toBeUndefined();
  expect(manifest.policy.follow).toBeUndefined();
  const config = { kind: 'agent', model: 'm' } as unknown as Extract<
    ResidentDriverConfig,
    { kind: 'agent' }
  >;
  expect(withTownMemoryDefault(config, manifest, {}).memory).toBe('resident-memory-v2');
  expect(
    withTownMemoryDefault(config, manifest, { AIVILIZATION_RESIDENT_MEMORY: 'off' }).memory,
  ).toBeUndefined();
  // An older g2 town without the resident-memory-v2 switch keeps the old memory default.
  expect(withTownMemoryDefault(config, { enabledG2Features: ['agreements-v1'] }, {}).memory).toBe(
    'memory-continuity-v1',
  );
  // A first-generation town keeps the run setting as given.
  expect(withTownMemoryDefault(config, {}, {}).memory).toBeUndefined();
});

test('the wake step guardrail defaults to 40 and can be recorded at founding', () => {
  const found = foundingManifest(values({ profile: 'county-g2', count: '40' }));
  expect(found.policy.maxCallsPerTurn).toBe(40);
  const custom = foundingManifest(values({ profile: 'county-g2', count: '40', 'wake-steps': '7' }));
  expect(custom.policy.maxCallsPerTurn).toBe(7);
  expect(() =>
    foundingManifest(values({ profile: 'county-g2', count: '40', 'wake-steps': '0' })),
  ).toThrow(/integer/u);
});

test('civilization-2024-g2-v2 members carry the county-g2 town-office bundle; the original preset stays as it was', () => {
  const definition = createTownManifest({ profile: 'county-g2', count: 150 }).townDefinition;
  expect(definition).toBeDefined();
  const v2 = civMemberManifest('civilization-2024-g2-v2', 'lingkou', definition!, {
    root: ['.'],
    seed: 's1',
  } as OperatorValues);
  expect(v2.provenance.publicOffices).toBeDefined();
  expect(v2.provenance.publicPayments).toBeDefined();
  expect(v2.provenance.publicGovernance).toBeDefined();
  expect(v2.provenance.credit).toBeDefined();
  expect(v2.provenance.residentSpending).toBeDefined();
  expect(v2.provenance.officeNotice).toBeDefined();
  expect(v2.provenance.residentProvision).toBeDefined();
  expect(v2.initialWorld.publicGovernance?.authority.offices?.offices.map((o) => o.id)).toEqual([
    'mayor',
    'judge',
  ]);
  expect(v2.initialWorld.publicBank).toBeDefined();
  expect(v2.initialWorld.publicRelief).toBeDefined();
  expect(v2.initialWorld.governance?.publicBudget?.allocations).toEqual([]);

  const old = civMemberManifest('civilization-2024-g2', 'lingkou', definition!, {
    root: ['.'],
    seed: 's1',
  } as OperatorValues);
  expect(old.initialWorld.publicGovernance?.authority.offices).toBeUndefined();
  expect(old.provenance.publicOffices).toBeUndefined();

  const x10 = civMemberManifest('civilization-2024-g2-x10', 'shiqiao', definition!, {
    root: ['.'],
    seed: 's1',
  } as OperatorValues);
  expect(x10.provenance.publicOffices).toBeDefined();
  expect(x10.provenance.credit).toBeDefined();
  expect(
    x10.initialWorld.publicGovernance?.authority.offices?.offices.map((office) => office.id),
  ).toEqual(['mayor', 'judge']);
});

test('the dossier says who can be messaged and whom one met lately', () => {
  const context = {
    toolSet: 'gen2',
    identity: { id: 'r1', displayName: '李四' },
    simulationTime: 0,
    clock: { now: 'Day 1 · 09:00', nowMs: 32_400_000, dayLengthMs: 86_400_000 },
    personCards: [
      { id: 'r2', name: '王二', why: ['unread-message'], facts: [], reach: 'message' },
      { id: 'r3', name: '张三', why: ['here'], facts: [], reach: 'in-person' },
    ],
    self: {
      encounterRecall: [
        {
          feature: 'encounter-recall-v1',
          values: {
            otherId: 'r9',
            metCount: 3,
            lastSeenAt: 30_600_000,
            lastPlaceId: 'county-market',
          },
        },
      ],
    },
  };
  const text = renderDossier(context, 2_000).text;
  expect(text).toContain('王二（r2，给你发了未读消息）：能私信');
  expect(text).toContain('张三（r3，此刻在你身边）：没有联系方式，私信发不到');
  expect(text).toMatch(/近来碰见过：r9 3 次，最近 Day 1 · 08:30 在 county-market/u);
});
