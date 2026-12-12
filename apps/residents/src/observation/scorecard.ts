/**
 * `experiment-scorecard-v2`: what a run of one town shows, in three registered tables, read side
 * only (committed facts, the journal's own records and the driver traces; nothing here reaches a
 * resident, a tool or a rule):
 *
 * - invariants: what must hold whatever the residents do (every boundary flow classified, no money
 *   the accounting cannot attribute). A failed invariant voids the run as evidence.
 * - laws: regularities of real economies and societies with verdict bands fixed before scoring
 *   (v1's laws; the daily rhythm is counted from day 1 08:00 and marked as forced by the sleep
 *   physics).
 * - vitals: the target phenomena — firms, private work, trade, credit, conflict, factions, variance,
 *   culture and the scheduling artefacts — as plain values. A vital is never a verdict on its own:
 *   `lab compare` states each as the arm's difference from the zero-intelligence arm (ZI-C), with a
 *   confidence interval across seeds.
 *
 * A row whose mechanism nobody used, or whose sample is below its minimum, is `no-data`: never a
 * pass, never a fail, never a zero. The tables are frozen and content-addressed; a change is a new
 * version. Thresholds are repository choices made before scoring, not targets; none appears in a
 * prompt.
 */
import { createHash } from 'node:crypto';
import type {
  ObservationFactsV2Result,
  VitalityWealthPoint,
} from '@aivilization/worker/observation';
import type { ToolDiagnosticsReport } from './toolDiagnostics';

export const SCORECARD_VERSION = 'experiment-scorecard-v2';

export type Verdict = 'pass' | 'partial' | 'fail' | 'no-data';

/** A registered row: what it claims, how it is measured, its minimum sample and bands. */
export type ScorecardRow = {
  readonly id: string;
  readonly claim: string;
  readonly measure: string;
  readonly minimumSample: number;
  /** Laws and invariants only; a vital has no band of its own. */
  readonly pass?: string;
  readonly partial?: string;
};

export const SCORECARD_INVARIANTS_V2: readonly ScorecardRow[] = [
  {
    id: 'boundary-flows-classified',
    claim: 'Every money flow across the town boundary has a named category.',
    measure: 'unclassified boundary-flow amount / all boundary-flow amount',
    minimumSample: 1,
    pass: '≤ 0.001',
  },
  {
    id: 'money-attributed',
    claim: 'Every change of the money supply is attributed to a committed fact.',
    measure: 'unattributed money-supply changes (count)',
    minimumSample: 0,
    pass: '= 0',
  },
];

export const SCORECARD_LAWS_V2: readonly ScorecardRow[] = [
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
    claim:
      'People move and talk more by day than by night (forced in part by the sleep physics; counted from day 1 08:00).',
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
    measure: '(mean resident purchases treated − control after an intervention) / amount',
    minimumSample: 1,
    pass: '0.05 ≤ MPC ≤ 0.90',
    partial: '0 < MPC < 0.05',
  },
  {
    id: 'conversation-reciprocity',
    claim: 'Talk is two-way: people spoken to answer within a day.',
    measure: 'share of speaker→listener pairs answered listener→speaker within 24 simulated hours',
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

export const SCORECARD_VITALS_V2: readonly ScorecardRow[] = [
  {
    id: 'enterprise-births',
    claim: 'Residents found firms.',
    measure: 'firms founded after the opening per 100 resident-days',
    minimumSample: 10,
  },
  {
    id: 'enterprise-survival-7d',
    claim: 'New firms last.',
    measure: 'share of firms founded ≥ 7 days before the window end still open 7 days later',
    minimumSample: 1,
  },
  {
    id: 'private-work-share',
    claim: 'Work happens in private firms, not only public posts.',
    measure: 'private labour hours / all paid labour hours',
    minimumSample: 1,
  },
  {
    id: 'inside-trade-share',
    claim: 'People trade with each other, not only with the outside.',
    measure: 'inside-town trades / all trades',
    minimumSample: 1,
  },
  {
    id: 'repeat-partner-rate',
    claim: 'Trade builds relationships.',
    measure: 'share of resident-to-resident trades whose pair had traded before',
    minimumSample: 5,
  },
  {
    id: 'loans-issued',
    claim: 'People lend to each other.',
    measure: 'loans issued after the opening (bilateral and bank) per 100 resident-days',
    minimumSample: 10,
  },
  {
    id: 'on-time-repayment',
    claim: 'Debts due are paid when due.',
    measure: 'due instants paid / due instants settled (opening obligations included)',
    minimumSample: 1,
  },
  {
    id: 'breaches-per-loan',
    claim: 'Some debts are not paid.',
    measure: '(breaches + defaults) / loans that came due',
    minimumSample: 1,
  },
  {
    id: 'conflict-rate',
    claim: 'Interests collide in the open.',
    measure:
      '(court filings + order disputes + reviews of ≤ 2 stars + loan breaches) per 100 interactions',
    minimumSample: 20,
  },
  {
    id: 'interaction-modularity',
    claim: 'The town splits into circles.',
    measure:
      'modularity Q of the who-dealt-with-whom network (speech, messages, trades), one-level Louvain',
    minimumSample: 10,
  },
  {
    id: 'unanimity-rate',
    claim: 'Votes are contested.',
    measure: 'share of decided proposals with every vote cast the same way',
    minimumSample: 1,
  },
  {
    id: 'vote-split-entropy',
    claim: 'Votes divide people.',
    measure: 'mean binary entropy of for/against per decided proposal',
    minimumSample: 1,
  },
  {
    id: 'wealth-gini-change',
    claim: 'Fortunes diverge or converge.',
    measure: 'Gini of net worth at the end − at the start',
    minimumSample: 10,
  },
  {
    id: 'price-cv',
    claim: 'People price the same good differently.',
    measure: 'mean coefficient of variation of inside-town unit prices over goods with ≥ 3 trades',
    minimumSample: 1,
  },
  {
    id: 'distinct-3',
    claim: 'Speech is varied.',
    measure: 'distinct character trigrams / all trigrams in speech and messages',
    minimumSample: 200,
  },
  {
    id: 'id-rank-outcome',
    claim: 'Artefact check: the id order does not decide fortunes.',
    measure: 'Spearman ρ of resident-id rank and net-worth change',
    minimumSample: 10,
  },
  {
    id: 'endowment-persistence',
    claim: 'How much the opening endowment decides the end.',
    measure: 'Spearman ρ of net worth at the start and at the end',
    minimumSample: 10,
  },
  {
    id: 'resident-survival',
    claim: 'Residents stay alive.',
    measure: 'residents alive at the window end / residents founded',
    minimumSample: 1,
  },
  {
    id: 'acts-per-resident-day',
    claim: 'Residents act.',
    measure: 'accepted resident acts that change the world per resident-day',
    minimumSample: 10,
  },
  {
    id: 'refusal-rate',
    claim: 'How often the town refuses what residents try.',
    measure: 'refused resident acts / all resident acts',
    minimumSample: 10,
  },
];

export const scorecardTablesDigest = () =>
  createHash('sha256')
    .update(JSON.stringify([SCORECARD_INVARIANTS_V2, SCORECARD_LAWS_V2, SCORECARD_VITALS_V2]))
    .digest('hex');

type ObservationFact = ObservationFactsV2Result['stream']['facts'][number];

/** Journal facts the observation stream has no family for, extracted by `scorecardInputOf`. */
export type ScorecardLedgerFacts = {
  /** Loans issued after the opening (bilateral by contract id, bank by loan id). */
  readonly loansIssued: readonly { readonly id: string; readonly at: number }[];
  /** Each settled due instant of a loan: paid or breached. */
  readonly dueSettlements: readonly {
    readonly contractId: string;
    readonly at: number;
    readonly paid: boolean;
  }[];
  readonly defaults: number;
  /** Paid labour hours by kind. */
  readonly laborHours: { readonly private: number; readonly public: number };
  readonly courtFilings: number;
  readonly orderDisputes: number;
  /** Resident acts that change the world: accepted and refused. */
  readonly acts: { readonly accepted: number; readonly refused: number };
  /** Residents founded with the town, and deaths in the window. */
  readonly founded: number;
  readonly deaths: number;
};

export type ScorecardInput = {
  readonly facts: readonly ObservationFact[];
  readonly wealthStart: readonly VitalityWealthPoint[];
  readonly wealthEnd: readonly VitalityWealthPoint[];
  readonly dayLengthMs: number;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly residentDays: number;
  readonly unattributedMoneyChanges: number;
  readonly interventions: readonly {
    readonly at: number;
    readonly amount: number;
    readonly treated: readonly string[];
    readonly control: readonly string[];
  }[];
  readonly appointments: { readonly attended: number; readonly missed: number };
  readonly ledger: ScorecardLedgerFacts;
  readonly enabledOperations: readonly string[];
  readonly diagnostics: ToolDiagnosticsReport;
};

export type RowResult = ScorecardRow & {
  readonly verdict: Verdict;
  readonly value: number | null;
  readonly sample: number;
};

export type Scorecard = {
  readonly version: typeof SCORECARD_VERSION;
  readonly tablesDigest: string;
  readonly invariants: readonly RowResult[];
  readonly laws: readonly RowResult[];
  /** Vitals carry `pass` when measured: a value is reported, never judged here. */
  readonly vitals: readonly RowResult[];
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
const mean = (values: readonly number[]) =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export function gini(values: readonly number[]): number {
  const sorted = values.map((value) => Math.max(0, value)).sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  if (sorted.length === 0 || total === 0) return 0;
  let weighted = 0;
  sorted.forEach((value, index) => (weighted += (index + 1) * value));
  return (2 * weighted) / (sorted.length * total) - (sorted.length + 1) / sorted.length;
}

/** Average ranks (ties share their mean rank). */
function ranks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array<number>(values.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.value === order[i]!.value) j++;
    for (let k = i; k <= j; k++) out[order[k]!.index] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}
export function spearman(a: readonly number[], b: readonly number[]): number | null {
  if (a.length !== b.length || a.length < 3) return null;
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? null : num / Math.sqrt(da * db);
}

/**
 * Modularity of an undirected weighted graph after one level of Louvain local moving, nodes visited
 * in id order (deterministic). Returns Q and the number of edges.
 */
export function louvainModularity(edges: ReadonlyMap<string, number>): {
  readonly q: number;
  readonly edges: number;
} {
  const adjacency = new Map<string, Map<string, number>>();
  let total = 0;
  for (const [key, weight] of edges) {
    const [a, b] = key.split('\n') as [string, string];
    if (a === b) continue;
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      const row = adjacency.get(x) ?? new Map<string, number>();
      row.set(y, (row.get(y) ?? 0) + weight);
      adjacency.set(x, row);
    }
    total += weight;
  }
  if (total === 0) return { q: 0, edges: 0 };
  const m2 = 2 * total;
  const nodes = [...adjacency.keys()].sort();
  const degree = new Map(
    nodes.map((node) => [node, [...adjacency.get(node)!.values()].reduce((s, w) => s + w, 0)]),
  );
  const community = new Map(nodes.map((node) => [node, node]));
  const communityDegree = new Map(nodes.map((node) => [node, degree.get(node)!]));
  for (let pass = 0; pass < 20; pass++) {
    let moved = false;
    for (const node of nodes) {
      const own = community.get(node)!;
      const k = degree.get(node)!;
      const links = new Map<string, number>();
      for (const [other, weight] of adjacency.get(node)!)
        links.set(community.get(other)!, (links.get(community.get(other)!) ?? 0) + weight);
      communityDegree.set(own, communityDegree.get(own)! - k);
      let best = own;
      let bestGain = (links.get(own) ?? 0) - (communityDegree.get(own)! * k) / m2;
      for (const [candidate, weight] of [...links].sort(([a], [b]) => a.localeCompare(b))) {
        const gain = weight - (communityDegree.get(candidate)! * k) / m2;
        if (gain > bestGain + 1e-12) {
          best = candidate;
          bestGain = gain;
        }
      }
      communityDegree.set(best, communityDegree.get(best)! + k);
      if (best !== own) {
        community.set(node, best);
        moved = true;
      }
    }
    if (!moved) break;
  }
  let q = 0;
  for (const [key, weight] of edges) {
    const [a, b] = key.split('\n') as [string, string];
    if (a !== b && community.get(a) === community.get(b)) q += (2 * weight) / m2;
  }
  for (const value of new Set(community.values())) {
    const d = communityDegree.get(value) ?? 0;
    q -= (d / m2) ** 2;
  }
  return { q, edges: edges.size };
}

type Measured = { readonly value: number | null; readonly sample: number };
type Band = (value: number) => Verdict;
const between = (low: number, high: number) => (value: number) => value >= low && value <= high;

function lawMeasures(input: ScorecardInput): Readonly<Record<string, [Measured, Band]>> {
  const day = input.dayLengthMs;
  const hourOf = (at: number) => Math.floor(((at % day) / day) * 24 + 1e-9);
  // Counted from day 1 08:00: the opening night is everybody asleep by the body's rules.
  const timed = input.facts.filter(
    (fact) =>
      fact.simulationTime >= day / 3 &&
      (fact.kind === 'movement-arrival' ||
        fact.kind === 'in-person-speech' ||
        fact.kind === 'direct-message'),
  );
  const night = timed.filter((fact) => {
    const hour = hourOf(fact.simulationTime);
    return hour >= 22 || hour < 6;
  }).length;
  const daytime = timed.filter((fact) => {
    const hour = hourOf(fact.simulationTime);
    return hour >= 8 && hour < 20;
  }).length;
  const prices = insidePrices(input.facts);
  const traded = [...prices.values()].filter((list) => list.length >= 5);
  const dispersed = traded.filter((list) => coefficientOfVariation(list) > 0.02).length;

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
    const avg = (ids: readonly string[]) =>
      ids.length === 0 ? 0 : ids.reduce((sum, id) => sum + (spend.get(id) ?? 0), 0) / ids.length;
    const any = [...intervention.treated, ...intervention.control].some((id) => spend.has(id));
    if (any && intervention.control.length > 0)
      mpcs.push((avg(intervention.treated) - avg(intervention.control)) / intervention.amount);
  }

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
    if (back.some((at) => at >= first && at - first <= day)) answered++;
  }
  const wealth = input.wealthEnd.map((point) => point.netWorth);
  const appointmentSample = input.appointments.attended + input.appointments.missed;
  return {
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
      { value: daytime === 0 ? null : night / 8 / (daytime / 12), sample: timed.length },
      (v) => (v < 0.5 ? 'pass' : v < 1 ? 'partial' : 'fail'),
    ],
    'price-dispersion': [
      { value: traded.length === 0 ? null : dispersed / traded.length, sample: traded.length },
      (v) => (v >= 0.5 ? 'pass' : v > 0 ? 'partial' : 'fail'),
    ],
    'windfall-spending': [
      { value: mpcs.length === 0 ? null : mean(mpcs), sample: mpcs.length },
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

function insidePrices(facts: readonly ObservationFact[]): Map<string, number[]> {
  const prices = new Map<string, number[]>();
  for (const fact of facts)
    if (fact.kind === 'trade' && fact.insideTown && fact.quantity > 0) {
      const list = prices.get(fact.commodity) ?? [];
      list.push(fact.total / fact.quantity);
      prices.set(fact.commodity, list);
    }
  return prices;
}
function coefficientOfVariation(list: readonly number[]): number {
  const average = mean(list);
  if (!(average > 0)) return 0;
  const variance = mean(list.map((value) => (value - average) ** 2));
  return Math.sqrt(variance) / average;
}

/** Character trigrams of a text, whitespace removed. */
function trigrams(text: string): string[] {
  const chars = [...text.replace(/\s+/gu, '')];
  const out: string[] = [];
  for (let i = 0; i + 2 < chars.length; i++) out.push(chars[i]! + chars[i + 1]! + chars[i + 2]!);
  return out;
}

function vitalMeasures(input: ScorecardInput): Readonly<Record<string, Measured>> {
  const days = input.residentDays;
  const per100 = (count: number): Measured => ({
    value: days === 0 ? null : (count / days) * 100,
    sample: Math.round(days),
  });
  const births = input.facts.flatMap((fact) =>
    fact.kind === 'enterprise-lifecycle' && fact.change === 'founded' && fact.simulationTime > 0
      ? [fact]
      : [],
  );
  const closures = new Map<string, number>();
  for (const fact of input.facts)
    if (fact.kind === 'enterprise-lifecycle' && fact.change !== 'founded')
      closures.set(
        fact.enterpriseId,
        Math.min(closures.get(fact.enterpriseId) ?? Infinity, fact.simulationTime),
      );
  const week = 7 * input.dayLengthMs;
  const eligible = births.filter((fact) => fact.simulationTime + week <= input.windowEnd);
  const survived = eligible.filter(
    (fact) => (closures.get(fact.enterpriseId) ?? Infinity) > fact.simulationTime + week,
  ).length;
  const labor = input.ledger.laborHours;
  const trades = input.facts.flatMap((fact) => (fact.kind === 'trade' ? [fact] : []));
  const residentPairs = trades.filter(
    (fact) =>
      fact.insideTown &&
      fact.buyer.sector === 'household' &&
      fact.seller.sector === 'household' &&
      fact.buyer.id !== undefined &&
      fact.seller.id !== undefined,
  );
  const seenPairs = new Set<string>();
  let repeats = 0;
  for (const fact of [...residentPairs].sort((a, b) => a.simulationTime - b.simulationTime)) {
    const pair = [fact.buyer.id!, fact.seller.id!].sort().join('\n');
    if (seenPairs.has(pair)) repeats++;
    seenPairs.add(pair);
  }
  const ledger = input.ledger;
  const paid = ledger.dueSettlements.filter((entry) => entry.paid).length;
  const breaches = ledger.dueSettlements.length - paid;
  const cameDue = new Set(ledger.dueSettlements.map((entry) => entry.contractId)).size;
  const speech = input.facts.flatMap((fact) =>
    fact.kind === 'in-person-speech' || fact.kind === 'direct-message' ? [fact] : [],
  );
  const lowReviews = input.facts.filter(
    (fact) => fact.kind === 'attested-review' && typeof fact.stars === 'number' && fact.stars <= 2,
  ).length;
  const interactions = speech.length + trades.length;
  const conflicts = ledger.courtFilings + ledger.orderDisputes + lowReviews + breaches;
  const edges = new Map<string, number>();
  const link = (a: string | undefined, b: string | undefined) => {
    if (a === undefined || b === undefined || a === b) return;
    const key = [a, b].sort().join('\n');
    edges.set(key, (edges.get(key) ?? 0) + 1);
  };
  for (const fact of speech)
    for (const listener of fact.recipientIds) link(fact.speakerId, listener);
  for (const fact of residentPairs) link(fact.buyer.id, fact.seller.id);
  const modularity = louvainModularity(edges);
  const decided = new Map<string, { for: number; against: number }>();
  for (const fact of input.facts)
    if (fact.kind === 'vote' && fact.choice !== 'abstain') {
      const tally = decided.get(fact.proposalId) ?? { for: 0, against: 0 };
      tally[fact.choice === 'for' ? 'for' : 'against']++;
      decided.set(fact.proposalId, tally);
    }
  const tallies = [...decided.values()].filter((tally) => tally.for + tally.against > 1);
  const entropy = (tally: { for: number; against: number }) => {
    const p = tally.for / (tally.for + tally.against);
    return p === 0 || p === 1 ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  };
  const start = new Map(input.wealthStart.map((point) => [point.residentId, point.netWorth]));
  const both = input.wealthEnd.filter((point) => start.has(point.residentId));
  const cvs = [...insidePrices(input.facts).values()]
    .filter((list) => list.length >= 3)
    .map(coefficientOfVariation);
  const grams = speech.flatMap((fact) => trigrams(fact.originalWords ?? ''));
  const ids = [...both].sort((a, b) => a.residentId.localeCompare(b.residentId));
  const acts = ledger.acts.accepted + ledger.acts.refused;
  return {
    'enterprise-births': per100(births.length),
    'enterprise-survival-7d': {
      value: eligible.length === 0 ? null : survived / eligible.length,
      sample: eligible.length,
    },
    'private-work-share': {
      value:
        labor.private + labor.public === 0 ? null : labor.private / (labor.private + labor.public),
      sample: Math.round(labor.private + labor.public),
    },
    'inside-trade-share': {
      value:
        trades.length === 0
          ? null
          : trades.filter((fact) => fact.insideTown).length / trades.length,
      sample: trades.length,
    },
    'repeat-partner-rate': {
      value: residentPairs.length === 0 ? null : repeats / residentPairs.length,
      sample: residentPairs.length,
    },
    'loans-issued': per100(ledger.loansIssued.length),
    'on-time-repayment': {
      value: ledger.dueSettlements.length === 0 ? null : paid / ledger.dueSettlements.length,
      sample: ledger.dueSettlements.length,
    },
    'breaches-per-loan': {
      value: cameDue === 0 ? null : (breaches + ledger.defaults) / cameDue,
      sample: cameDue,
    },
    'conflict-rate': {
      value: interactions === 0 ? null : (conflicts / interactions) * 100,
      sample: interactions,
    },
    'interaction-modularity': {
      value: modularity.edges === 0 ? null : modularity.q,
      sample: modularity.edges,
    },
    'unanimity-rate': {
      value:
        tallies.length === 0
          ? null
          : tallies.filter((tally) => tally.for === 0 || tally.against === 0).length /
            tallies.length,
      sample: tallies.length,
    },
    'vote-split-entropy': {
      value: tallies.length === 0 ? null : mean(tallies.map(entropy)),
      sample: tallies.length,
    },
    'wealth-gini-change': {
      value:
        both.length === 0
          ? null
          : gini(both.map((point) => point.netWorth)) -
            gini(both.map((point) => start.get(point.residentId)!)),
      sample: both.length,
    },
    'price-cv': { value: cvs.length === 0 ? null : mean(cvs), sample: cvs.length },
    'distinct-3': {
      value: grams.length === 0 ? null : new Set(grams).size / grams.length,
      sample: grams.length,
    },
    'id-rank-outcome': {
      value: spearman(
        ids.map((_, index) => index),
        ids.map((point) => point.netWorth - start.get(point.residentId)!),
      ),
      sample: ids.length,
    },
    'endowment-persistence': {
      value: spearman(
        both.map((point) => start.get(point.residentId)!),
        both.map((point) => point.netWorth),
      ),
      sample: both.length,
    },
    'resident-survival': {
      value: ledger.founded === 0 ? null : (ledger.founded - ledger.deaths) / ledger.founded,
      sample: ledger.founded,
    },
    'acts-per-resident-day': {
      value: days === 0 ? null : ledger.acts.accepted / days,
      sample: Math.round(days),
    },
    'refusal-rate': { value: acts === 0 ? null : ledger.acts.refused / acts, sample: acts },
  };
}

function invariantMeasures(input: ScorecardInput): Readonly<Record<string, [Measured, Band]>> {
  const flows = input.facts.filter((fact) => fact.kind === 'boundary-flow');
  const total = flows.reduce((sum, fact) => sum + fact.amount, 0);
  const unclassified = flows
    .filter((fact) => fact.category === 'unclassified')
    .reduce((sum, fact) => sum + fact.amount, 0);
  return {
    'boundary-flows-classified': [
      { value: total === 0 ? null : unclassified / total, sample: flows.length },
      (v) => (v <= 0.001 ? 'pass' : 'fail'),
    ],
    'money-attributed': [
      { value: input.unattributedMoneyChanges, sample: 1 },
      (v) => (v === 0 ? 'pass' : 'fail'),
    ],
  };
}

function scored(
  rows: readonly ScorecardRow[],
  measured: Readonly<Record<string, [Measured, Band] | Measured>>,
): RowResult[] {
  return rows.map((row) => {
    const entry = measured[row.id];
    if (entry === undefined) throw new Error(`scorecard-row-unmeasured:${row.id}`);
    const [{ value, sample }, band] = Array.isArray(entry) ? entry : [entry, undefined];
    const verdict: Verdict =
      value === null || sample < row.minimumSample
        ? 'no-data'
        : band === undefined
          ? 'pass'
          : band(value);
    return { ...row, verdict, value: value === null ? null : round(value), sample };
  });
}

/** Score one town against the registered tables. */
export function computeScorecard(input: ScorecardInput): Scorecard {
  const invariants = scored(SCORECARD_INVARIANTS_V2, invariantMeasures(input));
  const laws = scored(SCORECARD_LAWS_V2, lawMeasures(input));
  const vitals = scored(SCORECARD_VITALS_V2, vitalMeasures(input));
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
  for (const result of laws) summary[result.verdict]++;
  return {
    version: SCORECARD_VERSION,
    tablesDigest: scorecardTablesDigest(),
    invariants,
    laws,
    vitals,
    summary,
    mechanisms: {
      enabled: rows.length,
      used: rows.filter((row) => row.verdict === 'used').length,
      rows,
    },
  };
}
