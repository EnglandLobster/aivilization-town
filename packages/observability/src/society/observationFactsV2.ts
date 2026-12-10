/**
 * `observation-facts-v2`: the W1 additions to the neutral fact stream.
 *
 * The v1 reader stays exactly as it was; this contract adds fact families for process output,
 * spoilage, standing orders, leases, pledges and default transfers, port v3 settlements, definition
 * transfer postings and report periods. A v2 stream still accepts every v1 fact, so a producer that
 * only emits v1 facts is readable under both contracts.
 *
 * The same rules as v1 hold: facts are derived from committed events, neutral, ordered by
 * (commit, eventIndex, factId) and deterministic. Nothing is dropped silently; anything the ACL
 * cannot translate is counted.
 */
import {
  OBSERVATION_FACTS_VERSION,
  parseObservationFact,
  type ObservationFact,
  type ObservationFactBase,
  type ObservationFactSource,
  type ObservationUntranslatedCounts,
} from './observationFacts';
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
  optionalStringArray,
} from './validation';

export const OBSERVATION_FACTS_VERSION_V2 = 'observation-facts-v2' as const;
export type ObservationFactsVersionV2 = typeof OBSERVATION_FACTS_VERSION_V2;

/** New W1 fact families; the v1 names remain valid in a v2 stream. */
export const OBSERVATION_FACT_KINDS_V2 = [
  'process-output',
  'spoilage',
  'standing-order',
  'lease',
  'pledge',
  'default-transfer',
  'port-trade-v3',
  'transfer-posting',
  'report-period',
] as const;
export type ObservationFactKindV2 = (typeof OBSERVATION_FACT_KINDS_V2)[number];

export type ObservationProcessOutputFact = ObservationFactBase & {
  readonly kind: 'process-output';
  readonly processId: string;
  readonly actorId: string;
  readonly locationId?: string;
  readonly outputs: Readonly<Record<string, number>>;
  readonly byproducts?: Readonly<Record<string, number>>;
};

export type ObservationSpoilageFact = ObservationFactBase & {
  readonly kind: 'spoilage';
  readonly commodity: string;
  readonly quantity: number;
  readonly batchId?: string;
  readonly processId?: string;
  readonly locationId?: string;
};

export type ObservationStandingOrderFact = ObservationFactBase & {
  readonly kind: 'standing-order';
  readonly orderId: string;
  readonly buyerId: string;
  readonly sellerId: string;
  readonly change: 'executed' | 'stopped';
  readonly commodity?: string;
  readonly reason?: string;
  readonly quantity?: number;
  readonly unitPrice?: number;
  readonly total?: number;
};

export type ObservationLeaseFact = ObservationFactBase & {
  readonly kind: 'lease';
  readonly leaseId: string;
  readonly parcelId: string;
  readonly change: 'signed' | 'transferred' | 'subleased' | 'rent-due' | 'breached';
  readonly lessorId?: string;
  readonly lesseeId?: string;
  readonly use?: string;
  readonly rent?: number;
  readonly parentLeaseId?: string;
};

export type ObservationPledgeFact = ObservationFactBase & {
  readonly kind: 'pledge';
  readonly pledgeId: string;
  readonly assetId: string;
  readonly assetKind: 'durable-batch' | 'inventory-batch' | 'lease';
  readonly debtorId: string;
  readonly lenderId: string;
  readonly change: 'registered' | 'released';
  readonly value?: number;
};

export type ObservationDefaultTransferFact = ObservationFactBase & {
  readonly kind: 'default-transfer';
  readonly contractId: string;
  readonly pledgeId: string;
  readonly assetId: string;
  readonly fromId: string;
  readonly toId: string;
};

export type ObservationPortTradeV3Fact = ObservationFactBase & {
  readonly kind: 'port-trade-v3';
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly referencePrice: number;
  readonly unitPrice: number;
  readonly freight: number;
  readonly total: number;
  readonly insideTown: false;
};

export type ObservationTransferPostingFact = ObservationFactBase & {
  readonly kind: 'transfer-posting';
  readonly ruleId: string;
  readonly transferKind: 'superior-grant' | 'remittance';
  readonly period: string;
  readonly amount: number;
  readonly accountId: string;
  readonly householdId?: string;
};

export type ObservationReportPeriodFact = ObservationFactBase & {
  readonly kind: 'report-period';
  readonly period: string;
  readonly from: number;
  readonly to: number;
  readonly enterpriseIds?: readonly string[];
  readonly householdIds?: readonly string[];
};

export type ObservationFactV2 =
  | ObservationFact
  | ObservationProcessOutputFact
  | ObservationSpoilageFact
  | ObservationStandingOrderFact
  | ObservationLeaseFact
  | ObservationPledgeFact
  | ObservationDefaultTransferFact
  | ObservationPortTradeV3Fact
  | ObservationTransferPostingFact
  | ObservationReportPeriodFact;

export type ObservationFactStreamV2 = {
  readonly contract: typeof OBSERVATION_FACTS_VERSION | ObservationFactsVersionV2;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV2[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const isV1Kind = (kind: string): boolean =>
  (OBSERVATION_FACT_KINDS_V2 as readonly string[]).includes(kind) === false;

function quantities(record: Record<string, unknown>, key: string, path: string): void {
  if (record[key] === undefined) return;
  const value = expectRecord(record[key], `${path}.${key}`);
  for (const [name, quantity] of Object.entries(value)) {
    if (name.trim() === '')
      throw new Error(`invalid-contract:${path}.${key}:expected-non-empty-good`);
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0)
      throw new Error(`invalid-contract:${path}.${key}.${name}:expected-non-negative-number`);
  }
}

/** Structural validation for one v2 (or older v1) fact. Exported so v3 can accept the same facts. */
export function parseObservationFactV2(
  value: unknown,
  path = 'observation-fact',
): ObservationFactV2 {
  const record = expectRecord(value, path);
  const kind = expectEnum(record, 'kind', path, [
    ...OBSERVATION_FACT_KINDS_V2,
    'trade',
    'employment-change',
    'enterprise-lifecycle',
    'movement-arrival',
    'activity-stage',
    'in-person-speech',
    'direct-message',
    'attested-review',
    'proposal',
    'vote',
    'boundary-flow',
    'transgression',
  ] as const);
  if (isV1Kind(kind)) return parseObservationFact(value, path);
  switch (kind) {
    case 'process-output':
      expectString(record, 'processId', path, { nonEmpty: true });
      expectString(record, 'actorId', path, { nonEmpty: true });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      expectRecord(record.outputs, `${path}.outputs`);
      quantities(record, 'outputs', path);
      quantities(record, 'byproducts', path);
      break;
    case 'spoilage':
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectNumber(record, 'quantity', path, { minimum: 0 });
      optionalString(record, 'batchId', path, { nonEmpty: true });
      optionalString(record, 'processId', path, { nonEmpty: true });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      break;
    case 'standing-order':
      expectString(record, 'orderId', path, { nonEmpty: true });
      expectString(record, 'buyerId', path, { nonEmpty: true });
      expectString(record, 'sellerId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['executed', 'stopped'] as const);
      optionalString(record, 'commodity', path, { nonEmpty: true });
      optionalString(record, 'reason', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalNumber(record, 'unitPrice', path, { minimum: 0 });
      optionalNumber(record, 'total', path, { minimum: 0 });
      break;
    case 'lease':
      expectString(record, 'leaseId', path, { nonEmpty: true });
      expectString(record, 'parcelId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'signed',
        'transferred',
        'subleased',
        'rent-due',
        'breached',
      ] as const);
      optionalString(record, 'lessorId', path, { nonEmpty: true });
      optionalString(record, 'lesseeId', path, { nonEmpty: true });
      optionalString(record, 'use', path);
      optionalNumber(record, 'rent', path, { minimum: 0 });
      optionalString(record, 'parentLeaseId', path, { nonEmpty: true });
      break;
    case 'pledge':
      expectString(record, 'pledgeId', path, { nonEmpty: true });
      expectString(record, 'assetId', path, { nonEmpty: true });
      expectEnum(record, 'assetKind', path, ['durable-batch', 'inventory-batch', 'lease'] as const);
      expectString(record, 'debtorId', path, { nonEmpty: true });
      expectString(record, 'lenderId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['registered', 'released'] as const);
      optionalNumber(record, 'value', path, { minimum: 0 });
      break;
    case 'default-transfer':
      expectString(record, 'contractId', path, { nonEmpty: true });
      expectString(record, 'pledgeId', path, { nonEmpty: true });
      expectString(record, 'assetId', path, { nonEmpty: true });
      expectString(record, 'fromId', path, { nonEmpty: true });
      expectString(record, 'toId', path, { nonEmpty: true });
      break;
    case 'port-trade-v3':
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectEnum(record, 'direction', path, ['import', 'export'] as const);
      for (const key of ['quantity', 'referencePrice', 'unitPrice', 'freight', 'total'] as const)
        expectNumber(record, key, path, { minimum: 0 });
      if (record.insideTown !== false)
        throw new Error(`invalid-contract:${path}.insideTown:expected-false`);
      break;
    case 'transfer-posting':
      expectString(record, 'ruleId', path, { nonEmpty: true });
      expectEnum(record, 'transferKind', path, ['superior-grant', 'remittance'] as const);
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'amount', path, { minimum: 0 });
      expectString(record, 'accountId', path, { nonEmpty: true });
      optionalString(record, 'householdId', path, { nonEmpty: true });
      break;
    case 'report-period':
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'from', path, { integer: true, minimum: 0 });
      expectNumber(record, 'to', path, { integer: true, minimum: 0 });
      optionalStringArray(record, 'enterpriseIds', path);
      optionalStringArray(record, 'householdIds', path);
      break;
  }
  return checked<ObservationFactV2>(record);
}

/**
 * Structural validation for a v1 or v2 fact stream. A v1 stream is accepted unchanged (the v1
 * reader remains the authority for its own facts); a v2 stream validates the W1 families too.
 */
export function parseObservationFactStreamV2(value: unknown): ObservationFactStreamV2 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION && contract !== OBSERVATION_FACTS_VERSION_V2)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION}-or-${OBSERVATION_FACTS_VERSION_V2}`,
    );
  const source = expectRecord(record.source, 'observation-facts.source');
  expectString(source, 'simulationId', 'observation-facts.source', { nonEmpty: true });
  expectString(source, 'seed', 'observation-facts.source', { nonEmpty: true });
  expectString(source, 'manifestDigest', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record.window, 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const facts = expectArray(record, 'facts', 'observation-facts', parseObservationFactV2);
  const untranslated = expectRecord(record.untranslated, 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:total-does-not-add-up');
  let previous: { commit: number; eventIndex: number; factId: string } | undefined;
  for (const [index, entry] of facts.entries()) {
    const order = {
      commit: entry.origin.commit,
      eventIndex: entry.origin.eventIndex ?? 0,
      factId: entry.factId,
    };
    if (
      previous !== undefined &&
      (order.commit < previous.commit ||
        (order.commit === previous.commit && order.eventIndex < previous.eventIndex) ||
        (order.commit === previous.commit &&
          order.eventIndex === previous.eventIndex &&
          order.factId <= previous.factId))
    )
      throw new Error(`invalid-contract:observation-facts.facts[${index}]:out-of-order`);
    previous = order;
  }
  return checked<ObservationFactStreamV2>(record);
}

/** True when the value is a valid v1 or v2 stream; never throws. */
export function isObservationFactStreamV2(value: unknown): value is ObservationFactStreamV2 {
  try {
    parseObservationFactStreamV2(value);
    return true;
  } catch {
    return false;
  }
}
