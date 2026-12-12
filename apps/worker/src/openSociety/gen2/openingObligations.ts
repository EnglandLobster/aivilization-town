import {
  applyAgreementEvents,
  EMPTY_AGREEMENTS_STATE,
  type AgreementsState,
  type Obligation,
} from '@aivilization/agreements';
import type { OpeningObligation, TownDefinition } from '@aivilization/world';
import { centsOfYuan } from '../units/humanUnits';

const YEAR_MS = 365 * 86_400_000;

/**
 * What an opening debt comes to at its due instant: the principal plus simple interest at its
 * annual rate from the opening (instant 0) to the due instant, in whole cents.
 */
export function openingAmountDueCents(obligation: OpeningObligation): number {
  const interest = (obligation.principal * obligation.interestRateBps * obligation.dueAt) / 10_000;
  return centsOfYuan(obligation.principal + interest / YEAR_MS);
}

/**
 * `opening-circumstances-v1`: the obligations a town opens with, as agreements-v1 obligations whose
 * source is the opening (the money moved before the town's records begin, so none moves at
 * founding). Each settles at its due instant like any money obligation: from the debtor's cash
 * when it is there, retried through the grace, then a default fact, the debt still owed.
 */
export function openingObligations(definition: TownDefinition | undefined): readonly Obligation[] {
  const graceHours = definition?.gen2?.agreements?.defaultGraceHours ?? 24;
  return (definition?.gen2?.circumstances?.obligations ?? []).map((obligation) => ({
    id: obligation.contractId,
    source: { kind: 'opening', id: obligation.contractId },
    debtorId: obligation.debtorId,
    creditorId: obligation.creditorId,
    content: { kind: 'money', amountCents: openingAmountDueCents(obligation) },
    dueAt: obligation.dueAt,
    graceUntil: obligation.dueAt + graceHours * 3_600_000,
    status: 'open',
    createdAt: 0,
  }));
}

/** The agreements state a town founds with: its opening obligations, nothing else. */
export function foundingAgreementsState(definition: TownDefinition | undefined): AgreementsState {
  return applyAgreementEvents(
    EMPTY_AGREEMENTS_STATE,
    openingObligations(definition).map((obligation) => ({
      type: 'ObligationChanged' as const,
      change: 'created' as const,
      obligation,
    })),
  );
}
