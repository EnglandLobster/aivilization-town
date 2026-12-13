/**
 * Wiring audit P2-1: habit-v2's `maxNearbyWalkMinutes` is read. A buy habit named by a good uses a
 * counter within that walk of where the resident is; beyond it the habit is refused with the walk.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import type { ToolRefusal } from '../arguments';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { executeRoutineTool } from './routineTools';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('a buy habit reaches only counters within the definition walk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nearby-habit-'));
  roots.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  try {
    const base = runtime.state;
    // One counter of rice at the market, a seller's own (as a shelved offer is).
    const seller = Object.keys(base.residents).sort()[10]!;
    const offer = {
      id: 'offer-rice',
      sellerId: seller,
      kind: 'goods',
      commodity: '大米',
      unitPrice: 800,
      active: true,
      counter: true,
      placeId: 'county-market',
      shelf: 10,
      at: 0,
      revision: 1,
    };
    const state = {
      ...base,
      world: {
        ...base.world,
        residentCommerce: {
          ...base.world.residentCommerce!,
          offers: { [offer.id]: offer },
        },
      },
    } as unknown as typeof base;
    const buyer = Object.keys(state.residents).find(
      (id) =>
        id !== seller &&
        state.world.agents[id]!.locationId !== 'county-market' &&
        state.lifeCourse?.residents[id]?.stage === 'adult',
    )!;
    const args = {
      kind: 'buy',
      commodity: offer.commodity,
      whenBelow: 1,
      upTo: 2,
      maxUnitPrice: 8,
    };
    // Within the town's 20-minute walk (every place is), the habit finds a counter.
    const set = executeRoutineTool(state, runtime.manifest, buyer, 'routines.set', args, 'h-1');
    expect(set.data).toMatchObject({ routine: { kind: 'buy' } });
    // With a walk shorter than any other place, only counters where the buyer stands qualify.
    const near = { ...state, habitTerms: { ...state.habitTerms!, maxNearbyWalkMinutes: 0 } };
    let refused: ToolRefusal | undefined;
    try {
      executeRoutineTool(near, runtime.manifest, buyer, 'routines.set', args, 'h-2');
    } catch (error) {
      refused = error as ToolRefusal;
    }
    expect(refused?.reason).toBe('habit-buy-needs-a-counter');
    expect(refused?.data).toMatchObject({ withinWalkMinutes: 0 });
  } finally {
    runtime.close();
  }
});
