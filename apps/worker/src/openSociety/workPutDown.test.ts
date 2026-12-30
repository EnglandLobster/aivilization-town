/** What is on the bench when its maker dies or its firm would close: no loop of town life gets here. */
import { createInitialStateOwnedState, writeStateOwnedState } from '@aivilization/world';
import { composeRecipe, methodParameterDefaults } from '@aivilization/industry';
import { asAgentId, createCommandEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  closeEnterpriseRefusal,
  dispatchWorldCommand,
  factoryStateOf,
  goodCoordinates,
  handleRecipeMaking,
  makingsUnderWay,
  prepareResidentDeath,
  prepareResidentEstateSettlement,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { openWorldPolicies } from './manifest';
import { townLifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './testFixtures/manifests';

const manifest = createTownManifest({
  count: 40,
  vitality: true,
  ...townLifeFeatures(),
});
const { simulationId } = manifest;
const definition = manifest.townDefinition!;
const dir = mkdtempSync(join(tmpdir(), 'work-put-down-'));
const runtime = new OpenSocietyRuntime(dir, manifest);
const opening = runtime.state.world;
afterAll(() => {
  runtime.close();
  rmSync(dir, { recursive: true, force: true });
});
const policies = openWorldPolicies(manifest.seed, opening, manifest.rhythm, definition);
const [GRAIN, GREENS] = ['大米', '蔬菜'] as const;

const fold = (w: WorldProjection, events: readonly WorldEvent[]) =>
  events.reduce(applyWorldEvent, w);
let serial = 0;
const command = (
  w: WorldProjection,
  type: 'AgentWork' | 'AdvanceSimulationTime',
  payload: unknown,
  actorId?: string,
) => {
  serial += 1;
  const events = dispatchWorldCommand({
    projection: w,
    policies,
    nextSequence: serial * 10_000,
    command: createCommandEnvelope({
      id: `test-${serial}`,
      simulationId,
      ...(actorId === undefined ? {} : { actorId: asAgentId(actorId) }),
      type,
      source: 'system',
      payload,
      issuedAt: w.clock.now,
    }),
  });
  const refused = events.find((event) => event.type === 'ActionRejected');
  expect(refused?.payload).toBeUndefined();
  return fold(w, events);
};
/** A firm the town runs: what nobody inherits goes to it. */
const TOWN_FIRM = Object.values(opening.enterprises)
  .filter((one) => one.status === 'active')
  .at(-1)!.enterpriseId;
const withTownFirm = (w: WorldProjection) =>
  writeStateOwnedState(
    w,
    createInitialStateOwnedState({
      version: 'state-owned-v1',
      enterprises: [
        {
          enterpriseId: TOWN_FIRM,
          commodity: '水',
          minPrice: 1,
          maxPrice: 9,
          defaultPrice: 5,
          dailySubsidyCap: 0,
          cashFloor: 0,
          minShelfTarget: 0,
        },
      ],
    }),
  );
/** They die where they are, and what was theirs is settled. */
const dies = (alive: WorldProjection, agentId: string) => {
  serial += 1;
  const context = { simulationId, requestId: `death-${serial}`, nextSequence: serial * 10_000 };
  const one = alive.agents[agentId]!;
  const w = {
    ...alive,
    agents: {
      ...alive.agents,
      [agentId]: { ...one, physiology: { ...one.physiology, health: 0 } },
    },
  };
  const gone = fold(
    w,
    prepareResidentDeath({ ...context, projection: w, agentId, exhaustionEnergyThreshold: 0 })
      .events,
  );
  return fold(
    gone,
    prepareResidentEstateSettlement({
      ...context,
      nextSequence: context.nextSequence + 1_000,
      projection: gone,
      residentId: agentId,
    }),
  );
};
const inTown = (w: WorldProjection, good: string) =>
  [...Object.values(w.agents), ...Object.values(w.enterprises)].reduce(
    (sum, { inventory }) => sum + (inventory[good] ?? 0),
    0,
  );

/** Three batches of grain and greens begun by somebody, for themselves or in a firm. */
const cooking = (cook: string, enterpriseId?: string) => {
  const industry = definition.industry!;
  const recipe = composeRecipe({
    method: industry.methods.find((one) => one.family === 'mix')!,
    ingredients: [
      { commodity: GRAIN, quantity: 1.2 },
      { commodity: GREENS, quantity: 0.8 },
    ].map((one) => ({
      ...one,
      coordinates: goodCoordinates(opening, industry.useSpace, one.commodity)!,
    })),
    fuels: [],
    dimensions: industry.useSpace.dimensions,
    goIntoFood: [],
  });
  if (!recipe.ok) throw new Error('no recipe');
  const inventory = { [GRAIN]: 10, [GREENS]: 10 };
  const firm = enterpriseId === undefined ? undefined : opening.enterprises[enterpriseId]!;
  const person = opening.agents[cook]!;
  const stocked: WorldProjection = {
    ...opening,
    agents: {
      ...opening.agents,
      [cook]: {
        ...person,
        locationId: firm === undefined ? person.residenceLocationId! : (firm.placeId as never),
        inventory,
      },
    },
    ...(firm === undefined
      ? {}
      : { enterprises: { ...opening.enterprises, [firm.enterpriseId]: { ...firm, inventory } } }),
  };
  const begun = handleRecipeMaking({
    command: {
      id: 'cooking',
      simulationId,
      actorId: cook,
      issuedAt: opening.clock.now,
      payload: {
        what: {
          label: '甲',
          method: recipe.method,
          parameters: methodParameterDefaults(recipe.method),
        },
        times: 3,
        ...(enterpriseId === undefined ? {} : { enterpriseId }),
      },
    },
    projection: stocked,
    space: industry.useSpace,
    maxDepth: industry.policy.maxDepth,
    seed: 'a',
    proficiency: 1,
    nextSequence: 1,
  });
  if (begun.status !== 'accepted') throw new Error(JSON.stringify(begun.reason));
  return { stocked, begun: fold(stocked, begun.events) };
};

test('who dies over the stove leaves the batches done and the materials of the others', () => {
  const cook = Object.values(opening.agents).find((one) => one.residenceLocationId !== null)!;
  const { stocked, begun } = cooking(String(cook.agentId));
  const [making] = makingsUnderWay(begun);
  expect(inTown(begun, GRAIN)).toBeCloseTo(inTown(stocked, GRAIN) - 3.6, 6);
  const later = command(begun, 'AdvanceSimulationTime', {
    deltaMs: Math.floor(making!.evaluation.durationMs * 0.5),
  });
  expect(makingsUnderWay(later)).toHaveLength(1);
  const after = dies(withTownFirm(later), String(cook.agentId));
  const goods = (w: WorldProjection) => w.enterprises[TOWN_FIRM]!.inventory[GREENS] ?? 0;
  expect(goods(after)).toBeGreaterThan(goods(later));
  // A town that runs no firm has them cleared away.
  expect(inTown(dies(later, String(cook.agentId)), GREENS)).toBeLessThan(inTown(after, GREENS));
  expect(makingsUnderWay(after)).toHaveLength(0);
  // One of three was done; the town's own meals took nothing of either meanwhile.
  expect(inTown(after, GRAIN)).toBeCloseTo(inTown(later, GRAIN) + 2.4, 6);
  expect(inTown(after, GREENS)).toBeCloseTo(inTown(later, GREENS) + 1.6, 6);
});

test('a firm does not close over what is being made in it', () => {
  const firm = Object.values(opening.enterprises).find(
    (one) =>
      one.placeId !== undefined &&
      one.ownership !== 'state-owned' &&
      opening.agents[one.ownerAgentId] !== undefined,
  )!;
  const { begun } = cooking(String(firm.ownerAgentId), firm.enterpriseId);
  const refusal = closeEnterpriseRefusal({
    projection: { ...begun, residentCommerce: undefined as never },
    enterpriseId: firm.enterpriseId,
    actorId: String(firm.ownerAgentId),
  });
  expect(JSON.stringify(refusal)).toContain('enterprise-work-under-way');
});

test('who dies on a shift leaves the firm what is done and the rest of its materials', () => {
  const recipes = policies.firmRecipes ?? [];
  const [firm, recipe, hand] = Object.values(opening.enterprises)
    .flatMap((one) => {
      const line = recipes.find((entry) => entry.id === one.productionRecipeId);
      const worker = one.employeeAgentIds.find((id) => opening.agents[id]?.job != null);
      return line === undefined ||
        worker === undefined ||
        one.placeId === undefined ||
        line.workMs < 60_000 ||
        line.workMs > 1_800_000
        ? []
        : [[one, line, worker] as const];
    })
    .at(0)!;
  const inventory = Object.fromEntries(
    Object.entries(recipe.inputs).map(([good, per]) => [good, per * 1_000]),
  );
  const ready: WorldProjection = {
    ...opening,
    agents: {
      ...opening.agents,
      [hand]: { ...opening.agents[hand]!, locationId: firm.placeId as never },
    },
    enterprises: {
      ...opening.enterprises,
      [firm.enterpriseId]: { ...firm, inventory: { ...inventory, 工具: 5 } },
    },
  };
  const working = command(
    ready,
    'AgentWork',
    {
      occupationName: opening.agents[hand]!.job,
      enterpriseId: firm.enterpriseId,
      laborSeconds: 4 * 3_600,
    },
    String(hand),
  );
  const [session] = Object.values(factoryStateOf(working).sessions);
  expect(session!.evaluation.batches).toBeGreaterThan(2);
  const later = command(working, 'AdvanceSimulationTime', { deltaMs: 2 * 3_600_000 });
  // The firm has each batch as it is done, not at the end of the shift.
  const { handedOver = 0, status } = factoryStateOf(later).sessions[session!.sessionId]!;
  expect(status).toBe('active');
  expect(handedOver).toBeGreaterThan(0);
  for (const [good, per] of Object.entries(recipe.outputs))
    expect(later.enterprises[firm.enterpriseId]!.inventory[good]).toBeCloseTo(
      (inventory[good] ?? 0) + per * handedOver,
      4,
    );
  const after = dies(later, String(hand));
  const ended = factoryStateOf(after).sessions[session!.sessionId]!;
  const { batches } = ended.evaluation;
  expect(ended.status).toBe('interrupted');
  expect(batches).toBeGreaterThan(0);
  expect(batches).toBeLessThan(session!.evaluation.batches);
  const stock = after.enterprises[firm.enterpriseId]!.inventory;
  for (const [good, per] of Object.entries(recipe.inputs))
    expect(stock[good] ?? 0).toBeCloseTo(per * (1_000 - batches), 4);
  for (const [good, per] of Object.entries(recipe.outputs))
    expect(stock[good]).toBeCloseTo((inventory[good] ?? 0) + per * batches, 4);
});
