/**
 * `sector-tax` world handler: the application edge around the pure unified sector-tax/subsidy
 * schedule. It maps the public action's terms onto the economy schedule, assesses one process or
 * good, and produces a balanced `AccountingTransaction` from the payer's own account (an
 * individual's agent account or a firm's enterprise account) to the treasury. Collection moves
 * existing money only: the circulating total is unchanged.
 *
 * The public setting itself is a `set-sector-tax` decision. Its revision and terms are derived
 * from committed proposals, so replay needs no second ledger.
 */
import { reasonOfError, type RefusalReason, refusalCodeOf } from '@aivilization/sim-core';
import {
  SECTOR_TAX_VERSION,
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
    world.publicGovernance?.authority.offices?.acts,
  );
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'public-parameter-revision-conflict' };
  try {
    assertPublicSectorTaxTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: refusalCodeOf(reasonOfError(error)),
    };
  }
  return { accepted: true, action: structuredClone(action.terms) };
}

/** The schedule in force: the latest executed public decision or in-force office act, else the definition's seed. */
export function sectorTaxScheduleOf(
  world: PublicParameterWorld,
  seed: SectorTaxSchedule,
): SectorTaxSchedule {
  let latestTerms: PublicSectorTaxTerms | undefined;
  let latestAt = -1;
  let latestId = '';
  for (const proposal of Object.values(world.publicGovernance?.authority.proposals ?? {})) {
    if (proposal.status !== 'executed' || proposal.action.kind !== 'set-sector-tax') continue;
    const at = proposal.executedAt ?? 0;
    if (latestTerms === undefined || at > latestAt || (at === latestAt && proposal.id > latestId)) {
      latestTerms = proposal.action.terms;
      latestAt = at;
      latestId = proposal.id;
    }
  }
  for (const act of Object.values(world.publicGovernance?.authority.offices?.acts ?? {})) {
    if (act.status !== 'in-force' || act.action.kind !== 'set-sector-tax') continue;
    const at = act.tookEffectAt ?? act.at;
    if (latestTerms === undefined || at > latestAt || (at === latestAt && act.id > latestId)) {
      latestTerms = act.action.terms;
      latestAt = at;
      latestId = act.id;
    }
  }
  if (latestTerms === undefined) return seed;
  return {
    version: SECTOR_TAX_VERSION,
    items: latestTerms.items.map((item) => ({
      industryTag: item.industryTag,
      rate: item.rate,
      threshold: item.threshold,
      ...(item.budgetAccountId === undefined ? {} : { budgetAccountId: item.budgetAccountId }),
    })),
  };
}

export type SectorTaxCharge = {
  readonly version: typeof SECTOR_TAX_VERSION;
  readonly assessmentId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  readonly amount: number;
  readonly payerKind: SectorTaxPayer['kind'];
  readonly payerId: string;
  readonly treasuryAccountId: string;
  readonly at: number;
  readonly transaction?: AccountingTransaction;
};

export type SectorTaxChargeResult =
  | { readonly accepted: true; readonly charge: SectorTaxCharge }
  | { readonly accepted: false; readonly reason: RefusalReason };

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
        version: SECTOR_TAX_VERSION,
        assessmentId: input.assessmentId,
        industryTag: assessment.industryTag,
        base: assessment.base,
        threshold: assessment.threshold,
        rate: assessment.rate,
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
      version: SECTOR_TAX_VERSION,
      assessmentId: input.assessmentId,
      industryTag: assessment.industryTag,
      base: assessment.base,
      threshold: assessment.threshold,
      rate: assessment.rate,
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
