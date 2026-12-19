import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { resolveSpatialRoute } from '@aivilization/world';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
let seq = 0;
const requestId = (prefix: string) => `${prefix}-${++seq}`;

function makeRuntime(count: 40 | 150 = 40): OpenSocietyRuntime {
  const root = mkdtempSync(join(tmpdir(), 'town-map-facts-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count, seed: 's0' }),
  );
  runtimes.push(runtime);
  return runtime;
}

function invoke(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { name, arguments: args, requestId: requestId('call') });
  } finally {
    runtime.finishTurn(actorId, { summary: 'town-map-test' });
  }
}

describe('street footfall comes from committed routes and arrivals', () => {
  test('passing through a street-front place counts a passer; arriving counts a visitor', () => {
    const runtime = makeRuntime();
    const world = runtime.state.world;
    const actor = Object.keys(runtime.state.residents)
      .sort()
      .find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          world.agents[id]?.locationId !== null &&
          world.agents[id]?.locationId !== undefined,
      )!;
    const from = world.agents[actor]!.locationId!;
    const target = [...Object.values(world.locations)]
      .filter((location) => location.kind !== 'residence' && location.locationId !== from)
      .find((location) => {
        const route = resolveSpatialRoute({
          locations: world.locations,
          fromLocationId: from,
          toLocationId: location.locationId,
          destinationOccupancy: 0,
          activeTransits: [],
        });
        return route !== null && route.locationIds.length > 2 && route.travelDurationSeconds > 0;
      });
    expect(target, 'a route passing a street-front place').toBeDefined();
    const route = resolveSpatialRoute({
      locations: world.locations,
      fromLocationId: from,
      toLocationId: target!.locationId,
      destinationOccupancy: 0,
      activeTransits: [],
    })!;
    const middle = route.locationIds[1]!;
    const moved = invoke(runtime, actor, 'world.move', {
      targetLocationId: target!.locationId,
    });
    expect(moved.ok, moved.error).toBe(true);
    // Let the committed journey arrive.
    const arrivesAt = runtime.state.world.transitByAgent?.[actor]?.arrivesAt ?? 0;
    for (
      let step = 0;
      step < 40 && runtime.state.world.transitByAgent?.[actor] !== undefined;
      step += 1
    ) {
      const now = runtime.state.world.clock.now;
      const until = Math.min(arrivesAt + 60_000, now + 60 * 60_000);
      const advanced = runtime.advanceTime(until - now, requestId('adv'));
      expect(advanced.ok, advanced.error).toBe(true);
    }
    expect(runtime.state.world.agents[actor]?.locationId).toBe(target!.locationId);
    const day = runtime.state.world.streetFootfall?.days;
    expect(day, 'street footfall sidecar').toBeDefined();
    const entry = Object.values(day!)[0]!;
    expect(entry.passersByLocation[middle]).toContain(actor);
    expect(entry.visitorsByLocation[target!.locationId]).toContain(actor);
  }, 60_000);

  test('older towns without the map keep no footfall sidecar', () => {
    const manifest = createTownManifest({ profile: 'county-v2', count: 150 });
    expect(manifest.initialWorld.streetFootfall).toBeUndefined();
    const g2 = createTownManifest({ profile: 'county-g2', count: 40, seed: 's0' });
    expect(g2.initialWorld.streetFootfall).toBeDefined();
    const spatial = g2.townDefinition?.spatial;
    expect(spatial?.layout === 'explicit-areas' ? spatial.version : undefined).toBe(
      'town-road-network-v1',
    );
  });
});

describe('menu travel facts', () => {
  test('a shop line says how long walking and riding take from where the resident stands', () => {
    const runtime = makeRuntime(150);
    const actor = Object.keys(runtime.state.residents)
      .sort()
      .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    const agents = runtime.state.world.agents as unknown as Record<
      string,
      { locationId: string | null }
    >;
    agents[actor]!.locationId = 'county-home-1';
    const mechanics = runtime.state.world.residentCommerce!;
    const offers = mechanics.offers as unknown as Record<string, Record<string, unknown>>;
    const template = Object.values(mechanics.offers).find(
      (offer) => offer.active && offer.counter === true,
    );
    const seller = Object.values(runtime.state.world.enterprises)
      .map((enterprise) => String(enterprise.ownerAgentId))
      .find((id) => id !== actor)!;
    offers['travel-fact-counter'] = {
      ...template,
      active: true,
      counter: true,
      shelf: 5,
      maxQuantity: 5,
      revision: 1,
      at: 50_000,
      commodity: '草药',
      placeId: 'county-clinic',
      unitPrice: 1000,
      sellerId: seller,
      id: 'travel-fact-counter',
    };
    const looked = invoke(runtime, actor, 'affordances.look', { app: '市集', more: true });
    expect(looked.ok, looked.error).toBe(true);
    const lines = (looked.data as { menu: string[] }).menu;
    const line = lines.find((entry) => entry.includes('county-clinic'));
    expect(line, 'the other-place shop line').toBeDefined();
    expect(line).toContain('从你现在的位置');
    expect(line).toContain('走路约');
    expect(line).toContain('骑车约');
    expect(line).toMatch(/坐车约|走路约 \d+ 分钟/u);
  }, 60_000);
});
