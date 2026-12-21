import { describe, expect, test } from 'vitest';
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { createWorldProjection } from '@aivilization/world';
import type { AffordanceContext } from './affordanceContext';
import { locationPresenceFact, travelFactsFrom } from './travelFacts';

function makeContext(input: {
  readonly actorLocation: string;
  readonly destinationCapacity: number | null;
  readonly presentCount: number;
  readonly inTransitToDestination?: number;
  readonly leavingFromDestination?: number;
}): AffordanceContext {
  const agents: Parameters<typeof createWorldProjection>[0]['agents'][number][] = [
    {
      agentId: asAgentId('actor'),
      balance: 0,
      inventory: {},
      job: 'Unemployed',
      residentialTier: 1,
      educationScore: 0,
      locationId: asLocationId(input.actorLocation),
      physiology: { energy: 100, satiety: 100, health: 100 },
    },
  ];
  for (let i = 0; i < input.presentCount; i += 1) {
    agents.push({
      agentId: asAgentId(`p-${i}`),
      balance: 0,
      inventory: {},
      job: 'Unemployed',
      residentialTier: 1,
      educationScore: 0,
      locationId: asLocationId('clinic'),
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
  }
  const transitByAgent: Record<string, unknown> = {};
  for (let i = 0; i < (input.inTransitToDestination ?? 0); i += 1) {
    const id = `t-${i}`;
    agents.push({
      agentId: asAgentId(id),
      balance: 0,
      inventory: {},
      job: 'Unemployed',
      residentialTier: 1,
      educationScore: 0,
      locationId: asLocationId('home'),
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
    transitByAgent[id] = {
      agentId: asAgentId(id),
      fromLocationId: asLocationId('home'),
      toLocationId: asLocationId('clinic'),
      routeLocationIds: [asLocationId('home'), asLocationId('clinic')],
      startedAt: 0,
      arrivalAt: 600_000,
    };
  }
  for (let i = 0; i < (input.leavingFromDestination ?? 0); i += 1) {
    const id = `l-${i}`;
    agents.push({
      agentId: asAgentId(id),
      balance: 0,
      inventory: {},
      job: 'Unemployed',
      residentialTier: 1,
      educationScore: 0,
      locationId: asLocationId('clinic'),
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
    transitByAgent[id] = {
      agentId: asAgentId(id),
      fromLocationId: asLocationId('clinic'),
      toLocationId: asLocationId('home'),
      routeLocationIds: [asLocationId('clinic'), asLocationId('home')],
      startedAt: 0,
      arrivalAt: 600_000,
    };
  }

  const world = createWorldProjection({
    agents,
    locations: [
      {
        locationId: asLocationId('home'),
        name: 'Home',
        kind: 'residence',
        activityAffinities: ['rest'],
        capacity: 10,
        connections: [{ targetLocationId: asLocationId('clinic'), travelDurationSeconds: 600 }],
      },
      {
        locationId: asLocationId('clinic'),
        name: 'Clinic',
        kind: 'healthcare',
        activityAffinities: ['health'],
        capacity: input.destinationCapacity,
        connections: [{ targetLocationId: asLocationId('home'), travelDurationSeconds: 600 }],
      },
    ],
    treasury: 0,
    moneySupply: 0,
  });

  const worldWithTransit =
    Object.keys(transitByAgent).length === 0
      ? world
      : ({ ...world, transitByAgent } as typeof world);

  return {
    actorId: 'actor',
    state: {
      world: worldWithTransit,
      residents: Object.fromEntries(agents.map((a) => [a.agentId, {}])),
    },
    manifest: {},
    policies: {},
  } as unknown as AffordanceContext;
}

describe('travelFacts capacity & presence facts', () => {
  test('limited-capacity place not full shows present/capacity', () => {
    const c = makeContext({ actorLocation: 'home', destinationCapacity: 30, presentCount: 12 });
    expect(locationPresenceFact(c, 'clinic')).toBe('此刻那里有 12/30 人');
    expect(travelFactsFrom(c, 'clinic')).toBe(
      '从你现在的位置：走路约 10 分钟；此刻那里有 12/30 人',
    );
  });

  test('limited-capacity place empty shows 0/capacity', () => {
    const c = makeContext({ actorLocation: 'home', destinationCapacity: 30, presentCount: 0 });
    expect(locationPresenceFact(c, 'clinic')).toBe('此刻那里没有人（0/30）');
  });

  test('limited-capacity place full by present residents marks 已满', () => {
    const c = makeContext({ actorLocation: 'home', destinationCapacity: 30, presentCount: 30 });
    expect(locationPresenceFact(c, 'clinic')).toBe('此刻那里有 30/30 人（已满）');
    expect(travelFactsFrom(c, 'clinic')).toBe(
      '从你现在的位置：走路约 10 分钟；此刻那里有 30/30 人（已满）',
    );
  });

  test('limited-capacity place full due to in-transit reservations shows 在途 and 已满', () => {
    const c = makeContext({
      actorLocation: 'home',
      destinationCapacity: 30,
      presentCount: 28,
      inTransitToDestination: 2,
    });
    expect(locationPresenceFact(c, 'clinic')).toBe('此刻那里有 28/30 人（在途 2 人，已满）');
  });

  test('limited-capacity place with in-transit reservations not yet full shows 在途 without 已满', () => {
    const c = makeContext({
      actorLocation: 'home',
      destinationCapacity: 30,
      presentCount: 20,
      inTransitToDestination: 3,
    });
    expect(locationPresenceFact(c, 'clinic')).toBe('此刻那里有 20/30 人（在途 3 人）');
  });

  test('limited-capacity place with departing resident still occupying slot shows 暂占名额', () => {
    const c = makeContext({
      actorLocation: 'home',
      destinationCapacity: 30,
      presentCount: 29,
      leavingFromDestination: 1,
    });
    expect(locationPresenceFact(c, 'clinic')).toBe(
      '此刻那里有 29/30 人（另有 1 人暂占名额，已满）',
    );
  });

  test('unlimited-capacity place stays concise without capacity denominator', () => {
    const empty = makeContext({
      actorLocation: 'home',
      destinationCapacity: null,
      presentCount: 0,
    });
    expect(locationPresenceFact(empty, 'clinic')).toBe('此刻那里没有人');
    const busy = makeContext({
      actorLocation: 'home',
      destinationCapacity: null,
      presentCount: 5,
      inTransitToDestination: 2,
    });
    expect(locationPresenceFact(busy, 'clinic')).toBe('此刻那里有 5 人');
  });

  test('custom prefix works for current-place clinic status', () => {
    const c = makeContext({ actorLocation: 'clinic', destinationCapacity: 30, presentCount: 29 });
    expect(locationPresenceFact(c, 'clinic', '当前')).toBe('当前有 30/30 人（已满）');
  });
});
