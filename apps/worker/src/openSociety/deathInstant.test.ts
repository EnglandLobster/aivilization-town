import { createSeededRandom, type SeededRandom } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { firstDeathInstant, type DeathProbe } from './deathInstant';

/**
 * The guided search must give exactly the instant halving gave (runtime.ts before it), for any
 * bodies whose health only falls: linear loss, loss that begins or speeds up within the step,
 * sudden drops (illness), several residents dying near the same millisecond, health clamped at 0,
 * and deaths at the first and last millisecond of the step.
 */

const TOLERANCE = 1e-9;

/** The search as it was: halve (alive, dead] until one millisecond remains. */
function halving(alive: number, dead: number, dies: (at: number) => boolean) {
  let probes = 0;
  while (dead - alive > 1) {
    const middle = Math.floor((alive + dead) / 2);
    probes += 1;
    if (dies(middle)) dead = middle;
    else alive = middle;
  }
  return { at: dead, probes };
}

/** A body: health at the step start, then segments of constant loss per ms and sudden drops. */
type Body = {
  readonly start: number;
  readonly segments: readonly { readonly from: number; readonly lossPerMs: number }[];
  readonly drops: readonly { readonly at: number; readonly amount: number }[];
};
/** Health after `elapsed` ms, computed from the start in one go (as each probe advances anew). */
function healthAt(body: Body, elapsed: number): number {
  let health = body.start;
  for (let i = 0; i < body.segments.length; i++) {
    const segment = body.segments[i]!;
    const until = body.segments[i + 1]?.from ?? Number.POSITIVE_INFINITY;
    if (elapsed <= segment.from) break;
    health -= (Math.min(elapsed, until) - segment.from) * segment.lossPerMs;
  }
  for (const drop of body.drops) if (elapsed >= drop.at) health -= drop.amount;
  return Math.max(0, health);
}

function randomBody(random: SeededRandom, length: number): Body {
  const style = Math.floor(random.nextFloat() * 5);
  const start = 1 + random.nextFloat() * 99;
  // Rates chosen so death falls anywhere in the step, often near its ends.
  const linear = start / (length * (0.05 + random.nextFloat() * 1.5));
  if (style === 0) return { start, segments: [{ from: 0, lossPerMs: linear }], drops: [] };
  if (style === 1)
    // Loss begins part-way (satiety runs out), then is steady.
    return {
      start,
      segments: [
        { from: 0, lossPerMs: 0 },
        { from: Math.floor(random.nextFloat() * length * 0.8), lossPerMs: linear * 2 },
      ],
      drops: [],
    };
  if (style === 2)
    // Loss speeds up twice.
    return {
      start,
      segments: [
        { from: 0, lossPerMs: linear * 0.2 },
        { from: Math.floor(length * 0.3), lossPerMs: linear * 0.7 },
        { from: Math.floor(length * 0.6), lossPerMs: linear * 3 },
      ],
      drops: [],
    };
  if (style === 3)
    // Slow loss and a sudden drop (illness) that may or may not be the end.
    return {
      start,
      segments: [{ from: 0, lossPerMs: linear * 0.5 }],
      drops: [
        { at: Math.floor(random.nextFloat() * length), amount: start * random.nextFloat() * 1.2 },
      ],
    };
  // Not dying in this step at all.
  return { start, segments: [{ from: 0, lossPerMs: linear * 0.01 }], drops: [] };
}

function scenario(bodies: readonly Body[], length: number) {
  const ids = bodies.map((_, i) => `r${i}`);
  const health = (elapsed: number) =>
    Object.fromEntries(bodies.map((body, i) => [ids[i]!, healthAt(body, elapsed)]));
  const dies = (elapsed: number) => bodies.some((body) => healthAt(body, elapsed) <= TOLERANCE);
  const probe = (elapsed: number): DeathProbe => ({ dies: dies(elapsed), health: health(elapsed) });
  return { ids, health, dies, probe, length };
}

function compare(bodies: readonly Body[], length: number, offset = 0) {
  const s = scenario(bodies, length);
  if (!s.dies(length)) return undefined;
  const expected = halving(offset, offset + length, (at) => s.dies(at - offset));
  const watched = s.ids.filter((id, i) => healthAt(bodies[i]!, length) <= TOLERANCE);
  const found = firstDeathInstant({
    alive: offset,
    aliveHealth: s.health(0),
    dead: offset + length,
    watched,
    tolerance: TOLERANCE,
    probe: (at) => s.probe(at - offset),
  });
  expect(found.at).toBe(expected.at);
  // Every probe lies strictly inside the step.
  for (const at of found.probes) expect(at > offset && at < offset + length).toBe(true);
  // A wrong guess costs at most its two probes over halving.
  expect(found.probes.length).toBeLessThanOrEqual(expected.probes + 2 * 4 + 1);
  return { found, expected };
}

describe('first death instant', () => {
  test('equals halving on seeded random bodies, alone and several at once', () => {
    const random = createSeededRandom('death-instant');
    let compared = 0;
    let guided = 0;
    let halved = 0;
    for (let trial = 0; trial < 3000; trial++) {
      const length = [2, 3, 10, 1000, 60_000, 3_600_000, 86_400_000][trial % 7]!;
      const count = 1 + (trial % 4);
      const bodies = Array.from({ length: count }, () => randomBody(random, length));
      const result = compare(bodies, length, trial * 7919);
      if (!result) continue;
      compared += 1;
      guided += result.found.probes.length;
      halved += result.expected.probes;
    }
    expect(compared).toBeGreaterThan(1500);
    expect(guided).toBeLessThan(halved);
  });

  test('linear loss is found in a few probes instead of ~26', () => {
    const length = 86_400_000;
    let guided = 0;
    let halved = 0;
    for (let i = 1; i <= 50; i++) {
      const start = 10 + i;
      const body: Body = {
        start,
        segments: [{ from: 0, lossPerMs: start / (length * (i / 51)) }],
        drops: [],
      };
      const result = compare([body], length)!;
      guided += result.found.probes.length;
      halved += result.expected.probes;
    }
    expect(guided / 50).toBeLessThanOrEqual(5);
    expect(halved / 50).toBeGreaterThan(20);
  });

  test('residents dying within a millisecond of each other: the first one counts', () => {
    const length = 3_600_000;
    for (const gap of [0, 1, 2, 3]) {
      const a: Body = { start: 50, segments: [{ from: 0, lossPerMs: 50 / 1_800_000 }], drops: [] };
      const b: Body = {
        start: 50,
        segments: [{ from: 0, lossPerMs: 50 / (1_800_000 + gap) }],
        drops: [],
      };
      const result = compare([b, a], length)!;
      expect(result.found.at).toBe(1_800_000);
    }
  });

  test('death at the first and at the last millisecond of the step', () => {
    const length = 1_000_000;
    const first: Body = { start: 1, segments: [{ from: 0, lossPerMs: 1 }], drops: [] };
    expect(compare([first], length)!.found.at).toBe(1);
    const last: Body = { start: 1, segments: [{ from: 0, lossPerMs: 1 / length }], drops: [] };
    expect(compare([last], length)!.found.at).toBe(length);
    const drop: Body = { start: 5, segments: [], drops: [{ at: length, amount: 5 }] };
    expect(compare([drop], length)!.found.at).toBe(length);
  });

  test('rates that round: health a fraction of a millisecond from the tolerance', () => {
    const length = 86_400_000;
    for (const start of [0.1, 1 / 3, 7.000000001, 99.99999999]) {
      for (const lossPerMs of [1 / 3_600_000, 1e-9 * 7, 0.1 / 86_399_999]) {
        compare([{ start, segments: [{ from: 0, lossPerMs }], drops: [] }], length);
      }
    }
  });

  test('without falling health to follow it halves, probe for probe', () => {
    const dies = (at: number) => at >= 777_777;
    const result = firstDeathInstant({
      alive: 0,
      aliveHealth: {},
      dead: 1_000_000,
      watched: ['nobody'],
      tolerance: TOLERANCE,
      probe: (at) => ({ dies: dies(at), health: {} }),
    });
    const expected = halving(0, 1_000_000, dies);
    expect(result.at).toBe(expected.at);
    expect(result.probes.length).toBe(expected.probes);
  });
});
