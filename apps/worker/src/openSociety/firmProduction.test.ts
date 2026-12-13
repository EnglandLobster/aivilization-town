/**
 * firm-production-v1 invariants on a founded county-g2 fishbowl: a firm's work turns its stock's
 * inputs into its goods by whole units of work, no money is made by it (only the wage moves), and a
 * reopened journal replays the same world. Owners stay off the public payroll.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { firmProductionMade, firmRecipeUnitsInStock } from '@aivilization/world';
import { openWorldPolicies } from './manifest';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest } from './journal';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const HOUR = 3_600_000;

function call(runtime: OpenSocietyRuntime, actor: string, name: string, args: object, id: string) {
  runtime.beginTurn(actor);
  try {
    return runtime.invoke(actor, { requestId: id, name, arguments: { ...args } }) as {
      readonly ok: boolean;
      readonly error?: string;
    };
  } finally {
    runtime.finishTurn(actor, { summary: 'test' });
  }
}

test('a mill hand makes flour from the mill stock; money only moves as wage; replay agrees', () => {
  const dir = mkdtempSync(join(tmpdir(), 'firm-production-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'firm-production',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  try {
    const mill = runtime.state.world.enterprises['mill']!;
    const worker = mill.employeeAgentIds[0]!;
    expect(mill.placeId).toBe('county-mill');
    // The opening is at midnight, with everyone asleep: the day starts at eight.
    while (runtime.state.world.clock.now < 8 * HOUR)
      runtime.advanceTime(HOUR, `night-${runtime.state.world.clock.now}`);
    if (runtime.state.world.agents[worker]?.locationId !== 'county-mill')
      expect(
        call(runtime, worker, 'world.move', { targetLocationId: 'county-mill' }, 'm1').ok,
      ).toBe(true);
    for (let i = 0; i < 48 && runtime.state.world.agents[worker]?.locationId !== 'county-mill'; i++)
      runtime.advanceTime(5 * 60_000, `walk-${i}`);
    const before = runtime.state.world;
    const policies = openWorldPolicies(
      manifest.seed,
      before,
      manifest.rhythm,
      manifest.canonicalPolicyContinuation,
      manifest.townDefinition,
    );
    const recipe = policies.firmRecipes!.find((r) => r.id === 'mill-flour')!;
    expect(recipe.inputs['店铺租金']).toBeUndefined();
    const work = call(
      runtime,
      worker,
      'world.work',
      {
        occupationName: before.agents[worker]!.job,
        laborSeconds: 4 * 3600,
        enterpriseId: 'mill',
        recipeId: 'mill-flour',
      },
      'w1',
    );
    expect(work).toMatchObject({ ok: true });
    const money = before.moneySupply;
    const stock = before.enterprises['mill']!.inventory;
    while (runtime.state.world.clock.now < before.clock.now + 4 * HOUR + 60_000)
      runtime.advanceTime(HOUR, `work-${runtime.state.world.clock.now}`);
    const after = runtime.state.world.enterprises['mill']!.inventory;
    const expected = firmProductionMade(recipe, stock, 0, 4 * HOUR)!;
    expect(expected.units).toBe(
      Math.min(Math.floor((4 * HOUR) / recipe.workMs), firmRecipeUnitsInStock(recipe, stock)),
    );
    expect((after['面粉'] ?? 0) - (stock['面粉'] ?? 0)).toBeCloseTo(expected.produced['面粉']!, 6);
    expect((stock['小麦'] ?? 0) - (after['小麦'] ?? 0)).toBeCloseTo(expected.consumed['小麦']!, 6);
    expect(runtime.state.world.moneySupply).toBe(money);
    // The owners are off the public payroll: public work for a firm's trade is refused.
    const owner = mill.ownerAgentId;
    const job = runtime.state.world.agents[owner]!.job!;
    expect(
      call(runtime, owner, 'world.work', { occupationName: job, laborSeconds: 3600 }, 'o1').ok,
    ).toBe(false);
    const world = digest(runtime.state.world);
    runtime.close();
    const reopened = new OpenSocietyRuntime(dir, manifest);
    try {
      expect(digest(reopened.state.world)).toBe(world);
    } finally {
      reopened.close();
    }
  } finally {
    runtime.close();
  }
}, 60_000);

test("work that names no recipe makes the firm's line; only its owner sets it, within its trade", () => {
  const dir = mkdtempSync(join(tmpdir(), 'firm-line-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'firm-line',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  try {
    const mill = runtime.state.world.enterprises['mill']!;
    const worker = mill.employeeAgentIds[0]!;
    const owner = mill.ownerAgentId;
    // The opening's line: the mill makes flour.
    expect(mill.productionRecipeId).toBe('mill-flour');
    const set = (actor: string, recipeId: string, id: string) =>
      call(runtime, actor, 'world.set_production_line', { enterpriseId: 'mill', recipeId }, id);
    expect(set(worker, 'mill-rice', 's0').ok).toBe(false);
    expect(set(owner, 'cook-bowl-noodles', 's1').ok).toBe(false);
    expect(set(owner, 'mill-rice', 's2')).toMatchObject({ ok: true });
    expect(runtime.state.world.enterprises['mill']!.productionRecipeId).toBe('mill-rice');
    while (runtime.state.world.clock.now < 8 * HOUR)
      runtime.advanceTime(HOUR, `night-${runtime.state.world.clock.now}`);
    if (runtime.state.world.agents[worker]?.locationId !== 'county-mill')
      expect(
        call(runtime, worker, 'world.move', { targetLocationId: 'county-mill' }, 'm1').ok,
      ).toBe(true);
    for (let i = 0; i < 48 && runtime.state.world.agents[worker]?.locationId !== 'county-mill'; i++)
      runtime.advanceTime(5 * 60_000, `walk-${i}`);
    const stock = runtime.state.world.enterprises['mill']!.inventory;
    const start = runtime.state.world.clock.now;
    // A shift kept by habit names no recipe: it makes the line.
    expect(
      call(
        runtime,
        worker,
        'world.work',
        { occupationName: runtime.state.world.agents[worker]!.job, laborSeconds: 2 * 3600 },
        'w1',
      ),
    ).toMatchObject({ ok: true });
    while (runtime.state.world.clock.now < start + 2 * HOUR + 60_000)
      runtime.advanceTime(HOUR, `work-${runtime.state.world.clock.now}`);
    const after = runtime.state.world.enterprises['mill']!.inventory;
    expect(after['大米']! - stock['大米']!).toBeGreaterThan(0);
    expect(stock['稻谷']! - after['稻谷']!).toBeGreaterThan(0);
    expect(after['面粉']).toBe(stock['面粉']);
    const world = digest(runtime.state.world);
    runtime.close();
    const reopened = new OpenSocietyRuntime(dir, manifest);
    try {
      expect(digest(reopened.state.world)).toBe(world);
    } finally {
      reopened.close();
    }
  } finally {
    runtime.close();
  }
}, 60_000);
