/**
 * The W1 half of the world-facts anti-corruption layer: frozen W1 event shapes in,
 * `observation-facts-v2` facts out.
 *
 * `translate.ts` treats this module as the one place that knows `production-process-v2`,
 * `standing-orders-v1`, `land-tenure-v1`, `secured-credit-v1`, `outside-port-v3`,
 * `definition-transfers-v1` and report periods. It is pure: it reads the replay's already-applied
 * state, the event payload and the simulation clock, and returns neutral facts. It never writes,
 * never decides anything and never invents a number a payload did not record.
 *
 * Events whose payload cannot support a fact say so explicitly (`untranslated`); the caller counts
 * them under the write-side type. A v1 reader never sees any of this: the translation runs only
 * when the caller asked for `observation-facts-v2`.
 */
import type {
  ObservationFactV2,
  ObservationLeaseFact,
  ObservationPledgeFact,
} from '@aivilization/observability';
import type { OpenSocietyState } from '../../types';
import { partyOf } from './parties';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A fact without its derived identity/origin: `FactWriter.emit` adds those. */
export type W1FactInput = DistributiveOmit<
  ObservationFactV2,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W1TranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly state: OpenSocietyState;
  readonly currency: string;
  readonly eventIndex: number;
};

export type W1TranslateResult = {
  /** The write-side vocabulary this module owns. */
  readonly recognized: boolean;
  readonly facts: readonly W1FactInput[];
  /** Set only when the type is ours but this payload cannot support its fact. */
  readonly untranslated?: true;
};

/** The W1 event names this module translates, including the ones that only ride in a wrapper. */
export const W1_OBSERVED_EVENT_TYPES = new Set([
  'ProcessSessionStarted',
  'ProcessSessionInterrupted',
  'ProcessSessionCompleted',
  'BatchSpoiled',
  'StandingOrderExecuted',
  'StandingOrderStopped',
  'StandingOrderChanged',
  'DiningServiceServed',
  'LeaseSigned',
  'LeaseTransferred',
  'LeaseRentDue',
  'LeaseBreached',
  'PledgeRegistered',
  'PledgeReleased',
  'PledgeDefaultTransferred',
  'SkillTierPracticeRecorded',
  'SkillTierQualificationGranted',
  'SkillTierQualificationRevoked',
  'BilateralLoanIssued',
  'BilateralLoanPaid',
  'BilateralLoanBreached',
  'BilateralLoanDefaulted',
  'PortTradeSettledV3',
  'DefinitionTransferPosted',
  'ReportPeriodClosed',
  'SectorTaxCharged',
]);

/**
 * Existing commit events that carry W1 facts inside `payload.events`. A future track may also
 * commit a W1 type at the top level; both shapes are read, never both for one event.
 */
export const W1_WRAPPER_EVENT_TYPES = new Set([
  'ResidentMaterialsCommitted',
  'ResidentPremisesCommitted',
  'ResidentCommerceCommitted',
  'ResidentEstateCreditCommitted',
  'ResidentCommonAccountsCommitted',
]);

/** Lease event name -> the neutral `lease.change` value. */
const LEASE_CHANGES: Readonly<Record<string, ObservationLeaseFact['change']>> = {
  LeaseSigned: 'signed',
  LeaseTransferred: 'transferred',
  LeaseRentDue: 'rent-due',
  LeaseBreached: 'breached',
};

const PLEDGE_CHANGES: Readonly<Record<string, ObservationPledgeFact['change']>> = {
  PledgeRegistered: 'registered',
  PledgeReleased: 'released',
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function quantityMap(value: unknown): Record<string, number> {
  const source = record(value);
  if (source === undefined) return {};
  const result: Record<string, number> = {};
  for (const [commodity, quantity] of Object.entries(source))
    if (
      commodity !== '' &&
      typeof quantity === 'number' &&
      Number.isFinite(quantity) &&
      quantity > 0
    )
      result[commodity] = quantity;
  return result;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    : [];
}

const empty = (recognized: boolean): W1TranslateResult => ({ recognized, facts: [] });
const missing = (recognized: boolean): W1TranslateResult => ({
  recognized,
  facts: [],
  untranslated: true,
});

function processOutput(input: W1TranslateInput): W1TranslateResult {
  const session = record(input.payload.session) ?? input.payload;
  const outputs = quantityMap(session.outputs);
  if (Object.keys(outputs).length === 0) return empty(true);
  const processId = str(session.processId) ?? str(input.payload.processId);
  const actorId = str(session.actorId) ?? str(input.payload.actorId);
  if (processId === undefined || actorId === undefined) return missing(true);
  const byproducts = quantityMap(session.byproducts);
  const stationId = str(session.stationId) ?? str(input.payload.stationId);
  const fact: W1FactInput = {
    kind: 'process-output',
    processId,
    actorId,
    ...(stationId === undefined ? {} : { locationId: stationId }),
    outputs,
    ...(Object.keys(byproducts).length === 0 ? {} : { byproducts }),
  };
  return { recognized: true, facts: [fact] };
}

function batchSpoiled(input: W1TranslateInput): W1TranslateResult {
  const commodity = str(input.payload.commodity);
  const quantity = num(input.payload.quantity);
  if (commodity === undefined) return missing(true);
  const batchId = str(input.payload.batchId);
  const processId = str(input.payload.processId);
  const fact: W1FactInput = {
    kind: 'spoilage',
    commodity,
    quantity: quantity > 0 ? quantity : 0,
    ...(batchId === undefined ? {} : { batchId }),
    ...(processId === undefined ? {} : { processId }),
  };
  return { recognized: true, facts: [fact] };
}

/** A served meal is a domestic sale consumed on the spot; it is one `trade` fact. */
function diningService(input: W1TranslateInput): W1TranslateResult {
  const sellerId = str(input.payload.sellerId);
  const customerId = str(input.payload.customerId);
  const commodity = str(input.payload.commodity);
  if (sellerId === undefined || customerId === undefined || commodity === undefined)
    return missing(true);
  const locationId = str(input.payload.seatStationId);
  const fact: W1FactInput = {
    kind: 'trade',
    buyer: partyOf(input.state, customerId),
    seller: partyOf(input.state, sellerId),
    commodity,
    quantity: num(input.payload.quantity),
    total: num(input.payload.total),
    currency: input.currency,
    insideTown: true,
    venue: 'other',
    ...(locationId === undefined ? {} : { locationId }),
  };
  return { recognized: true, facts: [fact] };
}

function standingOrder(input: W1TranslateInput, type: string): W1TranslateResult {
  const terms = record(input.payload.order) ?? record(input.payload.terms);
  const orderId = str(input.payload.orderId);
  const buyerId = str(input.payload.buyerId) ?? str(terms?.buyerId);
  const sellerId = str(input.payload.sellerId) ?? str(terms?.sellerId);
  const commodity = str(input.payload.commodity) ?? str(terms?.commodity);
  if (orderId === undefined || buyerId === undefined || sellerId === undefined)
    return missing(true);
  const executed = record(input.payload.executed);
  const stopped = type === 'StandingOrderStopped';
  const reason = stopped
    ? (str(input.payload.stoppedBecause) ?? str(input.payload.reason))
    : undefined;
  const fact: W1FactInput = {
    kind: 'standing-order',
    orderId,
    buyerId,
    sellerId,
    change: stopped ? 'stopped' : 'executed',
    ...(commodity === undefined ? {} : { commodity }),
    ...(reason === undefined ? {} : { reason }),
    ...(executed === undefined
      ? {}
      : {
          quantity: num(executed.quantity),
          unitPrice: num(executed.unitPrice),
          total: num(executed.total),
        }),
  };
  return { recognized: true, facts: [fact] };
}

function lease(input: W1TranslateInput, type: string): W1TranslateResult {
  const change = LEASE_CHANGES[type];
  if (change === undefined) return empty(true);
  const nested = record(input.payload.lease);
  const source = nested ?? input.payload;
  const leaseId = str(source.leaseId);
  const parcelId = str(source.parcelId);
  if (leaseId === undefined || parcelId === undefined) return missing(true);
  const lessorId = str(source.lessorId);
  const lesseeId = str(source.lesseeId);
  const use = str(source.use);
  const rent = num(
    type === 'LeaseRentDue' ? (input.payload.amount ?? source.rentPerPeriod) : source.rentPerPeriod,
  );
  const parentLeaseId = str(input.payload.parentLeaseId) ?? str(source.parentLeaseId);
  const fact: W1FactInput = {
    kind: 'lease',
    leaseId,
    parcelId,
    change: parentLeaseId !== undefined && type === 'LeaseSigned' ? 'subleased' : change,
    ...(lessorId === undefined ? {} : { lessorId }),
    ...(lesseeId === undefined ? {} : { lesseeId }),
    ...(use === undefined ? {} : { use }),
    ...(rent > 0 ? { rent } : {}),
    ...(parentLeaseId === undefined ? {} : { parentLeaseId }),
  };
  return { recognized: true, facts: [fact] };
}

function pledge(input: W1TranslateInput, type: string): W1TranslateResult {
  const change = PLEDGE_CHANGES[type];
  const pledgeId = str(input.payload.pledgeId);
  const assetId = str(input.payload.assetId);
  const assetKind = str(input.payload.assetKind);
  const debtorId = str(input.payload.debtorId);
  const lenderId = str(input.payload.lenderId);
  if (
    change === undefined ||
    pledgeId === undefined ||
    assetId === undefined ||
    debtorId === undefined ||
    lenderId === undefined ||
    (assetKind !== 'durable-batch' && assetKind !== 'inventory-batch' && assetKind !== 'lease')
  )
    return missing(true);
  const value = num(input.payload.value);
  const fact: W1FactInput = {
    kind: 'pledge',
    pledgeId,
    assetId,
    assetKind,
    debtorId,
    lenderId,
    change,
    ...(value > 0 ? { value } : {}),
  };
  return { recognized: true, facts: [fact] };
}

function defaultTransfer(input: W1TranslateInput): W1TranslateResult {
  const pledgeId = str(input.payload.pledgeId);
  const assetId = str(input.payload.assetId);
  const contractId = str(input.payload.contractId);
  const fromId = str(input.payload.fromId);
  const toId = str(input.payload.toId);
  if (
    pledgeId === undefined ||
    assetId === undefined ||
    contractId === undefined ||
    fromId === undefined ||
    toId === undefined
  )
    return missing(true);
  const fact: W1FactInput = {
    kind: 'default-transfer',
    contractId,
    pledgeId,
    assetId,
    fromId,
    toId,
  };
  return { recognized: true, facts: [fact] };
}

/**
 * Port v3 settlement: one `port-trade-v3` fact. It is not duplicated as a v1 trade fact: the v3
 * family is the neutral record of the reference price, unit price and freight, and the vitality
 * fold reads its import quantity directly. A v1 reader meeting a v3 settlement counts it as
 * untranslated instead of being given a half-shaped trade.
 */
function portTrade(input: W1TranslateInput): W1TranslateResult {
  const commodity = str(input.payload.commodity);
  const direction = str(input.payload.direction);
  if (commodity === undefined || (direction !== 'import' && direction !== 'export'))
    return missing(true);
  const port: W1FactInput = {
    kind: 'port-trade-v3',
    commodity,
    direction,
    quantity: num(input.payload.quantity),
    referencePrice: num(input.payload.referencePrice),
    unitPrice: num(input.payload.unitPrice),
    freight: num(input.payload.freight),
    total: num(input.payload.total),
    insideTown: false,
  };
  return { recognized: true, facts: [port] };
}

function transferPosting(input: W1TranslateInput): W1TranslateResult {
  const ruleId = str(input.payload.ruleId);
  const kind = str(input.payload.kind);
  const period = str(input.payload.period);
  const accountId = str(input.payload.accountId);
  if (ruleId === undefined || period === undefined || accountId === undefined) return missing(true);
  // counterfactual-lab-v1: an operator's intervention is no definition transfer; its money is in
  // the accounting stream (a BoP transfer) and the scorecard reads the intervention record itself.
  if (kind === 'intervention') return { recognized: true, facts: [] };
  if (kind !== 'superior-grant' && kind !== 'remittance') return missing(true);
  const householdId = str(input.payload.householdId);
  const fact: W1FactInput = {
    kind: 'transfer-posting',
    ruleId,
    transferKind: kind,
    period,
    amount: num(input.payload.amount),
    accountId,
    ...(householdId === undefined ? {} : { householdId }),
  };
  return { recognized: true, facts: [fact] };
}

function reportPeriod(input: W1TranslateInput): W1TranslateResult {
  const period = str(input.payload.period);
  if (period === undefined) return missing(true);
  const enterpriseIds = stringList(input.payload.enterpriseIds);
  const householdIds = stringList(input.payload.householdIds);
  const fact: W1FactInput = {
    kind: 'report-period',
    period,
    from: num(input.payload.from),
    to: num(input.payload.to),
    ...(enterpriseIds.length === 0 ? {} : { enterpriseIds }),
    ...(householdIds.length === 0 ? {} : { householdIds }),
  };
  return { recognized: true, facts: [fact] };
}

function translateOne(input: W1TranslateInput, type: string): W1TranslateResult {
  switch (type) {
    case 'ProcessSessionCompleted':
      return processOutput(input);
    case 'ProcessSessionStarted':
    case 'ProcessSessionInterrupted':
      // A session beginning or being interrupted is body activity: `activity-stage` carries it.
      return empty(true);
    case 'BatchSpoiled':
      return batchSpoiled(input);
    case 'StandingOrderExecuted':
    case 'StandingOrderStopped':
      return standingOrder(input, type);
    case 'StandingOrderChanged':
      // The written status/revision is order state, not an observation fact; executions and stops
      // carry the facts the viewer shows.
      return empty(true);
    case 'DiningServiceServed':
      return diningService(input);
    case 'LeaseSigned':
    case 'LeaseTransferred':
    case 'LeaseRentDue':
    case 'LeaseBreached':
      return lease(input, type);
    case 'PledgeRegistered':
    case 'PledgeReleased':
      return pledge(input, type);
    case 'PledgeDefaultTransferred':
      return defaultTransfer(input);
    case 'SkillTierPracticeRecorded':
    case 'SkillTierQualificationGranted':
    case 'SkillTierQualificationRevoked':
    case 'BilateralLoanIssued':
    case 'BilateralLoanPaid':
    case 'BilateralLoanBreached':
    case 'BilateralLoanDefaulted':
      // Qualifications and loans have no neutral observation fact family yet. They are understood
      // (and therefore not reported as an ACL gap); their money movement is a domestic transfer
      // carried by the accounting stream, and their pledge default is `PledgeDefaultTransferred`.
      return empty(true);
    case 'PortTradeSettledV3':
      return portTrade(input);
    case 'DefinitionTransferPosted':
      return transferPosting(input);
    case 'ReportPeriodClosed':
      return reportPeriod(input);
    case 'SectorTaxCharged':
      // No fact family: tax is a domestic treasury transfer, carried by accounting entries and
      // the five-sector money map, exactly like `IncomeTaxCharged` and `TradeTaxCharged`.
      return empty(true);
    default:
      return empty(false);
  }
}

/**
 * Translate one W1 event. A wrapper event is not itself a fact; its own `payload.events` are
 * translated (a process session rides inside `ResidentMaterialsCommitted`), and the wrapper's own
 * type is reported as recognised so it is not counted as an unknown gap.
 */
export function translateW1Event(input: W1TranslateInput): W1TranslateResult {
  const direct = translateOne(input, input.type);
  if (direct.recognized) return direct;
  if (!W1_WRAPPER_EVENT_TYPES.has(input.type)) return direct;
  const facts: W1FactInput[] = [];
  let untranslated = false;
  for (const [index, raw] of (Array.isArray(input.payload.events)
    ? input.payload.events
    : []
  ).entries()) {
    const event = record(raw);
    const type = str(event?.type);
    if (event === undefined || type === undefined || !W1_OBSERVED_EVENT_TYPES.has(type)) continue;
    const translated = translateOne({ ...input, payload: event, eventIndex: index }, type);
    facts.push(...translated.facts);
    if (translated.untranslated === true) untranslated = true;
  }
  return untranslated
    ? { recognized: true, facts, untranslated: true }
    : { recognized: true, facts };
}

/** True when `type` is a W1 event this ACL owns (directly or as a wrapper's nested type). */
export function isW1ObservedType(type: string): boolean {
  return W1_OBSERVED_EVENT_TYPES.has(type) || W1_WRAPPER_EVENT_TYPES.has(type);
}
