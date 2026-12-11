/**
 * W3 block Ⅰ's observation translator (`observation-facts-v5`, read side only).
 *
 * Custody, judicial auctions, insolvency, assignments, covenants, the constitution, public debt and
 * spending, and ledger entries become neutral facts: who, what changed, how much. The translator
 * copies committed fields; it never evaluates a rule and never flows back into resident context.
 * It also reclassifies a v2b town's "escrow leaves circulation / returns at enforcement" pair as
 * domestic custody, so the observer's money reconciliation closes inside the window without the
 * write side being rewritten. The translator is split by block so the blocks never edit one file.
 */
import { reclassifyV2bEscrowPairs, type V2bEscrowFact } from '@aivilization/economy';
import type { ObservationW3Fact } from '@aivilization/observability';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type W3FactInput = DistributiveOmit<
  ObservationW3Fact,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W3TranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type W3TranslateResult = {
  readonly recognized: boolean;
  readonly facts: readonly W3FactInput[];
  readonly untranslated?: true;
};

export const W3_INSTITUTION_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'CustodyOpened',
  'CustodyDeposited',
  'CustodyWithdrawn',
  'JudicialAuctionListed',
  'JudicialAuctionLowered',
  'JudicialAuctionSold',
  'InsolvencyFiled',
  'InsolvencyAccepted',
  'InsolvencyClaimFiled',
  'InsolvencyPlanFiled',
  'InsolvencyVoted',
  'InsolvencyDistributionRecorded',
  'InsolvencyClosed',
  'ClaimAssigned',
  'CovenantRegistered',
  'CovenantBreachRecorded',
  'ConstitutionAmended',
  'ConstitutionAmendmentRefused',
  'PublicDebtIssued',
  'PublicDebtSubscribed',
  'PublicDebtPaymentMade',
  'PublicDebtDefaulted',
  'PublicDebtTighteningStarted',
  'PublicDebtReceivershipStarted',
  'PublicDebtRecovered',
  'PublicSpendingRecorded',
  'LedgerEntryCommitted',
]);

export function isW3InstitutionObservedType(type: string): boolean {
  return W3_INSTITUTION_OBSERVED_EVENT_TYPES.has(type);
}

type Payload = Record<string, unknown>;

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const rec = (value: unknown): Payload =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Payload) : {};

/** Drop absent optional fields so a fact never carries `undefined`. */
function fact(input: W3TranslateInput, fields: Record<string, unknown>): W3FactInput {
  const out: Record<string, unknown> = {
    origin: { eventIndex: input.eventIndex, eventType: input.type },
  };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) out[key] = value;
  return out as W3FactInput;
}

function auctionAmount(reading: Payload): number | undefined {
  return num(reading['soldPrice']) ?? num(reading['askPrice']);
}

/** One block-Ⅰ event as zero or more neutral facts. */
export function translateW3InstitutionFact(input: W3TranslateInput): W3TranslateResult {
  if (!isW3InstitutionObservedType(input.type)) return { recognized: false, facts: [] };
  const p = input.payload;
  const facts: W3FactInput[] = [];
  const push = (fields: Record<string, unknown>) => facts.push(fact(input, fields));
  switch (input.type) {
    case 'CustodyOpened': {
      const account = rec(p['account']);
      push({
        kind: 'custody',
        entityId: str(account['custodyId']),
        subjectId: str(account['subjectId']),
        change: 'opened',
        status: str(account['subjectKind']),
      });
      break;
    }
    case 'CustodyDeposited':
    case 'CustodyWithdrawn':
      push({
        kind: 'custody',
        entityId: str(p['custodyId']),
        subjectId: str(p['fromId']),
        change: input.type === 'CustodyDeposited' ? 'deposited' : 'withdrawn',
        amount: num(p['amount']),
      });
      break;
    case 'JudicialAuctionListed':
    case 'JudicialAuctionLowered': {
      const reading = rec(p['reading']);
      push({
        kind: 'judicial-auction',
        entityId: str(rec(p['terms'])['auctionId']),
        caseId: str(p['caseId']),
        change: input.type === 'JudicialAuctionListed' ? 'listed' : 'lowered',
        amount: auctionAmount(reading),
        status: str(reading['status']),
      });
      break;
    }
    case 'JudicialAuctionSold': {
      const reading = rec(p['reading']);
      push({
        kind: 'judicial-auction',
        entityId: str(p['auctionId']),
        residentId: str(p['buyerId']),
        change: str(reading['status']) === 'sold' ? 'sold' : 'withdrawn',
        amount: auctionAmount(reading),
        status: str(reading['status']),
      });
      break;
    }
    case 'InsolvencyFiled':
      push({
        kind: 'insolvency',
        caseId: str(p['caseId']),
        entityId: str(p['debtorId']),
        residentId: str(p['applicantId']),
        change: 'filed',
        status: 'filed',
      });
      break;
    case 'InsolvencyAccepted': {
      const record = rec(p['record']);
      push({
        kind: 'insolvency',
        caseId: str(record['caseId']),
        entityId: str(record['debtorId']),
        residentId: str(p['administratorId']),
        change: 'accepted',
        status: str(record['status']),
        quantity: Array.isArray(p['suspendedGrantIds']) ? p['suspendedGrantIds'].length : undefined,
      });
      break;
    }
    case 'InsolvencyClaimFiled': {
      const claim = rec(p['claim']);
      push({
        kind: 'insolvency',
        caseId: str(claim['caseId']),
        entityId: str(claim['claimId']),
        residentId: str(claim['creditorId']),
        change: `claim-${str(p['change']) ?? 'filed'}`,
        amount: num(claim['admittedAmount']) || num(claim['amount']),
        status: str(claim['tier']),
      });
      break;
    }
    case 'InsolvencyPlanFiled': {
      const plan = rec(p['plan']);
      push({
        kind: 'insolvency',
        caseId: str(plan['caseId']),
        entityId: str(plan['planId']),
        change: 'plan-filed',
        status: str(plan['kind']),
      });
      break;
    }
    case 'InsolvencyVoted': {
      const ballot = rec(p['ballot']);
      const final = rec(p['final']);
      push({
        kind: 'insolvency',
        caseId: str(p['caseId']),
        residentId: str(ballot['creditorId']),
        change: p['final'] === undefined ? 'ballot' : 'tallied',
        status:
          p['final'] === undefined
            ? ballot['approve'] === true
              ? 'approve'
              : 'reject'
            : str(final['path']),
      });
      break;
    }
    case 'InsolvencyDistributionRecorded': {
      const distribution = rec(p['distribution']);
      push({
        kind: 'insolvency',
        caseId: str(distribution['caseId']),
        change: 'distributed',
        amount: num(p['paidToClaims']) ?? num(distribution['realizedAmount']),
        quantity: Array.isArray(distribution['lines']) ? distribution['lines'].length : undefined,
      });
      break;
    }
    case 'InsolvencyClosed':
      push({
        kind: 'insolvency',
        caseId: str(p['caseId']),
        change: 'closed',
        status: str(p['outcome']),
      });
      break;
    case 'ClaimAssigned': {
      const assignment = rec(p['assignment']);
      push({
        kind: 'claim-assignment',
        entityId: str(assignment['claimId']),
        subjectId: str(assignment['assignorId']),
        residentId: str(assignment['assigneeId']),
        change: 'assigned',
        amount: num(assignment['price']),
        status: str(assignment['kind']),
      });
      break;
    }
    case 'CovenantRegistered': {
      const covenant = rec(p['covenant']);
      push({
        kind: 'covenant',
        entityId: str(covenant['covenantId']),
        change: 'registered',
        status: str(covenant['kind']),
        amount: num(p['consideration']),
      });
      break;
    }
    case 'CovenantBreachRecorded':
      push({
        kind: 'covenant',
        entityId: str(p['covenantId']),
        residentId: str(rec(p['breach'])['recordedBy']),
        change: 'breach-recorded',
      });
      break;
    case 'ConstitutionAmended': {
      const measure = rec(p['measure']);
      push({
        kind: 'constitution',
        entityId: str(measure['measureId']),
        residentId: str(rec(p['ballot'])['voterId']) ?? str(measure['proposerId']),
        change: p['ballot'] === undefined ? str(measure['phase']) : 'ballot',
        status: str(measure['kind']),
      });
      break;
    }
    case 'ConstitutionAmendmentRefused':
      push({
        kind: 'constitution',
        entityId: str(p['amendmentId']),
        change: 'refused',
        status: str(p['ruleId']),
        period: str(p['stage']),
      });
      break;
    case 'PublicDebtIssued': {
      const issuance = rec(p['issuance']);
      push({
        kind: 'public-debt',
        entityId: str(issuance['issuanceId']),
        change: 'issued',
        amount: num(issuance['principal']),
      });
      break;
    }
    case 'PublicDebtSubscribed':
      push({
        kind: 'public-debt',
        entityId: str(p['issuanceId']),
        residentId: str(p['subscriberId']),
        change: 'subscribed',
        amount: num(p['amount']),
      });
      break;
    case 'PublicDebtPaymentMade':
      push({
        kind: 'public-debt',
        entityId: str(p['issuanceId']) ?? str(p['bondId']),
        residentId: str(p['holderId']),
        change: p['receiverRepayment'] === true ? 'receiver-repaid' : 'paid',
        amount: (num(p['coupon']) ?? 0) + (num(p['principal']) ?? 0),
        status: str(p['by']),
      });
      break;
    case 'PublicDebtDefaulted':
    case 'PublicDebtTighteningStarted':
    case 'PublicDebtReceivershipStarted':
    case 'PublicDebtRecovered':
      push({
        kind: 'public-debt',
        entityId: str(p['issuanceId']),
        change:
          input.type === 'PublicDebtDefaulted'
            ? 'defaulted'
            : input.type === 'PublicDebtTighteningStarted'
              ? 'tightening'
              : input.type === 'PublicDebtReceivershipStarted'
                ? 'receivership'
                : 'recovered',
        amount: num(p['advance']),
      });
      break;
    case 'PublicSpendingRecorded':
      push({
        kind: 'public-debt',
        entityId: str(p['institutionId']) ?? str(p['service']),
        residentId: str(p['payeeId']),
        change: 'public-spending',
        status: str(p['service']),
        amount: num(p['amount']),
      });
      break;
    case 'LedgerEntryCommitted': {
      const entry = rec(p['entry']);
      const lines = Array.isArray(entry['lines']) ? (entry['lines'] as unknown[]).map(rec) : [];
      push({
        kind: 'ledger-entry',
        entityId: str(entry['enterpriseId']),
        change: 'posted',
        amount: lines
          .filter((line) => line['side'] === 'debit')
          .reduce((sum, line) => sum + (num(line['amount']) ?? 0), 0),
        quantity: lines.length,
      });
      break;
    }
  }
  return { recognized: true, facts };
}

/**
 * The v2b escrow pair as domestic custody, on the read side only: one custody fact per funded
 * adjudication (and its return when enforced), flagged as a reclassification. `events` are the
 * committed v2b adjudication facts in commit order.
 */
export function reclassifyV2bEscrow(
  events: readonly {
    readonly type: string;
    readonly payload: Payload;
    readonly eventIndex: number;
    readonly id: string;
  }[],
): readonly W3FactInput[] {
  const pairs: V2bEscrowFact[] = [];
  const indexOf = new Map<string, number>();
  for (const event of events) {
    const adjudicationId = str(event.payload['adjudicationId']);
    if (adjudicationId === undefined) continue;
    if (event.type === 'AdjudicationOpened' && Array.isArray(event.payload['escrowFunding'])) {
      const amount = (event.payload['escrowFunding'] as Payload[]).reduce(
        (sum, line) => sum + (num(line['amount']) ?? 0),
        0,
      );
      if (amount > 0) {
        pairs.push({ kind: 'funded', factId: event.id, adjudicationId, amount });
        indexOf.set(event.id, event.eventIndex);
      }
    } else if (
      event.type === 'AdjudicationEnforced' &&
      event.payload['settledByCustody'] !== true
    ) {
      pairs.push({ kind: 'returned', factId: event.id, adjudicationId, amount: 0 });
      indexOf.set(event.id, event.eventIndex);
    }
  }
  return reclassifyV2bEscrowPairs(pairs).flatMap((entry) => {
    const base = {
      kind: 'custody' as const,
      entityId: entry.custodyId,
      amount: entry.amount,
      readSideReclassification: true as const,
    };
    const opened: W3FactInput = {
      ...base,
      change: 'deposited',
      origin: {
        eventIndex: indexOf.get(entry.outOfCirculationFactId)!,
        eventType: 'AdjudicationOpened',
      },
    };
    if (entry.returnFactId === undefined) return [opened];
    return [
      opened,
      {
        ...base,
        change: 'withdrawn',
        origin: { eventIndex: indexOf.get(entry.returnFactId)!, eventType: 'AdjudicationEnforced' },
      },
    ];
  });
}
