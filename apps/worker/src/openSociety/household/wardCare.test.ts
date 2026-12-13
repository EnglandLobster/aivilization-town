/**
 * A child in the town's care (no family left) with no food and no money is fed at the outside
 * market's price, the treasury paying exactly the shortfall: one `ward-care` settlement from the
 * treasury to the child, the child's own purchase, the child eating. Nobody's money appears from
 * nowhere.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { TOWN_PARTY, type WorldCommandPolicies } from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';
import { careForWard, wardsWithoutMind } from './wardCare';

test('the town feeds a child with no family and no money from the treasury', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ward-care-town-'));
  try {
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 150, ...townV2LifeFeatures(1) }),
    );
    try {
      const s = runtime.state;
      const ward = wardsWithoutMind(s)[0]!;
      const child = s.world.agents[ward]!;
      const ledger = s.lifeCourse!;
      const state: OpenSocietyState = {
        ...s,
        lifeCourse: {
          ...ledger,
          guardianships: {
            ...ledger.guardianships,
            records: {
              ...ledger.guardianships.records,
              [ward]: {
                version: 'guardianship-v1',
                recordId: `guardianship:${ward}`,
                guardianId: TOWN_PARTY,
                wardId: ward,
                source: 'statutory',
                from: s.world.clock.now,
                operations: ['ward-consumption'],
                status: 'active',
              },
            },
          },
        },
        world: {
          ...s.world,
          // The child's purse is moved to the treasury, so the books still balance.
          treasury: (s.world.treasury ?? 0) + child.balance,
          agents: {
            ...s.world.agents,
            [ward]: {
              ...child,
              balance: 0,
              inventory: {},
              physiology: { ...child.physiology, satiety: 30 },
            },
          },
        },
      };
      const policies = (runtime as unknown as { policies(): WorldCommandPolicies }).policies();
      const cared = careForWard({
        state,
        manifest: runtime.manifest,
        policies,
        definition: runtime.townDefinition,
        wardId: ward,
        requestId: 'town-care',
      });
      expect(cared?.outcome).toBe('bought-and-fed');
      expect(cared?.guardianId).toBe(TOWN_PARTY);
      const events = cared!.effects.worldEvents ?? [];
      const settled = events.find((e) => e.type === 'ResidentAgreementSettled');
      const trade = events.find((e) => e.type === 'ExternalTradeExecuted');
      if (settled?.type !== 'ResidentAgreementSettled' || trade?.type !== 'ExternalTradeExecuted')
        throw new Error('expected a settlement and a purchase');
      expect(settled.payload.reason).toBe('ward-care');
      expect(settled.payload.transfers).toEqual([
        expect.objectContaining({ from: TOWN_PARTY, to: ward }),
      ]);
      // The treasury pays exactly what the food costs the child, who had nothing.
      expect(settled.payload.transfers[0]!.amount).toBe(Math.ceil(trade.payload.totalCurrency));
      expect(events.some((e) => e.type === 'PhysiologyChanged')).toBe(true);
    } finally {
      runtime.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
