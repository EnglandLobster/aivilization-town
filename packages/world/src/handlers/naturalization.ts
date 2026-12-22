/**
 * `naturalization-v1` world handler (W3 block Ⅲ, RFC W3 §4 D13, invariants 11–12).
 *
 * The handler measures a claim from the migrant's committed facts (arrival, employments, housing),
 * never from what the claimant says, and runs the society decision. A claim that meets the public
 * rule is registered by code in the same commit: the boundary wallet becomes a domestic account (a
 * capital transfer in, by exactly the wallet balance), and the person is a full resident who counts
 * in the population and the electorate. A claim that does not meet it is refused by name.
 */
import { refusal } from '@aivilization/sim-core';
import { createAccountingTransaction, economicAccount } from '@aivilization/economy';
import {
  decideNaturalization,
  measureNaturalizationClaim,
  type NaturalizationConditions,
} from '@aivilization/society';
import type { WorldProjection } from '../projection';
import type { NaturalizationClaimedPayload, NaturalizationRegisteredPayload } from '../w3Events';
import { cityMigrantOf } from './migrants';

export type NaturalizationPlan =
  | {
      readonly accepted: true;
      readonly claimed: NaturalizationClaimedPayload;
      readonly registered: NaturalizationRegisteredPayload;
    }
  | { readonly accepted: false; readonly reason: string };

export function planNaturalization(input: {
  readonly projection: WorldProjection;
  readonly visitorId: string;
  readonly claimId: string;
  readonly conditions: NaturalizationConditions;
  /** The caller's payload, checked only for private proofs the rule refuses to read. */
  readonly offered: Readonly<Record<string, unknown>>;
}): NaturalizationPlan {
  const migrant = cityMigrantOf(input.projection, input.visitorId);
  if (migrant === undefined)
    return { accepted: false, reason: refusal('naturalization:not-an-in-town-nonresident') };
  if (input.projection.agents[input.visitorId] !== undefined)
    return { accepted: false, reason: refusal('naturalization:already-resident') };
  const at = input.projection.clock.now;
  const claim = measureNaturalizationClaim({
    claimId: input.claimId,
    applicantId: input.visitorId,
    facts: {
      arrivedAt: migrant.arrivedAt,
      ...(migrant.housing === undefined
        ? {}
        : { housing: { since: migrant.housing.since, paidThrough: migrant.housing.paidThrough } }),
      employmentSpans: migrant.employments.map((employment) => ({
        from: employment.from,
        ...(employment.to === undefined ? {} : { to: employment.to }),
      })),
      factRefs: migrant.factRefs,
    },
    at,
  });
  const decision = decideNaturalization({
    claim,
    conditions: input.conditions,
    offered: input.offered,
  });
  if (!decision.accepted) return decision;
  const balance = Math.round(migrant.walletBalance);
  const transaction = createAccountingTransaction({
    transactionId: `${input.claimId}:wallet-to-domestic`,
    reason: 'naturalization-capital-transfer',
    entries: [
      { account: economicAccount('external', migrant.walletId), amount: -balance },
      { account: economicAccount('agent', input.visitorId), amount: balance },
    ],
  });
  return {
    accepted: true,
    claimed: { claim },
    registered: {
      claimId: input.claimId,
      residentId: input.visitorId,
      transaction,
      at,
      ...(migrant.housing === undefined ? {} : { residenceLocationId: migrant.housing.placeId }),
    },
  };
}
