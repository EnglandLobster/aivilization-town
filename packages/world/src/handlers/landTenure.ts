/**
 * `land-tenure-v1` world handler (W1 Track E): the application edge around the pure land-tenure
 * decisions. It parses a command, asks the owning context's lien port whether a pledged lease may
 * move, delegates every rule to `@aivilization/premises`, and attaches the one balanced money
 * movement a grant premium or a paid rent needs. It decides nothing about land, rent or breach
 * itself.
 */
import { reasonOfError, type RefusalReason, refusalCodeOf } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { DueSchedule } from '@aivilization/authority';
import {
  applyLandLeaseEvent,
  type LandLeaseEvent,
  type LandTenureLedger,
} from '@aivilization/premises';
import type { LienPort } from '../ports';
import {
  assertPublicLandTenureTerms,
  publicParameterRevision,
  type PublicLandTenureTerms,
  type PublicParameterDecision,
  type PublicParameterWorld,
  type PublicProposal,
} from '@aivilization/governance';

/** A public decision's land-grant policy must still be inside the code bounds when it executes. */
export function decideLandTenureAction(
  world: PublicParameterWorld,
  proposal: PublicProposal,
): PublicParameterDecision<PublicLandTenureTerms> {
  const action = proposal.action;
  if (action.kind !== 'set-land-tenure')
    return { accepted: false, reason: 'public-action-kind-mismatch' };
  const expected = publicParameterRevision(
    world.publicGovernance?.authority.proposals ?? {},
    'set-land-tenure',
  );
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'public-parameter-revision-conflict' };
  try {
    assertPublicLandTenureTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: refusalCodeOf(reasonOfError(error)),
    };
  }
  return { accepted: true, action: structuredClone(action.terms) };
}
