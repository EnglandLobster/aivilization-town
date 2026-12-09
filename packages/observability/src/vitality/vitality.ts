/**
 * `vitality-v1` analysis: the fourteen vitality signs as pure functions over the neutral fact
 * stream, the operations metadata (the brain ledger) and a few read-only snapshots the caller
 * derives from committed state.
 *
 * This module deliberately does not import a domain package, a journal reader or a resident's
 * context. It is the observer's own arithmetic: inputs are plain values, outputs are the published
 * `vitality-v1` report. A caller with no data for a sign gets `insufficient-data` with a reason,
 * never a fabricated zero.
 *
 * Two signs need state the fact stream does not carry (net worth, initial employment) and one sign
 * needs the operations metadata; they are optional inputs. When they are absent the sign is
 * `insufficient-data` rather than a guess. The household money-velocity sign uses the supplied
 * wealth snapshots as an average-balance approximation; the report's components say so.
 */
import type {
  ObservationBoundaryFlowFact,
  ObservationEmploymentChangeFact,
  ObservationEnterpriseLifecycleFact,
  ObservationFact,
  ObservationFactStream,
  ObservationMovementArrivalFact,
  ObservationSpeechFact,
  ObservationTradeFact,
} from '../society/observationFacts';
import type { ObservationFactStreamV2, ObservationFactV2 } from '../society/observationFactsV2';
import type {
  VitalityComparisonReport,
  VitalityComponent,
  VitalityEvidenceGrade,
  VitalityIndicator,
  VitalityIndicatorId,
  VitalityMeasurement,
  VitalityReport,
  VitalitySource,
} from '../society/vitalityReport';
import { VITALITY_INDICATOR_IDS, VITALITY_REPORT_VERSION } from '../society/vitalityReport';

/** One resident's net worth at one instant (cash + deposits − outstanding debt). */
export type VitalityWealthPoint = {
  readonly residentId: string;
  readonly netWorth: number;
};

/** The employment sector the write side recorded for an employment fact. */
export type VitalityEmploymentSector = 'public' | 'private' | 'unknown';

/** Initial employment, from the town's opening state (facts cannot carry the genesis snapshot). */
export type VitalityEmploymentPoint = {
  readonly residentId: string;
  readonly sector: VitalityEmploymentSector;
};

/**
 * The operations metadata the brain-cost sign needs. It mirrors the resident-side ledger
 * structurally, so the two apps never share a runtime import.
 *
 * `available` is false when the town has no traces at all; that is not the same as zero calls.
 * `fragmentedStepShare` reuses the `brain-call-mix` heuristic and is reported with the `[C]`
 * marker because it is a classification, not a recorded count.
 */
export type VitalityBrainLedgerView = {
  readonly available: boolean;
  readonly reason?: string;
  readonly window: { readonly from: number; readonly to: number };
  readonly residentDays: number;
  readonly wakes: {
    readonly total: number;
    readonly byReason: readonly { readonly reason: string; readonly count: number }[];
  };
  readonly requests: {
    readonly total: number;
    readonly rejected: number;
  };
  /** False when the town has wakes but no traces from which request counts can be read. */
  readonly requestsMeasured?: boolean;
  readonly byCategory: readonly {
    readonly category: 'resident' | 'visitor';
    readonly residentDays: number;
    readonly wakes: number;
    readonly requests: number;
    readonly measured: boolean;
  }[];
  readonly tokens?: {
    readonly prompt?: number;
    readonly completion?: number;
    readonly cacheHit?: number;
  };
  readonly fragmentedStepShare?: number;
  readonly heuristic?: string;
};

/**
 * The share of resident income that came from other residents, from `society-metrics-v2`. The
 * analysis composes the metric instead of re-deriving its money trace.
 */
export type VitalityResidentDriven = {
  readonly share: number;
  readonly totalInflow: number;
  readonly fromResidents: number;
};

export type VitalityInput = {
  readonly source: VitalitySource;
  readonly window: { readonly from: number; readonly to: number };
  /** A v1 stream, or a v2 stream which still carries every v1 fact unchanged. */
  readonly facts: ObservationFactStream | ObservationFactStreamV2;
  readonly currency: string;
  readonly population: number;
  readonly dayLengthMs: number;
  readonly simulatedDays: number;
  readonly evidence: VitalityEvidenceGrade;
  readonly brain?: VitalityBrainLedgerView;
  readonly residentDriven?: VitalityResidentDriven;
  readonly wealth?: {
    readonly start: readonly VitalityWealthPoint[];
    readonly end: readonly VitalityWealthPoint[];
  };
  /**
   * Committed household-sector money movements and the liquid cash+deposit balance exposed to
   * them. The report's velocity uses this, never net worth (which also includes debt).
   */
  readonly householdMoney?: {
    readonly debits: number;
    readonly averageLiquidBalance: number;
    readonly idleBalances?: readonly VitalityWealthPoint[];
  };
  /** Actual local production quantities by good, when the caller has a production ledger. */
  readonly localProduction?: readonly {
    readonly commodity: string;
    readonly quantity: number;
  }[];
  readonly employment?: {
    readonly initial: readonly VitalityEmploymentPoint[];
  };
  /** Places whose kind is a residence: their arrivals stay out of the footfall concentration. */
  readonly residentialLocationIds?: readonly string[];
  /** The outside market's reference price per commodity, when the caller has one. */
  readonly externalReferencePrices?: Readonly<Record<string, number>>;
};

const EPSILON = 1e-9;
const MIN_PRICE_TRADES = 3;
const MIN_RATE_WINDOW_DAYS = 30;

type AnyObservationFact = ObservationFactV2;
/**
 * A v1 stream and a v2 stream are read through one array type: v2 is a superset of v1's facts, so
 * every v1 fold here is unchanged when the caller supplies the W1 contract.
 */
const factsOf = (input: VitalityInput): readonly ObservationFactV2[] => input.facts.facts;
const isTrade = (fact: AnyObservationFact): fact is ObservationTradeFact => fact.kind === 'trade';
const isEmployment = (fact: AnyObservationFact): fact is ObservationEmploymentChangeFact =>
  fact.kind === 'employment-change';
const isEnterprise = (fact: AnyObservationFact): fact is ObservationEnterpriseLifecycleFact =>
  fact.kind === 'enterprise-lifecycle';
const isArrival = (fact: AnyObservationFact): fact is ObservationMovementArrivalFact =>
  fact.kind === 'movement-arrival';
const isSpeech = (fact: AnyObservationFact): fact is ObservationSpeechFact =>
  fact.kind === 'in-person-speech' || fact.kind === 'direct-message';
const isBoundary = (fact: AnyObservationFact): fact is ObservationBoundaryFlowFact =>
  fact.kind === 'boundary-flow';

function measured(
  value: number,
  components?: readonly VitalityComponent[],
  byCategory?: readonly { readonly category: string; readonly value: number }[],
): VitalityMeasurement {
  return {
    status: 'measured',
    value,
    ...(components === undefined ? {} : { components }),
    ...(byCategory === undefined ? {} : { byCategory }),
  };
}

function insufficient(reason: string, observed?: number, minimum?: number): VitalityMeasurement {
  return {
    status: 'insufficient-data',
    reason,
    ...(observed === undefined ? {} : { observed }),
    ...(minimum === undefined ? {} : { minimum }),
  };
}

function notApplicable(reason: string): VitalityMeasurement {
  return { status: 'not-applicable', reason };
}

function indicator(
  id: VitalityIndicatorId,
  evidence: VitalityEvidenceGrade,
  window: { readonly from: number; readonly to: number },
  measurement: VitalityMeasurement,
): VitalityIndicator {
  return { id, evidence, window, measurement };
}

function round(value: number, digits = 6): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function share(part: number, total: number): number {
  return total > EPSILON ? part / total : 0;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function compareFacts(a: AnyObservationFact, b: AnyObservationFact): number {
  if (a.origin.commit !== b.origin.commit) return a.origin.commit - b.origin.commit;
  const ai = a.origin.eventIndex ?? 0;
  const bi = b.origin.eventIndex ?? 0;
  if (ai !== bi) return ai - bi;
  if (a.simulationTime !== b.simulationTime) return a.simulationTime - b.simulationTime;
  return a.factId.localeCompare(b.factId);
}

/** Quantity-weighted coefficient of variation of one commodity's inside-town unit prices. */
function priceDispersion(
  trades: readonly Extract<ObservationFact, { kind: 'trade' }>[],
): { readonly count: number; readonly cv: number; readonly mean: number } | undefined {
  const usable = trades.filter((trade) => trade.quantity > 0 && trade.total >= 0);
  if (usable.length < MIN_PRICE_TRADES) return undefined;
  const quantity = sum(usable.map((trade) => trade.quantity));
  if (quantity <= EPSILON) return undefined;
  const mean = sum(usable.map((trade) => trade.total)) / quantity;
  if (mean <= EPSILON) return undefined;
  const variance =
    sum(
      usable.map((trade) => {
        const price = trade.total / trade.quantity;
        return trade.quantity * (price - mean) ** 2;
      }),
    ) / quantity;
  return { count: usable.length, cv: Math.sqrt(Math.max(variance, 0)) / mean, mean };
}

/** Gini over non-negative values; negative net worth is counted separately and clamped at zero. */
function gini(values: readonly number[]): number {
  const xs = values.map((value) => Math.max(0, value));
  if (xs.length === 0) return 0;
  const total = sum(xs);
  if (total <= EPSILON) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const n = sorted.length;
  const weighted = sorted.reduce((acc, value, index) => acc + (2 * (index + 1) - n - 1) * value, 0);
  return round(weighted / (n * total));
}

/** Average ranks (ties share a rank), for a rank correlation. */
function rankOf(points: readonly VitalityWealthPoint[]): ReadonlyMap<string, number> {
  const sorted = [...points].sort(
    (a, b) => a.netWorth - b.netWorth || a.residentId.localeCompare(b.residentId),
  );
  const ranks = new Map<string, number>();
  for (let index = 0; index < sorted.length; ) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1]!.netWorth === sorted[index]!.netWorth) end++;
    const average = (index + 1 + end + 1) / 2;
    for (let cursor = index; cursor <= end; cursor++)
      ranks.set(sorted[cursor]!.residentId, average);
    index = end + 1;
  }
  return ranks;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = sum(xs) / n;
  const my = sum(ys) / n;
  let numerator = 0;
  let dx = 0;
  let dy = 0;
  for (let index = 0; index < n; index++) {
    const a = xs[index]! - mx;
    const b = ys[index]! - my;
    numerator += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx <= EPSILON || dy <= EPSILON) return 0;
  return numerator / Math.sqrt(dx * dy);
}

/** Spearman rank correlation between opening and closing net worth (1 = no mobility). */
function rankCorrelation(
  start: readonly VitalityWealthPoint[],
  end: readonly VitalityWealthPoint[],
): number | undefined {
  const endById = new Map(end.map((point) => [point.residentId, point.netWorth]));
  const pairs = start.filter((point) => endById.has(point.residentId));
  if (pairs.length < 2) return undefined;
  const startRanks = rankOf(pairs);
  const endRanks = rankOf(
    pairs.map((point) => ({
      residentId: point.residentId,
      netWorth: endById.get(point.residentId)!,
    })),
  );
  return pearson(
    pairs.map((point) => startRanks.get(point.residentId) ?? 0),
    pairs.map((point) => endRanks.get(point.residentId) ?? 0),
  );
}

function sectorOfEmployment(
  fact: Extract<ObservationFact, { kind: 'employment-change' }>,
): VitalityEmploymentSector | undefined {
  const value = (fact as { readonly employmentSector?: unknown }).employmentSector;
  return value === 'public' || value === 'private' || value === 'unknown' ? value : undefined;
}

function computeResidentDriven(input: VitalityInput): VitalityIndicator {
  const id = 'resident-driven-share';
  if (input.residentDriven === undefined)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('society-metrics-v2-not-supplied'),
    );
  const { share: value, totalInflow, fromResidents } = input.residentDriven;
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(value), [
      { id: 'income-from-residents', value: round(fromResidents), unit: input.currency },
      { id: 'resident-income', value: round(totalInflow), unit: input.currency },
    ]),
  );
}

function computeIntraTownTradeShare(input: VitalityInput): VitalityIndicator {
  const id = 'intra-town-trade-share';
  const trades = factsOf(input).filter(isTrade);
  const totalValue = sum(trades.map((trade) => trade.total));
  const insideValue = sum(trades.filter((trade) => trade.insideTown).map((trade) => trade.total));
  if (trades.length === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-trades-in-window', 0, 1));
  if (totalValue <= EPSILON)
    return indicator(id, input.evidence, input.window, insufficient('trade-value-is-zero'));
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(insideValue, totalValue)), [
      { id: 'trades', value: trades.length },
      { id: 'inside-trades', value: trades.filter((trade) => trade.insideTown).length },
      { id: 'total-value', value: round(totalValue), unit: input.currency },
      { id: 'inside-value', value: round(insideValue), unit: input.currency },
    ]),
  );
}

function computePublicEmploymentShare(input: VitalityInput): VitalityIndicator {
  const id = 'public-employment-share';
  const initial = input.employment?.initial;
  if (initial === undefined)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('employment-snapshot-not-supplied'),
    );
  const employed = new Map<string, VitalityEmploymentSector>();
  for (const point of initial) employed.set(point.residentId, point.sector);
  let publicMs = 0;
  let privateMs = 0;
  let unknownMs = 0;
  const accumulate = (from: number, to: number) => {
    const span = Math.max(0, to - from);
    if (span <= 0) return;
    for (const sector of employed.values()) {
      if (sector === 'public') publicMs += span;
      else if (sector === 'private') privateMs += span;
      else unknownMs += span;
    }
  };
  let cursor = input.window.from;
  const changes = factsOf(input)
    .filter(isEmployment)
    .sort(compareFacts)
    .filter((fact) => fact.simulationTime <= input.window.to);
  for (const fact of changes) {
    if (fact.simulationTime < input.window.from) {
      applyEmploymentChange(employed, fact);
      continue;
    }
    accumulate(cursor, fact.simulationTime);
    applyEmploymentChange(employed, fact);
    cursor = Math.max(cursor, fact.simulationTime);
  }
  accumulate(cursor, input.window.to);
  const employedMs = publicMs + privateMs;
  if (employedMs <= EPSILON && unknownMs <= EPSILON)
    return indicator(id, input.evidence, input.window, insufficient('no-employment-in-window'));
  if (unknownMs > EPSILON)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient(
        'employment-sector-unknown',
        round((employedMs + unknownMs) / 86_400_000),
        round(unknownMs / 86_400_000),
      ),
    );
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(publicMs, employedMs)), [
      { id: 'public-person-days', value: round(publicMs / 86_400_000), unit: 'person-day' },
      { id: 'employed-person-days', value: round(employedMs / 86_400_000), unit: 'person-day' },
    ]),
  );
}

function applyEmploymentChange(
  employed: Map<string, VitalityEmploymentSector>,
  fact: Extract<ObservationFact, { kind: 'employment-change' }>,
): void {
  if (fact.change === 'left' || fact.change === 'laid-off') {
    employed.delete(fact.residentId);
    return;
  }
  employed.set(fact.residentId, sectorOfEmployment(fact) ?? 'unknown');
}

function computeEnterpriseBirthDeath(input: VitalityInput): VitalityIndicator {
  const id = 'enterprise-birth-death-rate';
  const facts = factsOf(input).filter(isEnterprise);
  const births = facts.filter((fact) => fact.change === 'founded');
  const deaths = new Map<string, string>();
  for (const fact of facts)
    if (fact.change === 'closed' || fact.change === 'bankrupt')
      deaths.set(fact.enterpriseId, fact.change);
  if (input.simulatedDays < MIN_RATE_WINDOW_DAYS)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient(
        'window-shorter-than-one-simulated-month',
        round(input.simulatedDays),
        MIN_RATE_WINDOW_DAYS,
      ),
    );
  if (input.population < 1)
    return indicator(id, input.evidence, input.window, insufficient('no-population'));
  const months = input.simulatedDays / MIN_RATE_WINDOW_DAYS;
  const birthRate = (births.length / input.population / months) * 100;
  const deathRate = (deaths.size / input.population / months) * 100;
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(birthRate), [
      { id: 'births', value: births.length },
      { id: 'deaths', value: deaths.size },
      { id: 'death-rate', value: round(deathRate), unit: 'per-100-people-per-month' },
      { id: 'population', value: input.population },
    ]),
  );
}

function computeHouseholdVelocity(input: VitalityInput): VitalityIndicator {
  const id = 'household-money-velocity-and-idle-share';
  const money = input.householdMoney;
  if (money === undefined)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('household-money-flows-not-supplied'),
    );
  const averageBalance = money.averageLiquidBalance;
  if (averageBalance <= EPSILON)
    return indicator(id, input.evidence, input.window, insufficient('no-household-balance'));
  if (input.simulatedDays <= EPSILON)
    return indicator(id, input.evidence, input.window, insufficient('empty-window'));
  const velocity = money.debits / averageBalance / input.simulatedDays;
  const trades = factsOf(input).filter(isTrade);
  const outflowing = new Set<string>();
  for (const trade of trades)
    if (trade.buyer.sector === 'household' && trade.buyer.id !== undefined)
      outflowing.add(trade.buyer.id);
  for (const fact of factsOf(input).filter(isBoundary))
    if (fact.direction === 'out' && fact.accountId?.startsWith('agent:'))
      outflowing.add(fact.accountId.slice('agent:'.length));
  const idle = (money.idleBalances ?? []).filter(
    (point) => point.netWorth > EPSILON && !outflowing.has(point.residentId),
  );
  const idleWealth = sum(idle.map((point) => point.netWorth));
  const endLiquid =
    money.idleBalances === undefined
      ? averageBalance
      : sum(money.idleBalances.map((point) => point.netWorth));
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(velocity), [
      { id: 'household-debits', value: round(money.debits), unit: input.currency },
      {
        id: 'average-liquid-household-balance',
        value: round(averageBalance),
        unit: input.currency,
      },
      ...(money.idleBalances === undefined
        ? []
        : [
            { id: 'idle-share', value: round(share(idleWealth, endLiquid)) },
            { id: 'idle-balance', value: round(idleWealth), unit: input.currency },
          ]),
    ]),
  );
}

function computePriceDispersion(input: VitalityInput): VitalityIndicator {
  const id = 'same-good-price-dispersion';
  const inside = factsOf(input)
    .filter(isTrade)
    .filter((trade) => trade.insideTown);
  const byCommodity = new Map<string, typeof inside>();
  for (const trade of inside) {
    const row = byCommodity.get(trade.commodity) ?? [];
    row.push(trade);
    byCommodity.set(trade.commodity, row);
  }
  const rows = [...byCommodity.entries()]
    .map(([commodity, trades]) => ({ commodity, ...priceDispersion(trades) }))
    .filter(
      (row): row is { commodity: string; count: number; cv: number; mean: number } =>
        row.count !== undefined,
    )
    .sort((a, b) => a.commodity.localeCompare(b.commodity));
  if (rows.length === 0) {
    const maximum = Math.max(0, ...[...byCommodity.values()].map((trades) => trades.length));
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('no-commodity-with-minimum-trades', maximum, MIN_PRICE_TRADES),
    );
  }
  const value = sum(rows.map((row) => row.cv)) / rows.length;
  const components: VitalityComponent[] = rows.map((row) => ({
    id: `cv:${row.commodity}`,
    value: round(row.cv),
    label: `${row.count} trades, mean ${round(row.mean)}`,
  }));
  if (input.externalReferencePrices !== undefined)
    for (const row of rows) {
      const reference = input.externalReferencePrices[row.commodity];
      if (reference === undefined || reference <= EPSILON) continue;
      components.push({
        id: `distance-from-reference:${row.commodity}`,
        value: round(Math.abs(row.mean - reference) / reference),
      });
    }
  return indicator(id, input.evidence, input.window, measured(round(value), components));
}

function computeImportSubstitution(input: VitalityInput): VitalityIndicator {
  const id = 'import-substitution';
  if (input.localProduction === undefined)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('local-production-quantities-not-supplied'),
    );
  const imports = new Map<string, number>();
  for (const fact of factsOf(input)) {
    if (fact.kind === 'trade' && fact.seller.sector === 'outside')
      imports.set(fact.commodity, (imports.get(fact.commodity) ?? 0) + fact.quantity);
    else if (fact.kind === 'port-trade-v3' && fact.direction === 'import')
      imports.set(fact.commodity, (imports.get(fact.commodity) ?? 0) + fact.quantity);
  }
  const local = new Map<string, number>();
  for (const production of input.localProduction)
    local.set(production.commodity, (local.get(production.commodity) ?? 0) + production.quantity);
  const commodities = [...new Set([...imports.keys(), ...local.keys()])].sort();
  if (commodities.length === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-quantity-traded'));
  const shares = commodities.map((commodity) => {
    const imported = imports.get(commodity) ?? 0;
    const produced = local.get(commodity) ?? 0;
    const total = imported + produced;
    return { commodity, imported, produced, total, share: share(imported, total) };
  });
  const substantive = shares.filter((row) => row.total > EPSILON);
  if (substantive.length === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-quantity-traded'));
  const totalQuantity = sum(substantive.map((row) => row.total));
  const value = sum(substantive.map((row) => row.share * row.total)) / totalQuantity;
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(
      round(value),
      [
        { id: 'import-quantity', value: round(sum(substantive.map((row) => row.imported))) },
        {
          id: 'local-production-quantity',
          value: round(sum(substantive.map((row) => row.produced))),
        },
      ],
      substantive.map((row) => ({ category: row.commodity, value: round(row.share) })),
    ),
  );
}

function computeSpeech(input: VitalityInput): VitalityIndicator {
  const id = 'in-person-versus-direct-message';
  const speech = factsOf(input).filter(isSpeech);
  const inPerson = speech.filter((fact) => fact.kind === 'in-person-speech').length;
  const direct = speech.filter((fact) => fact.kind === 'direct-message').length;
  if (inPerson + direct === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-speech-in-window', 0, 1));
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(inPerson, inPerson + direct)), [
      { id: 'in-person', value: inPerson },
      { id: 'direct-message', value: direct },
    ]),
  );
}

function computeFootfallConcentration(input: VitalityInput): VitalityIndicator {
  const id = 'place-footfall-concentration';
  const residential = new Set(input.residentialLocationIds ?? []);
  const arrivals = new Map<string, number>();
  let total = 0;
  for (const fact of factsOf(input).filter(isArrival)) {
    if (residential.has(fact.toLocationId)) continue;
    arrivals.set(fact.toLocationId, (arrivals.get(fact.toLocationId) ?? 0) + 1);
    total++;
  }
  if (total === 0)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('no-non-residential-arrivals', 0, 1),
    );
  const rows = [...arrivals.entries()]
    .map(([locationId, count]) => ({ locationId, count, share: count / total }))
    .sort((a, b) => b.count - a.count || a.locationId.localeCompare(b.locationId));
  const hhi = sum(rows.map((row) => row.share ** 2));
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(hhi), [
      { id: 'arrivals', value: total },
      { id: 'places', value: rows.length },
      {
        id: 'top-place-share',
        value: round(rows[0]?.share ?? 0),
        ...(rows[0]?.locationId === undefined ? {} : { label: rows[0].locationId }),
      },
    ]),
  );
}

function computeReviewsAndRepeat(input: VitalityInput): VitalityIndicator {
  const id = 'attested-reviews-and-repeat-customers';
  const trades = factsOf(input).filter(isTrade);
  const reviews = new Map<string, Extract<ObservationFact, { kind: 'attested-review' }>>();
  for (const fact of factsOf(input).filter(
    (entry): entry is Extract<ObservationFact, { kind: 'attested-review' }> =>
      entry.kind === 'attested-review',
  ))
    reviews.set(fact.reviewId, fact);
  const pairs = new Map<string, number>();
  for (const trade of trades) {
    if (!trade.insideTown || trade.buyer.id === undefined || trade.seller.id === undefined)
      continue;
    const key = `${trade.buyer.id}|${trade.seller.id}`;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  const distinctPairs = pairs.size;
  const repeatPairs = [...pairs.values()].filter((count) => count >= 2).length;
  if (trades.length === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-reviewable-facts', 0, 1));
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(reviews.size, trades.length)), [
      { id: 'reviews', value: reviews.size },
      { id: 'reviewable-trades', value: trades.length },
      { id: 'repeat-pairs', value: repeatPairs },
      { id: 'distinct-pairs', value: distinctPairs },
      { id: 'repeat-customer-share', value: round(share(repeatPairs, distinctPairs)) },
    ]),
  );
}

function computePoliticalCompetition(input: VitalityInput): VitalityIndicator {
  const id = 'political-competition';
  const proposals = new Map<string, Extract<ObservationFact, { kind: 'proposal' }>>();
  for (const entry of factsOf(input)) {
    if (entry.kind !== 'proposal') continue;
    if (entry.phase === 'decided') proposals.set(entry.proposalId, entry);
  }
  const decided = [...proposals.values()];
  if (decided.length === 0)
    return indicator(id, input.evidence, input.window, insufficient('no-decided-proposal', 0, 1));
  const contested = decided.filter(
    (fact) => (fact.forVotes ?? 0) > 0 && (fact.againstVotes ?? 0) > 0,
  );
  const rejected = decided.filter((fact) => fact.outcome === 'rejected');
  const margins = decided.map((fact) => {
    const forVotes = fact.forVotes ?? 0;
    const againstVotes = fact.againstVotes ?? 0;
    const total = forVotes + againstVotes + (fact.abstentions ?? 0);
    return total > 0 ? Math.abs(forVotes - againstVotes) / total : 0;
  });
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(contested.length, decided.length)), [
      { id: 'decided-proposals', value: decided.length },
      { id: 'contested-proposals', value: contested.length },
      { id: 'rejected-share', value: round(share(rejected.length, decided.length)) },
      { id: 'mean-margin', value: round(sum(margins) / margins.length) },
    ]),
  );
}

function computeInequality(input: VitalityInput): VitalityIndicator {
  const id = 'inequality-and-mobility';
  const wealth = input.wealth;
  if (wealth === undefined)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('wealth-snapshot-not-supplied'),
    );
  if (wealth.end.length < 2)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient('fewer-than-two-residents', wealth.end.length, 2),
    );
  const value = gini(wealth.end.map((point) => point.netWorth));
  const correlation = rankCorrelation(wealth.start, wealth.end);
  const negative = wealth.end.filter((point) => point.netWorth < 0).length;
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(value, [
      { id: 'residents', value: wealth.end.length },
      { id: 'negative-net-worth', value: negative },
      ...(correlation === undefined
        ? []
        : [{ id: 'rank-correlation', value: round(correlation), label: 'opening→closing' }]),
    ]),
  );
}

function computeBrainCost(input: VitalityInput): VitalityIndicator {
  const id = 'brain-cost';
  const brain = input.brain;
  if (brain === undefined)
    return indicator(id, input.evidence, input.window, insufficient('no-operations-metadata'));
  if (brain.requestsMeasured === false)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient(
        brain.wakes.total > 0
          ? 'requests-not-measured'
          : (brain.reason ?? 'no-operations-metadata'),
      ),
    );
  if (!brain.available)
    return indicator(
      id,
      input.evidence,
      input.window,
      insufficient(brain.reason ?? 'no-operations-metadata'),
    );
  if (brain.residentDays <= EPSILON)
    return indicator(id, input.evidence, input.window, insufficient('no-resident-days'));
  const components: VitalityComponent[] = [
    {
      id: 'wakes-per-resident-day',
      value: round(share(brain.wakes.total, brain.residentDays)),
    },
    { id: 'requests', value: brain.requests.total },
    { id: 'wakes', value: brain.wakes.total },
    { id: 'rejected-requests', value: brain.requests.rejected },
  ];
  if (brain.tokens !== undefined) {
    if (brain.tokens.prompt !== undefined)
      components.push({ id: 'prompt-tokens', value: brain.tokens.prompt });
    if (brain.tokens.completion !== undefined)
      components.push({ id: 'completion-tokens', value: brain.tokens.completion });
    if (brain.tokens.cacheHit !== undefined)
      components.push({ id: 'cache-hit-tokens', value: brain.tokens.cacheHit });
  }
  if (brain.fragmentedStepShare !== undefined)
    components.push({
      id: 'fragmented-step-share',
      value: round(brain.fragmentedStepShare),
      label: `[C] ${brain.heuristic ?? 'brain-call-mix'}`,
    });
  return indicator(
    id,
    input.evidence,
    input.window,
    measured(round(share(brain.requests.total, brain.residentDays)), components),
  );
}

/**
 * The full fourteen-sign report for one town. Order is the contract's canonical order; sign 13 is
 * `not-applicable` here and lives in a comparison report.
 */
export function computeVitalityReport(input: VitalityInput): VitalityReport {
  if (input.window.to < input.window.from) throw new Error('invalid-vitality-window');
  const indicators: VitalityIndicator[] = [
    computeResidentDriven(input),
    computeIntraTownTradeShare(input),
    computePublicEmploymentShare(input),
    computeEnterpriseBirthDeath(input),
    computeHouseholdVelocity(input),
    computePriceDispersion(input),
    computeImportSubstitution(input),
    computeSpeech(input),
    computeFootfallConcentration(input),
    computeReviewsAndRepeat(input),
    computePoliticalCompetition(input),
    computeInequality(input),
    indicator(
      'cross-seed-divergence',
      input.evidence,
      input.window,
      notApplicable('comparison-requires-at-least-two-towns'),
    ),
    computeBrainCost(input),
  ];
  return {
    contract: VITALITY_REPORT_VERSION,
    source: input.source,
    window: input.window,
    indicators,
  };
}

/**
 * Cross-seed comparison: the same definition over different seeds. Sign 13 is the distance across
 * the other signs; a sign is only comparable when every town measured it.
 */
export function computeVitalityComparison(
  reports: readonly VitalityReport[],
): VitalityComparisonReport {
  if (reports.length < 2) throw new Error('vitality-comparison-needs-at-least-two-towns');
  const first = reports[0]!;
  const window = {
    from: Math.min(...reports.map((report) => report.window.from)),
    to: Math.max(...reports.map((report) => report.window.to)),
  };
  const seeds = new Set(reports.map((report) => report.source.seed));
  if (seeds.size !== reports.length) throw new Error('vitality-comparison-duplicate-seed');
  const towns = reports.map((report) => ({
    townId: report.source.townId,
    seed: report.source.seed,
    indicators: report.indicators,
  }));
  const byIndicator = (id: VitalityIndicatorId) =>
    reports.map((report) => report.indicators.find((indicator) => indicator.id === id));
  const distances: number[] = [];
  const divergence: Array<VitalityComparisonReport['divergence'][number]> = [];
  for (const id of VITALITY_INDICATOR_IDS) {
    if (id === 'cross-seed-divergence') continue;
    const entries = byIndicator(id);
    const values = entries.map((entry, index) => {
      const status = entry?.measurement.status ?? 'not-applicable';
      return {
        townId: reports[index]!.source.townId,
        status,
        ...(entry?.measurement.status === 'measured' ? { value: entry.measurement.value } : {}),
      };
    });
    const measuredValues: number[] = [];
    let everyTownMeasured = true;
    for (const entry of entries) {
      if (entry?.measurement.status === 'measured') measuredValues.push(entry.measurement.value);
      else everyTownMeasured = false;
    }
    if (!everyTownMeasured || measuredValues.some((value) => !Number.isFinite(value))) {
      divergence.push({
        id,
        status: 'insufficient-data',
        reason: 'not-measured-in-every-town',
        values,
      });
      continue;
    }
    const lo = Math.min(...measuredValues);
    const hi = Math.max(...measuredValues);
    const mean = sum(measuredValues) / measuredValues.length;
    const distance =
      mean <= EPSILON ? 0 : Math.max(distanceOf(lo, hi), 0) / Math.max(mean, EPSILON);
    distances.push(distance);
    divergence.push({ id, status: 'measured', values, distance: round(distance) });
  }
  const crossSeedDistance = distances.length === 0 ? 0 : round(sum(distances) / distances.length);
  divergence.push({
    id: 'cross-seed-divergence',
    status: distances.length === 0 ? 'insufficient-data' : 'measured',
    ...(distances.length === 0 ? { reason: 'no-comparable-indicator-across-seeds' } : {}),
    values: reports.map((report) => ({
      townId: report.source.townId,
      status:
        report.indicators.find((indicator) => indicator.id === 'cross-seed-divergence')?.measurement
          .status ?? 'not-applicable',
    })),
    ...(distances.length === 0 ? {} : { distance: crossSeedDistance }),
  });
  return {
    contract: VITALITY_REPORT_VERSION,
    window,
    definition: {
      ...(first.source.definitionId === undefined
        ? {}
        : { definitionId: first.source.definitionId }),
      ...(first.source.definitionDigest === undefined
        ? {}
        : { definitionDigest: first.source.definitionDigest }),
      ...(first.source.sourceRevision === undefined
        ? {}
        : { sourceRevision: first.source.sourceRevision }),
    },
    towns,
    divergence,
  };
}

function distanceOf(lo: number, hi: number): number {
  return hi - lo;
}
