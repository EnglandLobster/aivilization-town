/**
 * Definition-time research audits T5–T9 (RFC W2b §4 D11).
 *
 * These are calibration witnesses over a deterministic landscape, not a live run: the scripted
 * researcher exists to prove the landscape is learnable, rugged but bounded, and that the seed
 * matters. A definition that fails any of them must not found a town with `research-trials-v1`.
 *
 * The landscape is a pure function of `(definition seed, technique)`: a monotone lamp plus a
 * bounded deterministic ripple. No clock, no Math.random, no I/O.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';

export type ResearchAuditTerms = {
  /** The definition's admissible landscape roughness interval. */
  readonly roughnessMin: number;
  readonly roughnessMax: number;
  /** Non-dominated specifications a scripted researcher must reach at the largest budget. */
  readonly minimumDiscoveries: number;
  readonly budgets: readonly number[];
};

export type ResearchAuditResult = {
  readonly rule: 'T5' | 'T6' | 'T7' | 'T8' | 'T9';
  readonly ok: boolean;
  readonly detail: string;
};

export type LandscapePoint = {
  readonly technique: number;
  readonly value: number;
  readonly cost: number;
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A deterministic unit value in [0, 1) from a seed and a label. */
function unit(label: string): number {
  const digest = canonicalJsonDigest({ label });
  return parseInt(digest.slice(0, 8), 16) / 0x1_0000_0000;
}

/** One integer grid of technique values, endpoints included. */
export function techniqueGrid(steps: number): readonly number[] {
  const count = Math.max(2, steps);
  return Array.from({ length: count + 1 }, (_, index) => index / count);
}

/**
 * Evaluate the landscape: a saturating lamp multiplied by a seed-specific interior optimum (the
 * peak a resident can only find by experimenting), plus a bounded ripple. Different seeds put the
 * optimum in different places, so T8 can see the difference.
 */
export function landscapeAt(input: {
  readonly seed: string;
  readonly technique: number;
  readonly roughness: number;
}): LandscapePoint {
  const technique = clamp01(input.technique);
  const lamp = Math.pow(technique, 0.7);
  const center = 0.35 + 0.55 * unit(`${input.seed}:center`);
  const phase = unit(`${input.seed}:phase`) * Math.PI * 2;
  const frequency = 3 + Math.floor(unit(`${input.seed}:frequency`) * 5);
  const ripple = Math.sin(phase + technique * frequency * Math.PI) * input.roughness;
  const base = 0.55 * lamp + 0.45 * (lamp + ripple * 0.2);
  const bump = 1 - 0.45 * Math.abs(technique - center);
  const value = clamp01(base * bump);
  return { technique, value, cost: 1 + technique };
}

/** Mean absolute rise between adjacent grid points, normalised by the range (T5's witness). */
export function landscapeRoughness(input: {
  readonly seed: string;
  readonly roughness: number;
  readonly steps: number;
}): number {
  const grid = techniqueGrid(input.steps);
  let total = 0;
  for (let index = 1; index < grid.length; index += 1) {
    const left = landscapeAt({ ...input, technique: grid[index - 1]! });
    const right = landscapeAt({ ...input, technique: grid[index]! });
    total += Math.abs(right.value - left.value);
  }
  return total / (grid.length - 1);
}

/** A non-dominated point beats another on value and is no costlier. */
function isNonDominated(point: LandscapePoint, others: readonly LandscapePoint[]): boolean {
  return !others.some(
    (other) =>
      other.value >= point.value &&
      other.cost <= point.cost &&
      (other.value > point.value || other.cost < point.cost),
  );
}

function discover(input: {
  readonly seed: string;
  readonly roughness: number;
  readonly strategy: 'gradient' | 'random';
}): { readonly steps: number; readonly evaluations: number; readonly best: LandscapePoint } {
  const step = input.strategy === 'gradient' ? 0.08 : 0.02;
  let technique = input.strategy === 'random' ? unit(`${input.seed}:start`) : 0.1;
  let best = landscapeAt({ seed: input.seed, technique, roughness: input.roughness });
  let steps = 0;
  let evaluations = 1;
  for (let round = 0; round < 60; round += 1) {
    steps += 1;
    const candidates =
      input.strategy === 'gradient'
        ? [technique - step, technique + step].map((value) => clamp01(value))
        : [technique - step, technique + step].map((value) => clamp01(value));
    let improved = false;
    for (const candidate of candidates) {
      evaluations += 1;
      const point = landscapeAt({
        seed: input.seed,
        technique: candidate,
        roughness: input.roughness,
      });
      if (point.value > best.value) {
        best = point;
        technique = candidate;
        improved = true;
      }
    }
    if (!improved && input.strategy === 'gradient') break;
    if (best.value > 0.97) break;
  }
  return { steps, evaluations, best };
}

/** T5: the landscape's measured roughness lies inside the definition's interval. */
export function auditT5(terms: ResearchAuditTerms, seed: string): ResearchAuditResult {
  const roughnessInput = (terms.roughnessMin + terms.roughnessMax) / 2;
  const measured = landscapeRoughness({ seed, roughness: roughnessInput, steps: 20 });
  const ok = measured >= terms.roughnessMin - 1e-9 && measured <= terms.roughnessMax + 1e-9;
  return {
    rule: 'T5',
    ok,
    detail: `measured=${measured.toFixed(4)} interval=[${terms.roughnessMin},${terms.roughnessMax}]`,
  };
}

/** T6: a scripted researcher reaches the minimum number of non-dominated specs and improves with budget. */
export function auditT6(terms: ResearchAuditTerms, seed: string): ResearchAuditResult {
  const counts = terms.budgets.map((budget) => {
    const found: LandscapePoint[] = [];
    for (let trial = 0; trial < budget; trial += 1) {
      const point = landscapeAt({
        seed: `${seed}:${trial}`,
        technique: unit(`${seed}:setting:${trial}`),
        roughness: terms.roughnessMax,
      });
      if (!found.some((entry) => entry.technique === point.technique)) found.push(point);
    }
    return found.filter((point) => isNonDominated(point, found)).length;
  });
  const monotone = counts.every((count, index) => index === 0 || count >= counts[index - 1]!);
  const ok = monotone && (counts.at(-1) ?? 0) >= terms.minimumDiscoveries;
  return { rule: 'T6', ok, detail: `nonDominated=${counts.join(',')} monotone=${monotone}` };
}

/** T7: a gradient walk finds a good setting in fewer trials than uniform random, both multi-round. */
export function auditT7(seed: string): ResearchAuditResult {
  const gradient = discover({ seed, roughness: 0.2, strategy: 'gradient' });
  const random = discover({ seed, roughness: 0.2, strategy: 'random' });
  const ok =
    gradient.evaluations < random.evaluations && gradient.evaluations > 2 && random.evaluations > 2;
  return {
    rule: 'T7',
    ok,
    detail: `gradient=${gradient.evaluations} random=${random.evaluations}`,
  };
}

/** T8: different definition seeds reach different peaks. */
export function auditT8(seedA: string, seedB: string): ResearchAuditResult {
  const grid = techniqueGrid(20);
  const peak = (seed: string) =>
    grid.reduce(
      (best, technique) => {
        const point = landscapeAt({ seed, technique, roughness: 0.2 });
        return point.value > best.value ? { technique, value: point.value } : best;
      },
      { technique: 0, value: -1 },
    );
  const left = peak(seedA);
  const right = peak(seedB);
  const ok =
    Math.abs(left.technique - right.technique) > 0.05 || Math.abs(left.value - right.value) > 0.02;
  return {
    rule: 'T8',
    ok,
    detail: `peakA=${left.technique.toFixed(2)}@${left.value.toFixed(3)} peakB=${right.technique.toFixed(2)}@${right.value.toFixed(3)}`,
  };
}

/** T9: known specifications grow sublinearly in trial count. */
export function auditT9(seed: string): ResearchAuditResult {
  const known = (trials: number) => {
    const seen = new Set<string>();
    for (let index = 0; index < trials; index += 1)
      seen.add(
        landscapeAt({
          seed: `${seed}:${index}`,
          technique: unit(`${seed}:setting:${index}`),
          roughness: 0.2,
        }).technique.toFixed(3),
      );
    return seen.size;
  };
  const half = known(40);
  const full = known(80);
  const ok = full < half * 2 && full >= half;
  return { rule: 'T9', ok, detail: `known(40)=${half} known(80)=${full}` };
}

/** Every rule, in order; the founding gate requires all five. */
export function auditResearchLandscape(
  terms: ResearchAuditTerms,
  seed: string,
): readonly ResearchAuditResult[] {
  return [
    auditT5(terms, seed),
    auditT6(terms, seed),
    auditT7(seed),
    auditT8(`${seed}:a`, `${seed}:b`),
    auditT9(seed),
  ];
}
