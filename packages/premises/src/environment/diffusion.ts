/**
 * `field-diffusion-v1`: bounded linear diffusion over place links (RFC W3 §4 D12).
 *
 * A field no longer stays only at its own place: on each day every edge moves a share of the
 * difference, scaled by the definition's coefficient and distance. The founding gate DF1 requires
 * every node's outgoing coefficient sum to stay below one, so the map is stable and diffusion only
 * redistributes a source; it never amplifies it. A whole day settled in segments equals one
 * settlement byte for byte.
 *
 * Wave 0 freezes the edges, the gate and structural validators only.
 */

export const FIELD_DIFFUSION_VERSION = 'field-diffusion-v1' as const;
export type FieldDiffusionVersion = typeof FIELD_DIFFUSION_VERSION;

export type DiffusionEdge = {
  readonly fromLocationId: string;
  readonly toLocationId: string;
  /** Share of the difference moved along this edge per settlement, in (0, 1). */
  readonly coefficient: number;
  readonly distanceM: number;
};

export type FieldDiffusionTerms = {
  readonly version: typeof FIELD_DIFFUSION_VERSION;
  readonly edges: readonly DiffusionEdge[];
  /** The definition may cap the number of hops one settlement propagates. */
  readonly maximumHops: number;
};

/** The founding audit rule id for the stability gate. */
export const FIELD_DIFFUSION_GATE = 'DF1' as const;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-field-diffusion-terms:<detail>`; DF1 must hold. */
export function assertFieldDiffusionTerms(terms: FieldDiffusionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-field-diffusion:shape');
  if (terms.version !== FIELD_DIFFUSION_VERSION) throw new Error('invalid-field-diffusion:version');
  if (!Number.isSafeInteger(terms.maximumHops) || terms.maximumHops < 1)
    throw new Error('invalid-field-diffusion:hops');
  if (!isArrayOf<DiffusionEdge>(terms.edges) || terms.edges.length === 0)
    throw new Error('invalid-field-diffusion:edges');
  const outgoing = new Map<string, number>();
  for (const edge of terms.edges) {
    if (!isName(edge.fromLocationId) || !isName(edge.toLocationId))
      throw new Error('invalid-field-diffusion:edge-identity');
    if (edge.fromLocationId === edge.toLocationId)
      throw new Error('invalid-field-diffusion:self-edge');
    if (
      typeof edge.coefficient !== 'number' ||
      !Number.isFinite(edge.coefficient) ||
      edge.coefficient <= 0 ||
      edge.coefficient >= 1
    )
      throw new Error('invalid-field-diffusion:coefficient');
    if (
      typeof edge.distanceM !== 'number' ||
      !Number.isFinite(edge.distanceM) ||
      edge.distanceM <= 0
    )
      throw new Error('invalid-field-diffusion:distance');
    outgoing.set(edge.fromLocationId, (outgoing.get(edge.fromLocationId) ?? 0) + edge.coefficient);
  }
  for (const [locationId, sum] of outgoing)
    if (sum >= 1) throw new Error(`invalid-field-diffusion:df1:${locationId}`);
}

/**
 * The diffusion state one settlement reads and writes: the field reading at every node after the
 * last settled step, the node sources of the current day and the step boundary settled through.
 */
export type FieldDiffusionState = {
  /** Integer field units (`FIELD_DIFFUSION_SCALE` per reading unit) so a step conserves exactly. */
  readonly readings: Readonly<Record<string, number>>;
  /** The committed source strength of each node at the day's first step, in the same units. */
  readonly daySources: Readonly<Record<string, number>>;
  /** The step boundary (a multiple of the step length) the state is settled through. */
  readonly settledThrough: number;
};

/** Readings are integers in millionths of a source unit; a step moves whole units only. */
export const FIELD_DIFFUSION_SCALE = 1_000_000;

/** One day is `maximumHops` steps: a settlement step propagates a field by exactly one hop. */
export function diffusionStepMs(terms: FieldDiffusionTerms, dayMs: number): number {
  if (!Number.isSafeInteger(dayMs) || dayMs <= 0) throw new Error('field-diffusion:day');
  if (dayMs % terms.maximumHops !== 0) throw new Error('field-diffusion:step-not-whole');
  return dayMs / terms.maximumHops;
}

/** Every node a terms object names, sorted (one deterministic order for every step). */
export function diffusionNodes(terms: FieldDiffusionTerms): readonly string[] {
  const nodes = new Set<string>();
  for (const edge of terms.edges) {
    nodes.add(edge.fromLocationId);
    nodes.add(edge.toLocationId);
  }
  return [...nodes].sort((left, right) => left.localeCompare(right, 'en'));
}

/**
 * One linear step: each edge moves `floor(coefficient × reading(from))` whole units from its source
 * node to its target, every edge reading the step's starting values. DF1 (outgoing sum < 1) keeps
 * every reading non-negative, and the step only moves units between nodes: the total after the step
 * equals the total before it exactly, so a source is never amplified.
 */
export function diffusionStep(
  terms: FieldDiffusionTerms,
  readings: Readonly<Record<string, number>>,
): Record<string, number> {
  const nodes = diffusionNodes(terms);
  const next: Record<string, number> = {};
  for (const node of nodes) next[node] = readings[node] ?? 0;
  for (const edge of terms.edges) {
    const moved = Math.floor(edge.coefficient * (readings[edge.fromLocationId] ?? 0));
    next[edge.fromLocationId] = next[edge.fromLocationId]! - moved;
    next[edge.toLocationId] = next[edge.toLocationId]! + moved;
  }
  return next;
}

/**
 * Settles every step boundary in `(state.settledThrough, to]`. A day's first step restarts the
 * readings from the committed sources of that day; each later step propagates one hop. The steps
 * sit on fixed boundaries, so settling a day once or in any number of segments runs the same steps
 * in the same order and gives the same bytes. `sources` is read only when a day's first step is
 * due.
 */
export function settleFieldDiffusion(input: {
  readonly terms: FieldDiffusionTerms;
  readonly state: FieldDiffusionState;
  readonly to: number;
  readonly dayMs: number;
  readonly sources: () => Readonly<Record<string, number>>;
}): { readonly state: FieldDiffusionState; readonly steps: number } {
  assertFieldDiffusionTerms(input.terms);
  const stepMs = diffusionStepMs(input.terms, input.dayMs);
  let readings: Record<string, number> = { ...input.state.readings };
  let daySources: Readonly<Record<string, number>> = input.state.daySources;
  let through = input.state.settledThrough;
  let steps = 0;
  const nodes = diffusionNodes(input.terms);
  while (through + stepMs <= input.to) {
    through += stepMs;
    const stepOfDay = Math.round((through % input.dayMs) / stepMs);
    if (stepOfDay === 1 || input.terms.maximumHops === 1) {
      const fresh = input.sources();
      daySources = Object.fromEntries(
        nodes.map((node) => [node, Math.floor((fresh[node] ?? 0) * FIELD_DIFFUSION_SCALE)]),
      );
      readings = { ...daySources };
    }
    readings = diffusionStep(input.terms, readings);
    steps += 1;
  }
  return { state: { readings, daySources, settledThrough: through }, steps };
}

/** The reading total of a state and its day's source total; diffusion keeps the first ≤ second. */
export function diffusionTotals(state: FieldDiffusionState): {
  readonly readings: number;
  readonly sources: number;
} {
  const sum = (values: Readonly<Record<string, number>>) =>
    Object.values(values).reduce((total, value) => total + value, 0);
  return { readings: sum(state.readings), sources: sum(state.daySources) };
}
