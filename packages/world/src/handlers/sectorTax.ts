/**
 * `sector-tax-v1` world handler (W1 Track E): the application edge around the pure sector-tax
 * assessment. It maps the public action's terms onto the existing economy schedule, assesses one
 * process or good, and produces a balanced `AccountingTransaction` from the payer's own account
 * (an individual's agent account or a firm's enterprise account) to the treasury. Collection moves
 * existing money only: the circulating total is unchanged.
 *
 * The public setting itself is a `set-sector-tax` decision. Its revision and terms are derived
 * from committed proposals, so replay needs no second ledger.
 */
import {
  createMoneyTransfer,
  economicAccount,
  assessSectorTax,
  type AccountingTransaction,
  type SectorTaxPayer,
  type SectorTaxSchedule,
  type SectorTaxSubject,
} from '@aivilization/economy';
import {
  assertPublicSectorTaxTerms,
  publicParameterRevision,
  type PublicParameterDecision,
  type PublicParameterWorld,
  type PublicProposal,
  type PublicSectorTaxTerms,
} from '@aivilization/governance';

/** A public decision's sector-tax schedule must still be inside the code bounds when it executes. */
export function decideSectorTaxAction(
  world: PublicParameterWorld,
  proposal: PublicProposal,
): PublicParameterDecision<PublicSectorTaxTerms> {
  const action = proposal.action;
  if (action.kind !== 'set-sector-tax')
    return { accepted: false, reason: 'public-action-kind-mismatch' };
  const expected = publicParameterRevision(
    world.publicGovernance?.authority.proposals ?? {},
    'set-sector-tax',
  );
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'public-parameter-revision-conflict' };
  try {
    assertPublicSectorTaxTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : 'invalid-public-sector-tax',
    };
  }
  return { accepted: true, action: structuredClone(action.terms) };
}

/** The schedule in force: the latest executed public decision, else the definition's seed. */
export function sectorTaxScheduleOf(
  world: PublicParameterWorld,
  seed: SectorTaxSchedule,
): SectorTaxSchedule {
  let latest: PublicProposal | undefined;
  for (const proposal of Object.values(world.publicGovernance?.authority.proposals ?? {})) {
    if (proposal.status !== 'executed' || proposal.action.kind !== 'set-sector-tax') continue;
    if (
      latest === undefined ||
      (proposal.executedAt ?? 0) > (latest.executedAt ?? 0) ||
      ((proposal.executedAt ?? 0) === (latest.executedAt ?? 0) && proposal.id > latest.id)
    )
      latest = proposal;
  }
  if (latest === undefined || latest.action.kind !== 'set-sector-tax') return seed;
  return {
    version: 'sector-tax-v1',
    currency: latest.action.terms.currency,
    items: latest.action.terms.items.map((item) => ({ ...item })),
  };
}

export type SectorTaxCharge = {
  readonly version: 'sector-tax-v1';
  readonly assessmentId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rateBps: number;
  readonly amount: number;
  readonly payerKind: SectorTaxPayer['kind'];
  readonly payerId: string;
  readonly treasuryAccountId: string;
  readonly at: number;
  readonly transaction?: AccountingTransaction;
};

export type SectorTaxChargeResult =
  | { readonly accepted: true; readonly charge: SectorTaxCharge }
  | { readonly accepted: false; readonly reason: string };

/**
 * Collect one assessment. A zero assessment (at or below the threshold, an untaxed tag) produces
 * no transaction and no event: there is nothing to record, and a zero-amount accounting entry is
 * invalid. The caller commits the returned charge as its event.
 */
export function chargeSectorTax(input: {
  readonly schedule: SectorTaxSchedule;
  readonly assessmentId: string;
  readonly subject: SectorTaxSubject;
  readonly payer: SectorTaxPayer;
  readonly treasuryAccountId: string;
  readonly at: number;
}): SectorTaxChargeResult {
  const decision = assessSectorTax({ schedule: input.schedule, subject: input.subject });
  if (decision.status === 'rejected') return { accepted: false, reason: decision.reason };
  const assessment = decision.assessment;
  if (assessment.amount === 0)
    return {
      accepted: true,
      charge: {
        version: 'sector-tax-v1',
        assessmentId: input.assessmentId,
        industryTag: assessment.industryTag,
        base: assessment.base,
        threshold: assessment.threshold,
        rateBps: assessment.rateBps,
        amount: 0,
        payerKind: input.payer.kind,
        payerId: input.payer.id,
        treasuryAccountId: input.treasuryAccountId,
        at: input.at,
      },
    };
  const transaction = createMoneyTransfer({
    transactionId: `${input.assessmentId}:sector-tax`,
    reason: 'sector-tax',
    from: economicAccount(input.payer.kind, input.payer.id),
    to: economicAccount('treasury', input.treasuryAccountId),
    amount: assessment.amount,
  });
  return {
    accepted: true,
    charge: {
      version: 'sector-tax-v1',
      assessmentId: input.assessmentId,
      industryTag: assessment.industryTag,
      base: assessment.base,
      threshold: assessment.threshold,
      rateBps: assessment.rateBps,
      amount: assessment.amount,
      payerKind: input.payer.kind,
      payerId: input.payer.id,
      treasuryAccountId: input.treasuryAccountId,
      at: input.at,
      transaction,
    },
  };
}

/** The treasury account id a town names; kept out of the decision so content stays data. */
export function treasuryAccountForTown(townId: string): string {
  return townId;
}
