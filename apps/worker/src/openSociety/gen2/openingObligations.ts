import { refusalCodeOf } from '@aivilization/sim-core';
import {
  applyAgreementEvents,
  EMPTY_AGREEMENTS_STATE,
  proposeAgreement,
  respondToAgreement,
  type AgreementEvent,
  type AgreementLeg,
  type AgreementsState,
  type Obligation,
} from '@aivilization/agreements';
import { roundCents } from '@aivilization/economy';
import { openingHomeName } from '../housing/homeNames';
import { openingTownLeases } from '../housing/townLeases';
import type { OpenSocietyManifest } from '../types';
import type { OpeningTenancy, OpeningObligation, TownDefinition } from '@aivilization/world';

const HOUR_MS = 3_600_000;
const MONTH_MS = 30 * 86_400_000;

const YEAR_MS = 365 * 86_400_000;

/**
 * What an opening debt comes to at its due instant: the principal plus simple interest at its
 * annual rate from the opening (instant 0) to the due instant, in whole cents.
 */
export function openingAmountDueCents(obligation: OpeningObligation): number {
  const interest = (obligation.principal * obligation.interestRateBps * obligation.dueAt) / 10_000;
  return roundCents(obligation.principal + interest / YEAR_MS);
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

/**
 * `opening-tenure-v1`: a tenancy the town opens with, as the accepted rent agreement it is (the
 * `rent` template's shape: the landlord lets the tenant stay until the end of the term, the tenant
 * pays each month's rent when it falls due). Accepted at the opening instant, so its obligations
 * are the agreements-v1 obligations every rent agreement makes: a month unpaid past its grace is a
 * default either side sees, and a landlord who turns the tenant out early owes the stay.
 */
export function openingTenancyEvents(
  definition: TownDefinition | undefined,
  state: AgreementsState,
): readonly AgreementEvent[] {
  const tenancies = definition?.gen2?.tenure?.tenancies ?? [];
  const terms = definition?.gen2?.agreements;
  if (definition === undefined || tenancies.length === 0 || terms === undefined) return [];
  const rules = {
    maxOpenProposals: Number.MAX_SAFE_INTEGER,
    defaultProposalMs: HOUR_MS,
    maxProposalMs: HOUR_MS,
    graceMs: terms.defaultGraceHours * HOUR_MS,
    answerMs: terms.answerHours * HOUR_MS,
    remedies: terms.remedies,
  };
  const events: AgreementEvent[] = [];
  let running = state;
  for (const tenancy of tenancies) {
    const proposed = proposeAgreement({
      state: running,
      rules,
      id: tenancy.id,
      at: 0,
      proposerId: tenancy.landlordId,
      counterpartyIds: [tenancy.tenantId],
      templateId: 'rent',
      text: tenancyText(definition, tenancy),
      legs: tenancyLegs(definition, tenancy),
    });
    if (!proposed.ok)
      throw new Error(`opening-tenancy:${tenancy.id}:${refusalCodeOf(proposed.reason)}`);
    running = applyAgreementEvents(running, proposed.events);
    const accepted = respondToAgreement({
      state: running,
      rules,
      agreementId: tenancy.id,
      actorId: tenancy.tenantId,
      accept: true,
      at: 0,
    });
    if (!accepted.ok)
      throw new Error(`opening-tenancy:${tenancy.id}:${refusalCodeOf(accepted.reason)}`);
    running = applyAgreementEvents(running, accepted.events);
    events.push(...proposed.events, ...accepted.events);
  }
  return events;
}

const yuan = (cents: number) => `${cents / 100} 元`;
function tenancyText(definition: TownDefinition, t: OpeningTenancy): string {
  return `开局租约：房东 ${t.landlordId} 把自己的房子 ${openingHomeName(definition, t.parcelId)} 租给 ${t.tenantId} 住，月租 ${yuan(t.monthlyRent)}，每 30 天交一次${t.arrearsObligationId === undefined ? '' : `；此前欠下的房租另记在 ${t.arrearsObligationId}`}`;
}
function tenancyLegs(definition: TownDefinition, t: OpeningTenancy): AgreementLeg[] {
  const legs: AgreementLeg[] = [
    {
      kind: 'deed',
      from: t.landlordId,
      to: t.tenantId,
      text: `让对方住在 ${openingHomeName(definition, t.parcelId)} 到期满`,
      due: t.until,
    },
  ];
  for (let due = t.firstDueAt; due < t.until; due += MONTH_MS)
    legs.push({ kind: 'pay', from: t.tenantId, to: t.landlordId, amountCents: t.monthlyRent, due });
  return legs;
}

/** The agreements state a town founds with: its opening obligations, tenancies and the town's leases. */
export function foundingAgreementsState({
  townDefinition: definition,
  initialWorld,
}: Pick<OpenSocietyManifest, 'townDefinition' | 'initialWorld'>): AgreementsState {
  const obligations = applyAgreementEvents(
    EMPTY_AGREEMENTS_STATE,
    openingObligations(definition).map((obligation) => ({
      type: 'ObligationChanged' as const,
      change: 'created' as const,
      obligation,
    })),
  );
  const housed = applyAgreementEvents(obligations, openingTenancyEvents(definition, obligations));
  return openingTownLeases(initialWorld, definition, housed).reduce(
    (state, { events }) => applyAgreementEvents(state, events),
    housed,
  );
}
