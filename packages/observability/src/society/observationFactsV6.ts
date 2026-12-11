/**
 * `observation-facts-v6`: the W4 additions to the neutral fact stream (W4 Wave 0 skeleton,
 * RFC W4 §5).
 *
 * A strict superset of v5; the v1–v5 readers stay exactly as they are. This contract adds one fact
 * family for each W4 mechanism that becomes a committed fact (15 kinds, append-only), and three
 * financial-account money-flow subjects: the W3 outside public debt (recorded as a transfer before
 * v6), the outside lender of last resort and the outside deposit-insurance fund. v6 also reads
 * `ResidentTimeSettled` exactly: the whole flow is the committed `moneySupply` change, so the
 * residual is zero without any write-side change.
 *
 * Wave 0 freezes the version, the fact-kind set and the structural shape. The anti-corruption
 * layer that fills it arrives with the W4 blocks; this module decides nothing.
 */
import {
  checked,
  expectArray,
  expectCountMap,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  optionalNumber,
  optionalString,
} from './validation';
import {
  OBSERVATION_FACTS_VERSION_V5,
  parseObservationFactStreamV5,
  type ObservationFactStreamV5,
  type ObservationFactV5,
} from './observationFactsV5';
import type {
  ObservationFactBase,
  ObservationFactSource,
  ObservationUntranslatedCounts,
} from './observationFacts';

export const OBSERVATION_FACTS_VERSION_V6 = 'observation-facts-v6' as const;
export type ObservationFactsVersionV6 = typeof OBSERVATION_FACTS_VERSION_V6;

/** The 15 W4 fact kinds (append-only closed set). */
export const OBSERVATION_FACT_KINDS_V6 = [
  'bank-account',
  'bank-deposit-flow',
  'bank-transfer',
  'bank-credit',
  'bank-sheet',
  'bank-liquidity',
  'deposit-insurance',
  'bank-resolution',
  'pledge-enforcement',
  'tax',
  'fiscal-revenue',
  'public-service',
  'schooling',
  'branch',
  'district-office',
] as const;
export type ObservationFactKindV6 = (typeof OBSERVATION_FACT_KINDS_V6)[number];

/** The financial-account money-flow subjects v6 adds (BoP v4). */
export const OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6 = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type ObservationFinancialFlowSubjectV6 =
  (typeof OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6)[number];

/** Every W4 fact shares the neutral base and a closed kind; detail fields stay optional. */
export type ObservationW4Fact = ObservationFactBase & {
  readonly kind: ObservationFactKindV6;
  readonly subjectId?: string;
  readonly residentId?: string;
  readonly bankId?: string;
  readonly accountId?: string;
  readonly enterpriseId?: string;
  readonly branchId?: string;
  readonly districtId?: string;
  readonly placeId?: string;
  readonly caseId?: string;
  readonly tierId?: string;
  readonly change?: string;
  /** Integer cents (W4 amounts, RFC W4 D2). */
  readonly amountCents?: number;
  readonly amount?: number;
  readonly period?: string;
  readonly status?: string;
  readonly flowSubject?: ObservationFinancialFlowSubjectV6;
  /** Block Ⅲ (appended): a tax fact's base (`property-holding`, a folded per-event tax, …). */
  readonly base?: string;
  /**
   * Block Ⅲ (appended): a `bank-sheet` fact's published balance-sheet summary in integer cents,
   * the money panel's only source for deposits and ratios (a missing figure stays unknown).
   */
  readonly sheet?: ObservationBankSheetV6;
};

/** One bank's published monthly summary (lagged one month), integer cents (RFC W4 D2/D4). */
export type ObservationBankSheetV6 = {
  readonly reservesCents?: number;
  readonly demandDepositsCents?: number;
  readonly termDepositsCents?: number;
  readonly equityCents?: number;
  readonly riskWeightedAssetsCents?: number;
  readonly windowBalanceCents?: number;
  readonly insuredDepositsCents?: number;
};
const BANK_SHEET_FIELDS = [
  'reservesCents',
  'demandDepositsCents',
  'termDepositsCents',
  'equityCents',
  'riskWeightedAssetsCents',
  'windowBalanceCents',
  'insuredDepositsCents',
] as const;

export type ObservationFactV6 = ObservationFactV5 | ObservationW4Fact;

export type ObservationFactStreamV6 = {
  readonly contract: ObservationFactsVersionV6;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV6[];
  readonly untranslated: ObservationUntranslatedCounts;
};

function parseW4Fact(value: unknown, path: string): ObservationW4Fact {
  const record = expectRecord(value, path);
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  optionalString(origin, 'eventType', `${path}.origin`);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V6);
  for (const field of [
    'subjectId',
    'residentId',
    'bankId',
    'accountId',
    'enterpriseId',
    'branchId',
    'districtId',
    'placeId',
    'caseId',
    'tierId',
    'change',
    'period',
    'status',
  ] as const)
    optionalString(record, field, path, { nonEmpty: true });
  optionalNumber(record, 'amountCents', path, { integer: true, minimum: 0 });
  optionalNumber(record, 'amount', path, { minimum: 0 });
  if (record['flowSubject'] !== undefined)
    expectEnum(record, 'flowSubject', path, OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6);
  optionalString(record, 'base', path, { nonEmpty: true });
  if (record['sheet'] !== undefined) {
    const sheet = expectRecord(record['sheet'], `${path}.sheet`);
    for (const key of Object.keys(sheet))
      if (!(BANK_SHEET_FIELDS as readonly string[]).includes(key))
        throw new Error(`invalid-contract:${path}.sheet.${key}:unknown-field`);
    for (const field of BANK_SHEET_FIELDS)
      optionalNumber(sheet, field, `${path}.sheet`, { integer: true });
  }
  return checked<ObservationW4Fact>(record);
}

function factV6(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV6 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if ((OBSERVATION_FACT_KINDS_V6 as readonly string[]).includes(kind))
    return parseW4Fact(value, path);
  // Every older fact is parsed by the frozen v5 reader, never by a second shape check here.
  const stream: ObservationFactStreamV5 = parseObservationFactStreamV5({
    contract: OBSERVATION_FACTS_VERSION_V5,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  });
  const fact = stream.facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

/** Structural validation for a v6 fact stream. */
export function parseObservationFactStreamV6(value: unknown): ObservationFactStreamV6 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V6)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V6}`,
    );
  const source = expectRecord(record['source'], 'observation-facts.source');
  for (const key of ['simulationId', 'seed', 'manifestDigest'] as const)
    expectString(source, key, 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record['window'], 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const typedSource = checked<ObservationFactSource>(source);
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV6(fact, typedSource, { from, to }, path),
  );
  const untranslated = expectRecord(record['untranslated'], 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:expected-total-sum');
  return {
    contract: OBSERVATION_FACTS_VERSION_V6,
    source: typedSource,
    window: { from, to },
    facts,
    untranslated: { total, byEventType },
  };
}
