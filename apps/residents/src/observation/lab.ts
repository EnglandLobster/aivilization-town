/**
 * The experiment substrate's registration and comparison (`experiment-registration-v1`,
 * `lab-comparison-v1`). A registration is written before any run and pinned by its content digest:
 * the hypothesis, the definition and founding settings, the seeds, the simulated window, the arms
 * (a brain provider or a model endpoint), the baseline arm (zero intelligence under a budget) and
 * the primary vitals. An evidence run without one is refused (`lab run`). The comparison states
 * every vital of every arm as its difference from the baseline arm across the same seeds, with a
 * 95% interval; a vital that any seed of either arm could not measure is `no-data`.
 *
 * Nothing here is model-specific: a model arm names its endpoint and model by environment variable,
 * so the registration fixes what is compared and the operator supplies the endpoint at run time.
 */
import { createHash } from 'node:crypto';
import { isBrainKind, type BrainKind } from '../brains';
import { SCORECARD_VITALS_V2, type Scorecard } from './scorecard';

export const EXPERIMENT_REGISTRATION_VERSION = 'experiment-registration-v1';
export const LAB_COMPARISON_VERSION = 'lab-comparison-v1';

export type LabArm = {
  readonly name: string;
  /** A brain provider (no model), or a model reached through the agent driver. */
  readonly brain?: BrainKind;
  readonly model?: {
    /** Environment variables holding the endpoint, the model name and (optionally) the key. */
    readonly endpointEnv: string;
    readonly modelEnv: string;
    /** Absent: AIVILIZATION_LLM_API_KEY. */
    readonly keyEnv?: string;
  };
  /** Founding flags this arm adds to the registration's (`--schedule-order`, `--definition`, …). */
  readonly founding?: Readonly<Record<string, string | boolean>>;
  /** Acts per wake for a brain arm (`--brain-steps`): a mean, or a JSON histogram. */
  readonly brainSteps?: string;
  /** Driver settings for this arm's runs (`AIVILIZATION_RESIDENT_*` only, e.g. the prompt policy). */
  readonly env?: Readonly<Record<string, string>>;
  /** Outside windfalls this arm receives (counterfactual-lab-v1), in addition to the registration's. */
  readonly interventions?: readonly LabIntervention[];
};

/** A windfall paid at a simulated hour to a seeded share of the living residents. */
export type LabIntervention = {
  readonly atHours: number;
  readonly share: number;
  readonly amount: number;
};

export type ExperimentRegistration = {
  readonly version: typeof EXPERIMENT_REGISTRATION_VERSION;
  readonly id: string;
  readonly hypothesis: string;
  /** Profile and count of every arm's town (`init --profile P --count N`). */
  readonly town: { readonly profile: string; readonly count: number };
  /** Founding flags shared by every arm. */
  readonly founding?: Readonly<Record<string, string | boolean>>;
  /** Paired seeds: every arm runs every seed (`init --seed`, and the brain seed). */
  readonly seeds: readonly string[];
  readonly simulatedHours: number;
  readonly concurrency: number;
  readonly baseline: string;
  readonly arms: readonly LabArm[];
  /** Vitals the hypothesis is about (reported first; the rest are secondary). */
  readonly primary: readonly string[];
  readonly stopRule: string;
  /** What would count against the hypothesis, written before the run. */
  readonly falsifiedIf: string;
  /** Windfalls every arm receives at the same hours (E10). */
  readonly interventions?: readonly LabIntervention[];
};

const fail = (field: string): never => {
  throw new Error(`invalid-registration:${field}`);
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, field: string, max = 2_000): string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : fail(field);
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/u;
const interventionsOf = (value: unknown, field: string, hours: number) => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return fail(field);
  return value.map((entry, index): LabIntervention => {
    if (
      !isRecord(entry) ||
      typeof entry.atHours !== 'number' ||
      !(entry.atHours > 0 && entry.atHours < hours) ||
      typeof entry.share !== 'number' ||
      !(entry.share > 0 && entry.share < 1) ||
      typeof entry.amount !== 'number' ||
      !(entry.amount > 0)
    )
      return fail(`${field}[${index}]`);
    return { atHours: entry.atHours, share: entry.share, amount: entry.amount };
  });
};
const flags = (value: unknown, field: string) => {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return fail(field);
  for (const [key, flag] of Object.entries(value))
    if (!/^[a-z][a-z0-9-]*$/u.test(key) || (typeof flag !== 'string' && typeof flag !== 'boolean'))
      fail(`${field}.${key}`);
  return value as Record<string, string | boolean>;
};

export function parseRegistration(value: unknown): ExperimentRegistration {
  if (!isRecord(value) || value.version !== EXPERIMENT_REGISTRATION_VERSION) return fail('version');
  const known = new Set([
    'version',
    'id',
    'hypothesis',
    'town',
    'founding',
    'seeds',
    'simulatedHours',
    'concurrency',
    'baseline',
    'arms',
    'primary',
    'stopRule',
    'falsifiedIf',
    'interventions',
  ]);
  for (const key of Object.keys(value)) if (!known.has(key)) fail(`unknown:${key}`);
  const id = text(value.id, 'id', 80);
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/u.test(id)) fail('id');
  const town = value.town;
  if (!isRecord(town) || typeof town.profile !== 'string' || !Number.isSafeInteger(town.count))
    fail('town');
  const seeds = value.seeds;
  if (
    !Array.isArray(seeds) ||
    seeds.length === 0 ||
    seeds.length > 50 ||
    !seeds.every((seed) => typeof seed === 'string' && NAME.test(seed)) ||
    new Set(seeds).size !== seeds.length
  )
    fail('seeds');
  const hours = value.simulatedHours;
  if (typeof hours !== 'number' || !(hours > 0) || hours > 24 * 365) fail('simulatedHours');
  const concurrency = value.concurrency;
  if (
    !Number.isSafeInteger(concurrency) ||
    (concurrency as number) < 1 ||
    (concurrency as number) > 64
  )
    fail('concurrency');
  const arms = value.arms;
  if (!Array.isArray(arms) || arms.length === 0) fail('arms');
  const names = new Set<string>();
  const parsedArms = (arms as unknown[]).map((arm, index): LabArm => {
    if (!isRecord(arm)) return fail(`arms[${index}]`);
    const name = text(arm.name, `arms[${index}].name`, 40);
    if (!NAME.test(name) || names.has(name)) fail(`arms[${index}].name`);
    names.add(name);
    const hasBrain = arm.brain !== undefined;
    const hasModel = arm.model !== undefined;
    if (hasBrain === hasModel) fail(`arms[${index}]:brain-or-model`);
    if (hasBrain && !isBrainKind(arm.brain)) fail(`arms[${index}].brain`);
    const model = arm.model as Record<string, unknown> | undefined;
    if (
      hasModel &&
      (!isRecord(model) ||
        typeof model.endpointEnv !== 'string' ||
        typeof model.modelEnv !== 'string' ||
        (model.keyEnv !== undefined && typeof model.keyEnv !== 'string'))
    )
      fail(`arms[${index}].model`);
    const founding = flags(arm.founding, `arms[${index}].founding`);
    const env = arm.env;
    if (
      env !== undefined &&
      (!isRecord(env) ||
        !Object.entries(env).every(
          ([key, setting]) =>
            /^AIVILIZATION_RESIDENT_[A-Z_]+$/u.test(key) && typeof setting === 'string',
        ))
    )
      fail(`arms[${index}].env`);
    const interventions = interventionsOf(
      arm.interventions,
      `arms[${index}].interventions`,
      Number(value.simulatedHours),
    );
    return {
      name,
      ...(hasBrain ? { brain: arm.brain as BrainKind } : {}),
      ...(hasModel
        ? {
            model: {
              endpointEnv: String(model!.endpointEnv),
              modelEnv: String(model!.modelEnv),
              ...(typeof model!.keyEnv === 'string' ? { keyEnv: model!.keyEnv } : {}),
            },
          }
        : {}),
      ...(founding === undefined ? {} : { founding }),
      ...(typeof arm.brainSteps === 'string' ? { brainSteps: arm.brainSteps } : {}),
      ...(interventions === undefined ? {} : { interventions }),
      ...(env === undefined ? {} : { env: env as Record<string, string> }),
    };
  });
  const baseline = text(value.baseline, 'baseline', 40);
  if (!names.has(baseline)) fail('baseline');
  const vitals = new Set(SCORECARD_VITALS_V2.map((row) => row.id));
  const primary = value.primary;
  if (
    !Array.isArray(primary) ||
    primary.length === 0 ||
    !primary.every((id) => typeof id === 'string' && vitals.has(id))
  )
    fail('primary');
  const founding = flags(value.founding, 'founding');
  const interventions = interventionsOf(value.interventions, 'interventions', hours as number);
  return {
    version: EXPERIMENT_REGISTRATION_VERSION,
    id,
    hypothesis: text(value.hypothesis, 'hypothesis'),
    town: {
      profile: String((town as Record<string, unknown>).profile),
      count: Number((town as Record<string, unknown>).count),
    },
    ...(founding === undefined ? {} : { founding }),
    seeds: seeds as string[],
    simulatedHours: hours as number,
    concurrency: concurrency as number,
    baseline,
    arms: parsedArms,
    primary: primary as string[],
    stopRule: text(value.stopRule, 'stopRule'),
    falsifiedIf: text(value.falsifiedIf, 'falsifiedIf'),
    ...(interventions === undefined ? {} : { interventions }),
  };
}

/** The registration's content digest (canonical key order). */
export function registrationDigest(registration: ExperimentRegistration): string {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : isRecord(input)
        ? Object.fromEntries(
            Object.keys(input)
              .sort()
              .map((key) => [key, canonical(input[key])]),
          )
        : input;
  return createHash('sha256')
    .update(JSON.stringify(canonical(registration)))
    .digest('hex');
}

/** Two-sided 97.5% Student t quantiles for 1..30 degrees of freedom (then 1.96). */
const T975 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
];
const tQuantile = (df: number) => (df < 1 ? Infinity : (T975[Math.min(df, 30) - 1] ?? 1.96));
const round = (value: number) => Math.round(value * 10_000) / 10_000;
const average = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const variance = (values: readonly number[]) => {
  const m = average(values);
  return values.length < 2
    ? 0
    : values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1);
};

export type LabComparisonRow = {
  readonly vital: string;
  readonly primary: boolean;
  readonly arm: string;
  readonly verdict: 'measured' | 'no-data';
  readonly seeds: number;
  readonly mean: number | null;
  readonly baselineMean: number | null;
  /** Paired difference arm − baseline over the shared seeds, with its 95% t interval. */
  readonly delta: number | null;
  readonly interval: readonly [number, number] | null;
};

export type LabComparison = {
  readonly version: typeof LAB_COMPARISON_VERSION;
  readonly registration: string;
  readonly baseline: string;
  /** Runs whose invariants did not all pass are void and left out (listed here). */
  readonly void: readonly {
    readonly arm: string;
    readonly seed: string;
    readonly failed: readonly string[];
  }[];
  readonly rows: readonly LabComparisonRow[];
};

/**
 * Every arm's vitals against the baseline, paired by seed. A pair counts only when both runs
 * measured the vital; with fewer than one pair the row is `no-data`.
 */
export function compareArms(
  registration: ExperimentRegistration,
  cards: ReadonlyMap<string, ReadonlyMap<string, Scorecard>>,
): LabComparison {
  const voided: { arm: string; seed: string; failed: string[] }[] = [];
  const valid = new Map<string, Map<string, Scorecard>>();
  for (const [arm, bySeed] of cards) {
    const kept = new Map<string, Scorecard>();
    for (const [seed, card] of bySeed) {
      const failed = card.invariants.filter((row) => row.verdict === 'fail').map((row) => row.id);
      if (failed.length > 0) voided.push({ arm, seed, failed });
      else kept.set(seed, card);
    }
    valid.set(arm, kept);
  }
  const value = (card: Scorecard | undefined, vital: string) => {
    const row = card?.vitals.find((entry) => entry.id === vital);
    return row === undefined || row.verdict === 'no-data' ? null : row.value;
  };
  const baseline = valid.get(registration.baseline) ?? new Map<string, Scorecard>();
  const rows: LabComparisonRow[] = [];
  const order = [
    ...registration.primary,
    ...SCORECARD_VITALS_V2.map((row) => row.id).filter((id) => !registration.primary.includes(id)),
  ];
  for (const vital of order)
    for (const arm of registration.arms) {
      const own = valid.get(arm.name) ?? new Map<string, Scorecard>();
      const pairs: [number, number][] = [];
      const mine: number[] = [];
      const theirs: number[] = [];
      for (const seed of registration.seeds) {
        const a = value(own.get(seed), vital);
        const b = value(baseline.get(seed), vital);
        if (a !== null) mine.push(a);
        if (b !== null) theirs.push(b);
        if (a !== null && b !== null) pairs.push([a, b]);
      }
      const differences = pairs.map(([a, b]) => a - b);
      const delta = differences.length === 0 ? null : average(differences);
      const half =
        differences.length < 2
          ? null
          : tQuantile(differences.length - 1) *
            Math.sqrt(variance(differences) / differences.length);
      rows.push({
        vital,
        primary: registration.primary.includes(vital),
        arm: arm.name,
        verdict: mine.length === 0 ? 'no-data' : 'measured',
        seeds: mine.length,
        mean: mine.length === 0 ? null : round(average(mine)),
        baselineMean: theirs.length === 0 ? null : round(average(theirs)),
        delta: delta === null ? null : round(delta),
        interval:
          delta === null || half === null ? null : [round(delta - half), round(delta + half)],
      });
    }
  return {
    version: LAB_COMPARISON_VERSION,
    registration: registrationDigest(registration),
    baseline: registration.baseline,
    void: voided,
    rows,
  };
}
