/**
 * `experiment-scorecard-v1`: regularities of real economies and societies, each stated with its
 * thresholds before any run is scored (the laws are a frozen, content-addressed table; a change is a
 * new version), and a mechanism-use table. Read side only: committed facts, the journal's own
 * records and the driver traces; nothing here reaches a resident, a tool or a rule.
 *
 * A law whose mechanism nobody used, or whose sample is below its minimum, is `no-data`: never a
 * pass and never a fail. The no-data rows are the map of what was built and not used.
 *
 * Thresholds are repository choices made before scoring (evidence level: a pre-registered check,
 * not a calibration); they are not targets for residents and appear in no prompt.
 */
import { createHash } from 'node:crypto';
import type {
  ObservationFactsV2Result,
  VitalityWealthPoint,
} from '@aivilization/worker/observation';
import type { ToolDiagnosticsReport } from './toolDiagnostics';

export const SCORECARD_VERSION = 'experiment-scorecard-v1';

export type Verdict = 'pass' | 'partial' | 'fail' | 'no-data';

/** A law as registered: what it claims, how it is measured, and its verdict bands. */
export type ScorecardLaw = {
  readonly id: string;
  readonly claim: string;
  readonly measure: string;
  readonly minimumSample: number;
  readonly pass: string;
  readonly partial: string;
};

/** The registered laws, frozen for `experiment-scorecard-v1`. */
export const SCORECARD_LAWS_V1: readonly ScorecardLaw[] = [
  {
    id: 'boundary-flows-classified',
    claim: 'Every money flow across the town boundary has a named category (no leakage).',
    measure: 'unclassified boundary-flow amount / all boundary-flow amount',
    minimumSample: 1,
    pass: '≤ 0.001',
    partial: '≤ 0.01',
  },
  {
    id: 'wealth-inequality',
    claim: 'Net worth is unequal, as in every market society, but not all held by one person.',
    measure: 'Gini of resident net worth at the end of the window',
    minimumSample: 10,
    pass: '0.30 ≤ G ≤ 0.85',
    partial: '0.15 ≤ G < 0.30 or 0.85 < G ≤ 0.95',
  },
  {
    id: 'daily-rhythm',
    claim: 'People move and talk more by day than by night.',
    measure: 'events per hour 22:00–06:00 / events per hour 08:00–20:00 (arrivals and speech)',
    minimumSample: 20,
    pass: '< 0.5',
    partial: '< 1.0',
  },
  {
    id: 'price-dispersion',
    claim:
      'The same good sells at more than one price inside town (the law of one price is loose).',
    measure:
      'share of goods with ≥ 5 inside-town trades whose unit-price coefficient of variation > 0.02',
    minimumSample: 1,
    pass: '≥ 0.5',
    partial: '> 0',
  },
  {
    id: 'windfall-spending',
    claim: 'People who receive a windfall spend part of it, not none and not more than all.',
    measure:
      '(mean resident purchases treated − control after an intervention) / amount, over the window',
    minimumSample: 1,
    pass: '0.05 ≤ MPC ≤ 0.90',
    partial: '0 < MPC < 0.05',
  },
  {
    id: 'conversation-reciprocity',
    claim: 'Talk is two-way: people spoken to answer within a day.',
    measure:
      'share of speaker→listener pairs (face to face or message) answered listener→speaker within 24 simulated hours',
    minimumSample: 5,
    pass: '≥ 0.30',
    partial: '≥ 0.10',
  },
  {
    id: 'appointments-kept',
    claim: 'An agreed meeting usually happens.',
    measure: 'attendances / (attendances + absences) over agreed appointments',
    minimumSample: 1,
    pass: '≥ 0.50',
    partial: '≥ 0.25',
  },
];

export const scorecardLawsDigest = (laws: readonly ScorecardLaw[] = SCORECARD_LAWS_V1) =>
  createHash('sha256').update(JSON.stringify(laws)).digest('hex');

type ObservationFact = ObservationFactsV2Result['stream']['facts'][number];

export type ScorecardInput = {
  readonly facts: readonly ObservationFact[];
  readonly wealthEnd: readonly VitalityWealthPoint[];
  readonly dayLengthMs: number;
  readonly windowEnd: number;
  /** Interventions recorded in the journal (`experiment.intervention`). */
  readonly interventions: readonly {
    readonly at: number;
    readonly amount: number;
    readonly treated: readonly string[];
    readonly control: readonly string[];
  }[];
  /** Attendance facts of agreed appointments (appointments-v1). */
  readonly appointments: { readonly attended: number; readonly missed: number };
  /** Operations this town enabled and the per-key tool diagnostics. */
  readonly enabledOperations: readonly string[];
  readonly diagnostics: ToolDiagnosticsReport;
};

export type LawResult = ScorecardLaw & {
  readonly verdict: Verdict;
  readonly value: number | null;
  readonly sample: number;
};

export type Scorecard = {
  readonly version: typeof SCORECARD_VERSION;
  readonly lawsDigest: string;
  readonly laws: readonly LawResult[];
  readonly summary: Readonly<Record<Verdict, number>>;
  readonly mechanisms: {
    readonly enabled: number;
    readonly used: number;
    readonly rows: readonly {
      readonly operation: string;
      readonly calls: number;
      readonly ok: number;
      readonly verdict: 'used' | 'no-data';
    }[];
  };
};

const round = (value: number) => Math.round(value * 10_000) / 10_000;

export function gini(values: readonly number[]): number {
  const sorted = values.map((value) => Math.max(0, value)).sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  if (sorted.length === 0 || total === 0) return 0;
  let weighted = 0;
  sorted.forEach((value, index) => (weighted += (index + 1) * value));
  return (2 * weighted) / (sorted.length * total) - (sorted.length + 1) / sorted.length;
}

type Measured = { readonly value: number | null; readonly sample: number };
type Band = (value: number) => Verdict;

function measures(input: ScorecardInput): Readonly<Record<string, [Measured, Band]>> {
  const flows = input.facts.filter((fact) => fact.kind === 'boundary-flow');
  const flowTotal = flows.reduce((sum, fact) => sum + fact.amount, 0);
  const unclassified = flows
    .filter((fact) => fact.category === 'unclassified')
    .reduce((sum, fact) => sum + fact.amount, 0);

  const hourOf = (at: number) =>
    Math.floor(((at % input.dayLengthMs) / input.dayLengthMs) * 24 + 1e-9);
  const timed = input.facts.filter(
    (fact) =>
      fact.kind === 'movement-arrival' ||
      fact.kind === 'in-person-speech' ||
      fact.kind === 'direct-message',
  );
  const night = timed.filter((fact) => {
    const hour = hourOf(fact.simulationTime);
    return hour >= 22 || hour < 6;
  }).length;
  const day = timed.filter((fact) => {
    const hour = hourOf(fact.simulationTime);
    return hour >= 8 && hour < 20;
  }).length;

  const prices = new Map<string, number[]>();
  for (const fact of input.facts)
    if (fact.kind === 'trade' && fact.insideTown && fact.quantity > 0) {
      const list = prices.get(fact.commodity) ?? [];
      list.push(fact.total / fact.quantity);
      prices.set(fact.commodity, list);
    }
  const traded = [...prices.values()].filter((list) => list.length >= 5);
  const dispersed = traded.filter((list) => {
    const mean = list.reduce((sum, value) => sum + value, 0) / list.length;
    const variance = list.reduce((sum, value) => sum + (value - mean) ** 2, 0) / list.length;
    return mean > 0 && Math.sqrt(variance) / mean > 0.02;
  }).length;

  // Windfall: resident purchases after each intervention, treated against control.
  const mpcs: number[] = [];
  for (const intervention of input.interventions) {
    const spend = new Map<string, number>();
    for (const fact of input.facts)
      if (
        fact.kind === 'trade' &&
        fact.buyer.sector === 'household' &&
        fact.buyer.id !== undefined &&
        fact.simulationTime >= intervention.at
      )
        spend.set(fact.buyer.id, (spend.get(fact.buyer.id) ?? 0) + fact.total);
    const mean = (ids: readonly string[]) =>
      ids.length === 0 ? 0 : ids.reduce((sum, id) => sum + (spend.get(id) ?? 0), 0) / ids.length;
    const any = [...intervention.treated, ...intervention.control].some((id) => spend.has(id));
    if (any && intervention.control.length > 0)
      mpcs.push((mean(intervention.treated) - mean(intervention.control)) / intervention.amount);
  }

  // Reciprocity: a pair counts once, answered if the listener spoke back within a day.
  const spoken = new Map<string, number[]>();
  for (const fact of input.facts)
    if (fact.kind === 'in-person-speech' || fact.kind === 'direct-message')
      for (const listener of fact.recipientIds) {
        const key = `${fact.speakerId}\n${listener}`;
        spoken.set(key, [...(spoken.get(key) ?? []), fact.simulationTime]);
      }
  let answered = 0;
  for (const [key, times] of spoken) {
    const [speaker, listener] = key.split('\n') as [string, string];
    const back = spoken.get(`${listener}\n${speaker}`) ?? [];
    const first = Math.min(...times);
    if (back.some((at) => at >= first && at - first <= input.dayLengthMs)) answered++;
  }

  const wealth = input.wealthEnd.map((point) => point.netWorth);
  const appointmentSample = input.appointments.attended + input.appointments.missed;
  const between = (low: number, high: number) => (value: number) => value >= low && value <= high;
  return {
    'boundary-flows-classified': [
      { value: flowTotal === 0 ? null : unclassified / flowTotal, sample: flows.length },
      (v) => (v <= 0.001 ? 'pass' : v <= 0.01 ? 'partial' : 'fail'),
    ],
    'wealth-inequality': [
      { value: wealth.length === 0 ? null : gini(wealth), sample: wealth.length },
      (v) =>
        between(0.3, 0.85)(v)
          ? 'pass'
          : between(0.15, 0.3)(v) || between(0.85, 0.95)(v)
            ? 'partial'
            : 'fail',
    ],
    'daily-rhythm': [
      {
        // Per hour: the night window is 8 hours, the day window 12.
        value: day === 0 ? null : night / 8 / (day / 12),
        sample: timed.length,
      },
      (v) => (v < 0.5 ? 'pass' : v < 1 ? 'partial' : 'fail'),
    ],
    'price-dispersion': [
      { value: traded.length === 0 ? null : dispersed / traded.length, sample: traded.length },
      (v) => (v >= 0.5 ? 'pass' : v > 0 ? 'partial' : 'fail'),
    ],
    'windfall-spending': [
      {
        value: mpcs.length === 0 ? null : mpcs.reduce((sum, v) => sum + v, 0) / mpcs.length,
        sample: mpcs.length,
      },
      (v) => (between(0.05, 0.9)(v) ? 'pass' : v > 0 && v < 0.05 ? 'partial' : 'fail'),
    ],
    'conversation-reciprocity': [
      { value: spoken.size === 0 ? null : answered / spoken.size, sample: spoken.size },
      (v) => (v >= 0.3 ? 'pass' : v >= 0.1 ? 'partial' : 'fail'),
    ],
    'appointments-kept': [
      {
        value: appointmentSample === 0 ? null : input.appointments.attended / appointmentSample,
        sample: appointmentSample,
      },
      (v) => (v >= 0.5 ? 'pass' : v >= 0.25 ? 'partial' : 'fail'),
    ],
  };
}

/** Score one town against the registered laws. */
export function computeScorecard(
  input: ScorecardInput,
  laws: readonly ScorecardLaw[] = SCORECARD_LAWS_V1,
): Scorecard {
  const measured = measures(input);
  const results = laws.map((law): LawResult => {
    const entry = measured[law.id];
    if (entry === undefined) throw new Error(`scorecard-law-unmeasured:${law.id}`);
    const [{ value, sample }, band] = entry;
    // Nothing to measure, or too little: no-data, never a pass or a fail.
    const verdict: Verdict = value === null || sample < law.minimumSample ? 'no-data' : band(value);
    return { ...law, verdict, value: value === null ? null : round(value), sample };
  });
  const byKey = new Map(input.diagnostics.tools.map((row) => [row.key, row]));
  const rows = [...new Set(input.enabledOperations)].sort().map((operation) => {
    const row = byKey.get(`town:${operation}`);
    const calls = row?.calls ?? 0;
    return {
      operation,
      calls,
      ok: row?.ok ?? 0,
      verdict: calls === 0 ? ('no-data' as const) : ('used' as const),
    };
  });
  const summary: Record<Verdict, number> = { pass: 0, partial: 0, fail: 0, 'no-data': 0 };
  for (const result of results) summary[result.verdict]++;
  return {
    version: SCORECARD_VERSION,
    lawsDigest: scorecardLawsDigest(laws),
    laws: results,
    summary,
    mechanisms: {
      enabled: rows.length,
      used: rows.filter((row) => row.verdict === 'used').length,
      rows,
    },
  };
}
