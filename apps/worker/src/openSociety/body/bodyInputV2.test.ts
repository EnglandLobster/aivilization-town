/**
 * `body-input-v2` (RFC W5 §7.3) against the 35 body plans and previews the Harness v2 soak
 * residents wrote and the strict W4 input layer refused (`specs/data/w5-body/`). With the key off
 * every refusal is the one W4 gave; with it on at most 4 are refused for their shape, and no term
 * the resident did not write is filled in: no fare, no stock, no place, no time, no leg bound.
 * Script evidence (real model-written inputs, replayed without a model).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { residentIds } from '../residentIdentity';

type Sample = {
  readonly sample: number;
  readonly actorId: string;
  readonly capability: 'body.plan' | 'body.preview';
  readonly simulationTime: number;
  readonly arguments: Record<string, unknown>;
  readonly w4: { readonly reason: string };
  readonly class: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6';
};
const corpus = JSON.parse(
  readFileSync(
    new URL('../../../../../specs/data/w5-body/item27-body-refusals.json', import.meta.url),
    'utf8',
  ),
) as { readonly samples: readonly Sample[] };
const SHAPE = new Set(['body-intent-incomplete', 'body-intent-invalid']);

type Town = { readonly runtime: OpenSocietyRuntime; readonly root: string; ids: string[] };
const towns: Town[] = [];
function town(bodyInputV2: boolean): Town {
  const root = mkdtempSync(join(tmpdir(), `body-input-${bodyInputV2 ? 'v2' : 'w4'}-`));
  // The soak town's definition and body terms: metro-v4 with the life layer (maxLegs 12, walking
  // legs up to an hour, shorthand legs), at its smallest published size.
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({
      profile: 'metro-v4',
      count: 500,
      simulationId: 'body-input-v2-corpus',
      ...townV2LifeFeatures(1),
      publicRegistries: true,
      marketStreet: true,
      ...(bodyInputV2 ? { bodyInputV2: true } : {}),
    }),
  );
  const made = { runtime, root, ids: residentIds(runtime.state) };
  towns.push(made);
  return made;
}
afterAll(() => {
  for (const { runtime, root } of towns.splice(0)) {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

let request = 0;
/** One call in its own opportunity, as a resident's turn makes it. */
function call(t: Town, actorId: string, name: string, args: Record<string, unknown>) {
  t.runtime.beginTurn(actorId);
  const result = t.runtime.invoke(actorId, { name, arguments: args, requestId: `r-${++request}` });
  t.runtime.finishTurn(actorId, { summary: 'replayed' });
  return result;
}
/** Each sample as a preview (the same validator as a plan, and it commits no intent). */
function replay(t: Town): Map<number, { reason: string; data: Record<string, unknown> }> {
  const { runtime } = t;
  const actors = [...new Set(corpus.samples.map((s) => s.actorId))].sort();
  const outcomes = new Map<number, { reason: string; data: Record<string, unknown> }>();
  for (const s of corpus.samples) {
    while (runtime.state.world.clock.now < s.simulationTime)
      runtime.advanceTime(
        Math.min(3_600_000, s.simulationTime - runtime.state.world.clock.now),
        `advance-${++request}`,
      );
    const actor = t.ids[actors.indexOf(s.actorId)]!;
    const result = call(t, actor, 'body.preview', s.arguments);
    const data = (result.data ?? {}) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    outcomes.set(s.sample, {
      reason: data.valid === false ? String(data.reason) : 'valid',
      data: (data.valid === false ? data.facts : data) as Record<string, unknown>,
    });
  }
  return outcomes;
}

describe('body-input-v2 on the Item 27 corpus', () => {
  let strict: ReturnType<typeof replay>;
  let tolerant: ReturnType<typeof replay>;
  beforeAll(() => {
    strict = replay(town(false));
    tolerant = replay(town(true));
    // Two 500-resident metro towns replayed through simulated days: about 11 s locally, but over
    // 60 s under CI coverage instrumentation (67.9 s on run 48995781024).
  }, 240_000);

  test('the corpus is the 35 refusals: 33 by shape, 2 by a drifted id', () => {
    expect(corpus.samples).toHaveLength(35);
    expect(corpus.samples.filter((s) => SHAPE.has(s.w4.reason))).toHaveLength(33);
    expect(corpus.samples.filter((s) => s.w4.reason === 'state-drifted')).toHaveLength(2);
  });

  test('key off: every sample is refused exactly as W4 refused it', () => {
    for (const s of corpus.samples)
      expect([s.sample, strict.get(s.sample)!.reason]).toEqual([s.sample, s.w4.reason]);
  });

  test('key on: at most 4 shape refusals, each carrying what fixes it', () => {
    const shape = corpus.samples.filter((s) => SHAPE.has(tolerant.get(s.sample)!.reason));
    expect(shape.map((s) => s.sample)).toEqual([1, 17, 24, 35]);
    // R4: the leg bound holds; the refusal says where to split.
    expect(tolerant.get(1)!.data).toMatchObject({ legs: 14, maxLegs: 12, splitAt: 12 });
    // A bare {commodity, quantity} names no kind: never guessed, the fitting kinds are listed.
    expect(tolerant.get(17)!.data.candidates).toEqual({
      'legs[2].kind': ['buy-outside', 'eat', 'fetch', 'give', 'sell-outside', 'stash'],
    });
    // "transit" names the mode but not the fare: the consent to pay is never filled in.
    expect(tolerant.get(24)!.data).toMatchObject({ missing: ['legs[0].travel.maxFare'] });
    expect(tolerant.get(24)!.data.corrected).toMatchObject({
      legs: [{ kind: 'go', to: 'cbd-001', travel: { mode: 'transit', ifUnavailable: 'stop' } }],
    });
  });

  test('key on: the rest pass the shape check or fail on the world, with candidates', () => {
    for (const s of corpus.samples) {
      const outcome = tolerant.get(s.sample)!;
      if (SHAPE.has(outcome.reason)) continue;
      expect(['valid', 'state-drifted']).toContain(outcome.reason);
      // A drifted source id is answered with the real one as a candidate, never bound to it.
      if (outcome.reason === 'state-drifted')
        expect(outcome.data).toMatchObject({
          missing: true,
          sourceId: 'county-v2-g17-metro-city',
          candidates: ['source-county-v2-g17-metro-city'],
        });
    }
    // Every rewrite is listed in the receipt (N5).
    expect(tolerant.get(13)!.data.normalized).toEqual([
      'legs[0].travel: "auto" → {"mode":"auto","maxFare":0,"ifUnavailable":"walk","walkUpToMinutes":60}',
      'legs[2].travel: "auto" → {"mode":"auto","maxFare":0,"ifUnavailable":"walk","walkUpToMinutes":60}',
    ]);
    expect(tolerant.get(4)!.data.normalized).toContain(
      'legs[0].type: "buy-outside" → kind "buy-outside"',
    );
  });
});

describe('body-input-v2 changes shape, never a law', () => {
  const advanceUntil = (t: Town, done: () => boolean, untilMs: number) => {
    while (!done() && t.runtime.state.world.clock.now < untilMs)
      t.runtime.advanceTime(900_000, `advance-${++request}`);
  };

  test('a fetch after a gather takes the gathered stock, and only what was gathered', () => {
    const t = town(true);
    const [first, second] = t.ids as [string, string];
    const intent = corpus.samples.find((s) => s.sample === 18)!.arguments;
    // As written: 9,000 s at 809 s a tonne earns 11 tonnes, so fetching 12 stops out of stock.
    const plan = (actorId: string, args: Record<string, unknown>) =>
      call(t, actorId, 'body.plan', { ...args, validUntil: 'Day 1 · 12:00' });
    const written = plan(first, intent);
    expect(written.ok).toBe(true);
    expect((written.data as { normalized?: string[] }).normalized).toEqual([
      'legs[2].stockId: (missing) → the stock legs[1] opens at cbd-001 (resolved when this leg runs)',
    ]);
    const legs = intent.legs as Record<string, unknown>[];
    const eleven = legs.map((leg, index) => (index === 2 ? { ...leg, quantity: 11 } : leg));
    expect(plan(second, { ...intent, legs: eleven }).ok).toBe(true);
    const status = (actorId: string) => t.runtime.state.residents[actorId]!.body!.intent!;
    advanceUntil(
      t,
      () => status(first).status !== 'active' && status(second).leg > 2,
      12 * 3_600_000,
    );
    expect(status(first)).toMatchObject({
      status: 'stopped',
      leg: 2,
      stop: { reason: 'out-of-stock', facts: { requested: 12, stockFromLeg: 1 } },
    });
    expect(status(second).leg).toBeGreaterThan(2);
    expect(t.runtime.state.world.agents[second]!.inventory['砂石']).toBe(11);
  }, 60_000);

  test('auto never pays, and the intent bounds still hold', () => {
    const t = town(true);
    const actor = t.ids[2]!;
    const preview = (legs: unknown[]) =>
      call(t, actor, 'body.preview', { note: 'n', validUntil: 'Day 1 · 23:00', legs })
        .data as Record<string, unknown>;
    // `true` is auto: no fare (maxFare 0) and the town's walking bound, nothing more.
    expect(preview([{ to: 'cbd-001', travel: true }]).normalized).toEqual([
      'legs[0]: field travel → kind "go"',
      'legs[0].travel: true → {"mode":"auto","maxFare":0,"ifUnavailable":"walk","walkUpToMinutes":60}',
    ]);
    // Shape is normalized, the law is not: the intent lifetime bound still refuses a plan that
    // would run for three days, whatever shape its legs were written in.
    const late = call(t, actor, 'body.preview', {
      note: 'n',
      validUntil: 'Day 4 · 00:00',
      legs: [{ to: 'cbd-001', travel: 'walk' }],
    }).data;
    expect(late).toMatchObject({
      valid: false,
      reason: 'body-intent-invalid',
      facts: { maxLifetimeMs: 172_800_000 },
    });
  });
});
