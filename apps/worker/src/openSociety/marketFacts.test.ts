import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, beforeAll, afterAll } from 'vitest';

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

import { propertyRegistryOf, readW3CityProjection } from '@aivilization/world';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { livingCostLine, marketFactLine, migrantMarketFacts } from './marketFacts';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function founded(count: 40 | 150) {
  const root = mkdtempSync(join(tmpdir(), 'market-facts-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count,
    seed: 'market-facts-test',
    ...townV2LifeFeatures(1),
  });
  return { runtime: new OpenSocietyRuntime(root, manifest), manifest };
}

const allDistricts = [
  'district-old-town-center',
  'district-west-residential',
  'district-east-industrial-logistics',
] as const;

test('opening rent facts, land listings, house sales and living costs are stated as facts with dates, areas and counts', () => {
  const { runtime, manifest } = founded(150);
  try {
    const state = runtime.state;
    const atHome = Object.values(state.world.agents)
      .filter(
        (agent) =>
          agent.locationId !== null &&
          state.world.locations[agent.locationId]?.kind === 'residence' &&
          legalCapacityOf(state, agent.agentId) === 'full',
      )
      .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))[0]!;
    expect(atHome).toBeDefined();

    const housing = marketFactLine({
      state,
      manifest,
      actorId: atHome.agentId,
      categories: ['housing-rent', 'house-sale'],
      label: '住房行情',
    });
    expect(housing).toBeDefined();
    expect(housing).toContain('住房租金');
    expect(housing).toContain('挂牌无');
    expect(housing).toMatch(/成交近 7 天(?:只有 1 笔|\s+\d+\s+笔)/u);
    expect(housing).toContain('㎡');
    expect(housing).toContain('元/月');
    expect(housing).toContain('房屋买卖');
    expect(housing).not.toContain(atHome.agentId);

    const land = marketFactLine({
      state,
      manifest,
      districtIds: allDistricts,
      categories: ['homestead', 'commercial-land', 'house-sale'],
      label: '地块行情',
    });
    expect(land).toBeDefined();
    expect(land).toContain('宅基地');
    expect(land).toContain('挂牌 3 笔');
    expect(land).toContain('200㎡');
    expect(land).toContain('500 元');
    expect(land).toContain('商用地');
    expect(land).toContain('150㎡');
    expect(land).toContain('45000 元');
    expect(land).toContain('近期没有成交');
    expect(land).toContain('房屋买卖');

    const shop = marketFactLine({
      state,
      manifest,
      districtIds: allDistricts,
      categories: ['shop-rent'],
      label: '铺面行情',
    });
    expect(shop).toBeDefined();
    expect(shop).toContain('铺面租金');
    expect(shop).toContain('挂牌无');
    expect(shop).toMatch(/成交近 7 天/u);

    const living = livingCostLine(state, manifest);
    expect(living).toBeDefined();
    expect(living).toContain('生活开支');
    expect(living).toContain('吃：');
    expect(living).toContain('住：');
    expect(living).toContain('水电：');
    expect(living).toContain('交通：');
    expect(living).not.toMatch(/生活水平|分数/u);

    // The brief at a residence carries the housing market line for landlord and tenant alike.
    const lines =
      (runtime.context(atHome.agentId) as { placeMenu?: { lines?: readonly string[] } }).placeMenu
        ?.lines ?? [];
    expect(lines.some((line) => line.includes('住房行情') && line.includes('住房租金'))).toBe(true);
  } finally {
    runtime.close();
  }
});

test('an outsider brief carries district housing/shop/land facts and living cost without private agreement detail', () => {
  const { runtime, manifest } = founded(40);
  try {
    const cohort = runtime.townDefinition.w3?.migrantLabor;
    expect(cohort).toBeDefined();
    const visitor = `${cohort!.cohortId}-0001`;
    const facts = migrantMarketFacts(runtime.state, manifest);
    expect(facts.marketFacts.length).toBeGreaterThanOrEqual(3);
    expect(facts.marketFacts.join('\n')).toMatch(/住房租金|铺面租金/u);
    expect(facts.marketFacts.join('\n')).toContain('宅基地');
    expect(facts.marketFacts.join('\n')).toContain('商用地');
    expect(facts.livingCost.join('\n')).toContain('生活开支');
    const brief = runtime.migrantInvoke(visitor, {
      requestId: 'market-facts-brief',
      operation: 'migrant.brief',
    });
    expect(brief.ok, brief.error).toBe(true);
    const data = brief.data as {
      marketFacts?: readonly string[];
      livingCost?: readonly string[];
    };
    expect(data.marketFacts).toEqual(facts.marketFacts);
    expect(data.livingCost).toEqual(facts.livingCost);
    expect([...facts.marketFacts, ...facts.livingCost].join('\n')).not.toContain(visitor);
  } finally {
    runtime.close();
  }
});

test('active room offers are listings; accepted room rent is a separate committed deal', () => {
  const { runtime, manifest } = founded(40);
  try {
    const homeHolders = new Map(
      Object.values(propertyRegistryOf(runtime.state.world).records)
        .filter((record) => record.rightKind === 'building-title')
        .map((record) => [record.holderId, record.parcelId]),
    );
    const permitHomes = manifest.townDefinition?.society.housing.assignment.permit?.homes ?? [];
    const homeOf = (id: string): string | undefined => {
      const parcelId = homeHolders.get(id);
      return permitHomes.find((home) => home.parcelId === parcelId)?.locationId;
    };
    const landlordId = Object.keys(runtime.state.world.agents).find((id) => {
      const home = homeOf(id);
      return (
        home !== undefined &&
        runtime.state.world.locations[home]?.kind === 'residence' &&
        legalCapacityOf(runtime.state, id) === 'full'
      );
    })!;
    expect(landlordId).toBeDefined();
    const home = homeOf(landlordId)!;
    const districtId = readW3CityProjection(runtime.state.world)?.districts?.placeDistricts[home];
    expect(districtId).toBeDefined();
    if (districtId === undefined) throw new Error('home has no district');
    const invokeFeature = (
      actorId: string,
      requestId: string,
      operation: string,
      payload: object,
    ) => {
      runtime.beginTurn(actorId);
      const result = runtime.invoke(actorId, {
        name: 'feature.invoke',
        requestId,
        arguments: { operation, payload: JSON.stringify(payload) },
      });
      runtime.finishTurn(actorId, { summary: 'market-facts-test' });
      return result;
    };

    const now = runtime.state.world.clock.now;
    const offered = invokeFeature(landlordId, 'market-room-offer', 'service.offer', {
      effect: {
        kind: 'use-right',
        asset: { kind: 'room', id: home },
        from: now,
        to: now + 7 * 86_400_000,
        capacityUnits: 1,
      },
      price: 700,
      notes: 'test room listing',
    });
    expect(offered.ok, offered.error).toBe(true);
    let line = marketFactLine({
      state: runtime.state,
      manifest,
      districtId,
      categories: ['housing-rent'],
      label: '住房租金行情',
    });
    expect(line).toBeDefined();
    expect(line).toContain('挂牌 1 笔');
    expect(line).toContain('3000 元/月（7 天共 700 元）');

    const cohort = runtime.townDefinition.w3?.migrantLabor;
    if (cohort === undefined) throw new Error('migrant cohort missing');
    const visitor = `${cohort.cohortId}-0001`;
    const came = runtime.migrantInvoke(visitor, {
      requestId: 'market-migrant-come',
      operation: 'migrant.consider',
      payload: JSON.stringify({ decision: 'come' }),
    });
    expect(came.ok, came.error).toBe(true);
    runtime.advanceTime(3_600_000, 'market-migrant-advance');
    const rentPayload = {
      visitorId: visitor,
      landlordId,
      placeId: home,
      monthlyRent: 800,
      floorAreaM2: 12,
    };
    const proposed = invokeFeature(landlordId, 'market-migrant-rent', 'migrant.rent', rentPayload);
    expect(proposed.ok, proposed.error).toBe(true);
    const accepted = runtime.migrantInvoke(visitor, {
      requestId: 'market-migrant-rent-accept',
      operation: 'migrant.rent',
      payload: JSON.stringify(rentPayload),
    });
    expect(accepted.ok, accepted.error).toBe(true);
    line = marketFactLine({
      state: runtime.state,
      manifest,
      districtId,
      categories: ['housing-rent'],
      label: '住房租金行情',
    });
    expect(line).toBeDefined();
    expect(line).toContain('12㎡');
    expect(line).toContain('800 元/月');
    expect(line).toMatch(/成交近 7 天/u);
  } finally {
    runtime.close();
  }
});
