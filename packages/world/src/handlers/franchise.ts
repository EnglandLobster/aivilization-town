/**
 * `franchise-v1` at the world boundary (RFC W3 §4 D9, invariant 8: commerce at maximum freedom).
 *
 * A template is a resident's own composition of the commercial-freedom primitives; an agreement is
 * voluntary on both sides (the consent gate runs before this) with a fee paid at signing and a
 * royalty on the outlet's committed takings; the outlet is the franchisee's own custom venue; the
 * public "加盟 X" sign is posted only inside the agreement window and comes down at its end. No
 * format, chain size or price is ever required: anyone may open the same shop without a template.
 */
import { roundCents } from '@aivilization/economy';
import {
  decidePostFranchiseSign,
  emptyFranchiseSignBoard,
  franchiseSignsDue,
  type FranchiseSignBoard,
} from '@aivilization/commerce';
import {
  decideFormatTemplate,
  decideFranchiseAgreement,
  emptyFormatLedger,
  franchiseRoyalty,
  type FormatLedgerState,
  type FormatTemplate,
  type FranchiseAgreement,
  type FranchiseCeilings,
} from '@aivilization/knowledge';
import type { WorldProjection } from '../projection';
import { commerceFreedomStateOf } from '../w2bCommerceApplier';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

export function formatsOf(projection: WorldProjection): FormatLedgerState {
  return w3PropertyStateOf(projection).formats ?? emptyFormatLedger();
}

export function franchiseSignsOf(projection: WorldProjection): FranchiseSignBoard {
  return w3PropertyStateOf(projection).signs ?? emptyFranchiseSignBoard();
}

export function handleFormatTemplateRegister(input: {
  readonly projection: WorldProjection;
  readonly template: FormatTemplate;
  readonly registrantId: string;
}): W3PropertyHandlerResult {
  const decision = decideFormatTemplate({
    state: formatsOf(input.projection),
    template: input.template,
    registrantId: input.registrantId,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted(
    [
      {
        type: 'FormatTemplateRegistered',
        payload: { template: input.template, registrantId: input.registrantId },
      },
    ],
    { templateId: input.template.templateId },
  );
}

export function handleFranchiseAgree(input: {
  readonly projection: WorldProjection;
  readonly agreement: FranchiseAgreement;
  readonly ceilings: FranchiseCeilings;
}): W3PropertyHandlerResult {
  const decision = decideFranchiseAgreement({
    state: formatsOf(input.projection),
    agreement: input.agreement,
    ceilings: input.ceilings,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const agreement = decision.value;
  let transaction;
  if (agreement.franchiseFee > 0) {
    if (
      (propertyPartyBalance(input.projection, agreement.franchiseeId) ?? 0) + 1e-9 <
      agreement.franchiseFee
    )
      return w3Refused('franchise:franchisee-cannot-pay');
    transaction = balancedTransaction(`${agreement.agreementId}:fee`, 'franchise-fee', [
      {
        account: propertyPartyAccount(input.projection, agreement.franchiseeId),
        amount: -agreement.franchiseFee,
      },
      {
        account: propertyPartyAccount(input.projection, agreement.franchisorId),
        amount: agreement.franchiseFee,
      },
    ]);
  }
  return w3Accepted(
    [
      {
        type: 'FranchiseAgreed',
        payload: { agreement, ...(transaction === undefined ? {} : { transaction }) },
      },
    ],
    { agreementId: agreement.agreementId },
  );
}

/** The franchisee posts the sign on its own venue, inside the window. */
export function handleFranchiseSignPost(input: {
  readonly projection: WorldProjection;
  readonly signId: string;
  readonly agreementId: string;
  readonly outletId: string;
  readonly posterId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const agreement = formatsOf(input.projection).agreements[input.agreementId];
  const venue = commerceFreedomStateOf(input.projection)?.venues.venues[input.outletId];
  const decision = decidePostFranchiseSign({
    board: franchiseSignsOf(input.projection),
    signId: input.signId,
    outletId: input.outletId,
    posterId: input.posterId,
    agreement,
    outletHeldByFranchisee:
      venue !== undefined && venue.active && venue.ownerId === agreement?.franchiseeId,
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted([{ type: 'FranchiseSignPosted', payload: { sign: decision.sign } }], {
    signId: input.signId,
    validTo: decision.sign.validTo,
  });
}

/** The outlet's committed takings inside the agreement window up to `at` (bookings × price). */
export function franchiseOutletTakings(
  projection: WorldProjection,
  agreement: FranchiseAgreement,
  at: number,
): number {
  const signs = Object.values(franchiseSignsOf(projection).signs).filter(
    (sign) => sign.agreementId === agreement.agreementId,
  );
  const venues = commerceFreedomStateOf(projection)?.venues;
  if (venues === undefined) return 0;
  let takings = 0;
  for (const sign of signs) {
    const venue = venues.venues[sign.outletId];
    if (venue === undefined) continue;
    // Committed by `at` and inside the agreement window `[startsAt, endsAt)`.
    const count = (venues.bookings[sign.outletId] ?? []).filter(
      (booking) =>
        booking.bookedAt >= agreement.startsAt &&
        booking.bookedAt < agreement.endsAt &&
        booking.bookedAt <= at,
    ).length;
    takings += count * venue.unitPrice;
  }
  return roundCents(takings);
}

/** Pays the royalty on the takings not yet covered by an earlier payment. */
export function handleFranchiseRoyalty(input: {
  readonly projection: WorldProjection;
  readonly agreementId: string;
  readonly actorId: string;
  readonly at: number;
  readonly transactionId: string;
}): W3PropertyHandlerResult {
  const agreement = formatsOf(input.projection).agreements[input.agreementId];
  if (agreement === undefined) return w3Refused('franchise:unknown-agreement');
  if (input.actorId !== agreement.franchiseeId && input.actorId !== agreement.franchisorId)
    return w3Refused('franchise:not-a-party');
  const through = franchiseOutletTakings(input.projection, agreement, input.at);
  const sales = roundCents(through - agreement.salesReported);
  if (sales <= 0) return w3Refused('franchise:no-new-takings');
  const royalty = franchiseRoyalty(agreement, sales);
  if (royalty <= 0) return w3Refused('franchise:no-royalty-due');
  if ((propertyPartyBalance(input.projection, agreement.franchiseeId) ?? 0) + 1e-9 < royalty)
    return w3Refused('franchise:franchisee-cannot-pay');
  const transaction = balancedTransaction(input.transactionId, 'franchise-royalty', [
    { account: propertyPartyAccount(input.projection, agreement.franchiseeId), amount: -royalty },
    { account: propertyPartyAccount(input.projection, agreement.franchisorId), amount: royalty },
  ]);
  if (transaction === undefined) return w3Refused('franchise:no-royalty-due');
  return w3Accepted(
    [
      {
        type: 'FranchiseRoyaltyPaid',
        payload: {
          agreementId: agreement.agreementId,
          salesThrough: through,
          sales,
          royalty,
          transaction,
          at: input.at,
        },
      },
    ],
    { agreementId: agreement.agreementId, sales, royalty },
  );
}

/** The withdrawal facts due in `(from, to]`: each sign comes down at its agreement's end. */
export function franchiseSignWithdrawalFacts(
  projection: WorldProjection,
  from: number,
  to: number,
): readonly {
  readonly type: 'FranchiseSignWithdrawn';
  readonly payload: { signId: string; at: number };
}[] {
  return franchiseSignsDue(franchiseSignsOf(projection), from, to).map((due) => ({
    type: 'FranchiseSignWithdrawn' as const,
    payload: { signId: due.signId, at: due.at },
  }));
}
