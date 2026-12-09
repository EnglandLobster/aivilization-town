import { stableJson } from './journal';
import { asLocationId } from '@aivilization/sim-core';
import {
  materialExpertiseMultiplier,
  residentMaterialExperience,
  MATERIAL_EXPERTISE_POLICY,
  SKILLED_WORK_POLICY,
} from '@aivilization/materials';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE, type TownProfile } from './runProfile';
import { buildTownReference } from './townReference';
import type { WorldCommandPolicies } from '@aivilization/world';

const reference = (r: OpenSocietyRuntime) =>
  buildTownReference(
    r.state.world,
    (r as unknown as { policies(): WorldCommandPolicies }).policies(),
  ).text;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const round10 = (n: number) => Math.round(n * 1e10) / 1e10;
/** skilled-work-v1, written out: 0.5 / (0.5 + 0.5 * min(score, 500) / 500). */
const schooling = (score: number) => round10(0.5 / (0.5 + (0.5 * Math.min(score, 500)) / 500));

/** Three residents at the workshop with education 0, 100 and 500, each holding flour. */
function town(input: { skilledWork: boolean; profile?: TownProfile }) {
  const root = mkdtempSync(join(tmpdir(), 'skilled-work-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    ...(input.profile ? { profile: input.profile } : {}),
    count: 3,
    initialization: 'newcomers',
    ...(input.skilledWork ? { skilledWork: true } : {}),
  });
  const scores = [0, 100, 500];
  const agents = Object.fromEntries(
    Object.entries(m.initialWorld.agents).map(([id, a], i) => [
      id,
      {
        ...a,
        locationId: asLocationId('workshop'),
        educationScore: scores[i]!,
        inventory: { ...a.inventory, Flour: 2 },
        physiology: { energy: 100, satiety: 100, health: 100 },
      },
    ]),
  );
  const initialWorld = { ...m.initialWorld, agents };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id) as [string, string, string];
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `sw-${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const materials = () => r.state.world.materials!;
  const time = (ms: number) => expect(r.advanceTime(ms, `sw-time-${++n}`).ok).toBe(true);
  for (const id of ids) {
    ok(id, 'stocks.create', { id: `shed-${id}`, locationId: 'workshop', title: '自己的棚子' });
    ok(id, 'stocks.deposit', { id: `shed-${id}`, expectedRevision: 1, items: { Flour: 2 } });
  }
  /** Every resident makes one bread in their own batch; all start at the same moment. */
  const bake = (job: string) => {
    for (const id of ids)
      ok(id, 'production.create', {
        id: `${job}-${id}`,
        stockId: `shed-${id}`,
        expectedRevision: materials().stocks[`shed-${id}`]!.revision,
        recipeId: 'bread',
        quantity: 1,
        workers: [id],
        productName: '面包',
        description: '自己做',
      });
    const startedAt = r.state.world.clock.now;
    for (const id of ids) {
      const p = materials().productions[`${job}-${id}`]!;
      // Everyone asks for the base time; the session ends when the work does.
      ok(id, 'production.start', {
        id: p.id,
        expectedRevision: p.revision,
        until: startedAt + 108_000,
      });
    }
    time(108_000);
    return ids.map((id) => {
      const p = materials().productions[`${job}-${id}`]!;
      const worked = Object.values(materials().receipts)
        .filter((v) => v.productionId === p.id)
        .flatMap((v) => v.efforts)
        .reduce((sum, e) => sum + e.workMs, 0);
      return { p, worked, finishedAfter: p.lastStop!.at - startedAt };
    });
  };
  const replay = () => {
    const live = stableJson(r.state),
      bytes = readFileSync(join(root, 'journal.jsonl'));
    r.close();
    const next = new OpenSocietyRuntime(root);
    clean.push(() => next.close());
    expect(stableJson(next.state)).toBe(live);
    expect(readFileSync(join(root, 'journal.jsonl'))).toEqual(bytes);
  };
  return { r, ids, ok, materials, bake, time, replay };
}

test('a schooled worker bakes the same bread in less simulated time, by exactly the curve', () => {
  const t = town({ skilledWork: true });
  expect(t.r.manifest.provenance).toMatchObject({ skilledWork: 'skilled-work-v1' });
  expect(t.materials().skilledWork).toEqual(SKILLED_WORK_POLICY);
  const base = t.materials().policy.recipes.find((v) => v.id === 'bread')!;
  expect(base.workMs).toBe(108_000);

  const done = t.bake('bread');
  // Education 0, 100, 500: 108 s, 90 s, 54 s for the same unit; energy per unit likewise.
  expect(done.map((v) => v.p.recipe.workMs)).toEqual([108_000, 90_000, 54_000]);
  for (const [i, score] of [0, 100, 500].entries()) {
    const { p, worked, finishedAfter } = done[i]!;
    const m = schooling(score);
    expect(p.status).toBe('completed');
    expect(p.recipe.workMs).toBe(Math.round(base.workMs * m));
    expect(p.recipe.energyCost).toBe(round10(base.energyCost * m));
    // What an employer or buyer can read: how long the unit actually took.
    expect(worked).toBe(p.recipe.workMs);
    expect(finishedAfter).toBe(p.recipe.workMs);
    expect(p.skilledWork).toEqual(
      m < 1 ? { version: 'skilled-work-v1', multiplier: m } : undefined,
    );
  }
  for (const id of t.ids) expect(t.materials().stocks[`shed-${id}`]!.inventory.Bread).toBe(1);

  // Nobody is refused: a mixed batch is open to all and goes at its slowest worker's pace.
  t.ok(t.ids[2], 'production.create', {
    id: 'mixed',
    stockId: `shed-${t.ids[2]}`,
    expectedRevision: t.materials().stocks[`shed-${t.ids[2]}`]!.revision,
    recipeId: 'bread',
    quantity: 1,
    workers: [t.ids[2], t.ids[1]],
    productName: '面包',
    description: '一起做',
  });
  expect(t.materials().productions.mixed!.recipe.workMs).toBe(90_000);

  // Gathering shares the path.
  t.ok(t.ids[2], 'production.gather', {
    id: 'apples',
    stockId: `shed-${t.ids[2]}`,
    expectedRevision: t.materials().stocks[`shed-${t.ids[2]}`]!.revision,
    sourceId: 'source-apple',
    sourceRevision: t.materials().extraction!.sources['source-apple']!.revision,
    quantity: 1,
    workers: [t.ids[2]],
    productName: '苹果',
    description: '采集',
  });
  const apple = t.materials().extraction!.sources['source-apple']!;
  expect(t.materials().productions.apples!.recipe.workMs).toBe(Math.round(apple.workMs * 0.5));

  // Each resident reads only their own pace; the reference states the rule.
  const recipes = t.ok(t.ids[1], 'production.recipes', { limit: 30 });
  expect(recipes.skilledWork).toMatchObject({ version: 'skilled-work-v1' });
  const bread = (recipes.items as { id: string; yourPace: unknown }[]).find(
    (v) => v.id === 'bread',
  );
  expect(bread!.yourPace).toEqual({
    educationScore: 100,
    multiplier: 0.8333333333,
    workMsPerUnit: 90_000,
  });
  expect(reference(t.r)).toContain(
    'skilled-work-v1): x 0.5/(0.5+0.5*min(score,500)/500), so 1x at score 0, 0.5x at 500+',
  );
  t.replay();
});

test('with learning by doing too, schooling and practice multiply, floored at 0.25', () => {
  const t = town({ skilledWork: true, profile: TOWN_INTERDEPENDENT_PROFILE });
  t.bake('first');
  t.time(3_600_000);
  const done = t.bake('second');
  for (const [i, score] of [0, 100, 500].entries()) {
    const id = t.ids[i]!,
      { p, worked } = done[i]!;
    const practice = materialExpertiseMultiplier(
      MATERIAL_EXPERTISE_POLICY,
      residentMaterialExperience(t.materials(), id, p.recipe) - worked,
    );
    expect(practice).toBeLessThan(1);
    const m = round10(Math.max(0.25, schooling(score) * practice));
    expect(p.expertise).toEqual({
      version: MATERIAL_EXPERTISE_POLICY.version,
      multiplier: practice,
    });
    expect(p.skilledWork).toEqual({ version: 'skilled-work-v1', multiplier: m });
    expect(p.recipe.workMs).toBe(Math.round(108_000 * m));
    expect(worked).toBe(p.recipe.workMs);
  }
  t.replay();
});

test('a work session of any whole number of milliseconds starts and replays', () => {
  // 1001 ms is 1.001 s, and 1.001 * 1000 is 1000.9999999999999: the reservation is still exact.
  const t = town({ skilledWork: true });
  const id = t.ids[1];
  t.ok(id, 'production.create', {
    id: 'odd',
    stockId: `shed-${id}`,
    expectedRevision: t.materials().stocks[`shed-${id}`]!.revision,
    recipeId: 'bread',
    quantity: 1,
    workers: [id],
    productName: '面包',
    description: '自己做',
  });
  const p = t.materials().productions.odd!;
  const startedAt = t.r.state.world.clock.now;
  t.ok(id, 'production.start', { id: p.id, expectedRevision: p.revision, until: startedAt + 1001 });
  expect(t.r.state.world.activityTimeByAgent[id]).toMatchObject({
    startedAt,
    availableAt: startedAt + 1001,
    durationSeconds: 1.001,
  });
  t.time(2_000);
  t.replay();
});

test('with the policy off, education does not change production time', () => {
  const t = town({ skilledWork: false });
  expect(t.materials().skilledWork).toBeUndefined();
  expect(t.r.manifest.provenance).not.toHaveProperty('skilledWork');
  const done = t.bake('bread');
  expect(done.map((v) => v.p.recipe.workMs)).toEqual([108_000, 108_000, 108_000]);
  expect(done.every((v) => v.p.skilledWork === undefined)).toBe(true);
  const recipes = t.ok(t.ids[2], 'production.recipes', { limit: 30 });
  expect(recipes).not.toHaveProperty('skilledWork');
  expect(reference(t.r)).not.toContain('skilled-work');
});
