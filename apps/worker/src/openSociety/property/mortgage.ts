/**
 * Block Ⅱ's mortgage operations (W3 block Ⅱ, RFC W3 §4 D10).
 *
 * An issue is agreed by the right holder and the lender with the same terms (consent gate); the
 * daily cadence collects instalments (`cadences.ts`); after a default the lender asks for
 * enforcement, and anyone may then buy the property at the judicial auction's current ask. The
 * auction is block Ⅰ's port; until the merge binds block Ⅰ's real auction, the ladder stand-in in
 * `@aivilization/world` answers it from the custody clause's step and listing window.
 */
import {
  createMortgageLadderAuctionPort,
  handleMortgageAuctionSale,
  handleMortgageEnforce,
  handleMortgageIssue,
  mortgagesOf,
  propertyRegistryOf,
  type CourtCustodyTerms,
} from '@aivilization/world';
import { mortgageSchedule } from '@aivilization/credit';
import {
  consentGate,
  consumed,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import {
  actingResident,
  actsFor,
  factsCommit,
  isCount,
  isName,
  isPositive,
  nowOf,
  partyExists,
  read,
  refuse,
} from './context';

/** The auction settings: the custody clause when the town has one, else the same defaults. */
function auctionSettings(
  context: FeatureOperationContext,
): Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'> {
  const custody = context.definition.w3?.custody;
  return {
    auctionStepBps: custody?.auctionStepBps ?? 1_000,
    minimumListingWindowMs: custody?.minimumListingWindowMs ?? 7 * 86_400_000,
  };
}

export const mortgageAuctionId = (mortgageId: string): string => `auction:mortgage:${mortgageId}`;

export function mortgageIssue(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = context.definition.w3?.mortgage;
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['propertyId'])) return refuse('mortgage:propertyId');
  const world = context.state.world;
  const record = propertyRegistryOf(world).records[p['propertyId']];
  if (record === undefined) return refuse('mortgage:unknown-collateral');
  const counterpartyId = p['counterpartyId'];
  if (!partyExists(world, counterpartyId)) return refuse('mortgage:unknown-counterparty');
  if (!isPositive(p['principal'])) return refuse('mortgage:principal');
  const annualRateBps = p['annualRateBps'] ?? clause.annualRateBps;
  const installmentCount = p['installmentCount'] ?? clause.installmentCount;
  const termMonths = p['termMonths'] ?? clause.termMonths;
  if (
    typeof annualRateBps !== 'number' ||
    !Number.isSafeInteger(annualRateBps) ||
    annualRateBps < 0
  )
    return refuse('mortgage:annualRateBps');
  if (!isCount(installmentCount)) return refuse('mortgage:installmentCount');
  if (!isCount(termMonths)) return refuse('mortgage:termMonths');
  const asBorrower = actsFor(context, record.holderId);
  if (!asBorrower && counterpartyId !== record.holderId)
    return refuse('mortgage:borrower-not-a-party');
  const borrowerId = record.holderId;
  const lenderId = asBorrower ? counterpartyId : context.actorId;
  const mortgageId = isName(p['mortgageId'])
    ? p['mortgageId']
    : `mortgage:${record.propertyId}:${lenderId}`;
  const agreed = {
    mortgageId,
    lenderId,
    borrowerId,
    collateralId: record.propertyId,
    principal: p['principal'],
    annualRateBps,
    installmentCount,
    termMonths,
  };
  const gate = consentGate(
    context,
    'mortgage.issue',
    actingResident(world, asBorrower ? lenderId : borrowerId),
    agreed,
  );
  if (!gate.ready) return gate.outcome;
  const handled = handleMortgageIssue({
    projection: world,
    clause,
    publicLender: false,
    terms: {
      version: 'mortgage-v1',
      ...agreed,
      minimumEquityBps: clause.minimumEquityBps,
      marginCallRequiresComparable: true,
      startedAt: nowOf(context),
    },
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.mortgage-issue', handled.facts, handled.data, {
    featureConsents: consumed(gate.own, gate.other, context.state),
  });
}

export function mortgageEnforce(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.mortgage === undefined) return refuse('feature-not-defined');
  const mortgageId = context.payload['mortgageId'];
  if (!isName(mortgageId)) return refuse('mortgage:mortgageId');
  const record = mortgagesOf(context.state.world).mortgages[mortgageId];
  const lenderId =
    record !== undefined && actsFor(context, record.terms.lenderId)
      ? record.terms.lenderId
      : context.actorId;
  const handled = handleMortgageEnforce({
    projection: context.state.world,
    mortgageId,
    lenderId,
    auctionId: mortgageAuctionId(mortgageId),
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.mortgage-enforce', handled.facts, handled.data);
}

export function mortgageBuy(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.mortgage === undefined) return refuse('feature-not-defined');
  const mortgageId = context.payload['mortgageId'];
  if (!isName(mortgageId)) return refuse('mortgage:mortgageId');
  const world = context.state.world;
  const handled = handleMortgageAuctionSale({
    projection: world,
    mortgageId,
    buyerId: context.actorId,
    auction: createMortgageLadderAuctionPort(world, auctionSettings(context), nowOf(context)),
    transferId: `auction-sale:${context.requestId}`,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.mortgage-buy', handled.facts, handled.data);
}

/** The caller's own mortgages, as lender or borrower, with their schedules. */
export function mortgageRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.mortgage === undefined) return refuse('feature-not-defined');
  const world = context.state.world;
  const auction = createMortgageLadderAuctionPort(world, auctionSettings(context), nowOf(context));
  return read({
    mortgages: Object.values(mortgagesOf(world).mortgages)
      .filter(
        (record) =>
          actsFor(context, record.terms.lenderId) || actsFor(context, record.terms.borrowerId),
      )
      .map((record) => ({
        ...record,
        schedule: mortgageSchedule(record.terms).slice(
          record.paidInstallments,
          record.paidInstallments + 3,
        ),
        ...(record.enforcement === undefined
          ? {}
          : { auction: auction.readingFor(record.enforcement.auctionId) }),
      })),
  });
}
