/**
 * W3 block Ⅰ's `feature.invoke` operations: custody and judicial auctions, insolvency, assignable
 * claims, covenants, the constitution, public debt and spending, and the enterprise ledger.
 *
 * The table is split from the other two blocks so they never edit one file. No direct function and
 * no tool is added: every act is an operation of `feature.invoke` / `town feature`, listed only in a
 * town whose manifest enables its key, so the v0/v1/v2/v2b tool tables stay unchanged. Each
 * operation refuses a malformed or unauthorized call by a stable name and commits nothing then.
 */
import { manifestEnabledFeatures } from './featureCommandTool';
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import {
  auctionBuy,
  claimAssign,
  claimRead,
  covenantBreach,
  covenantEnforce,
  covenantRead,
  covenantRegister,
  covenantRelief,
  custodyRead,
  custodyRelease,
  ledgerPost,
  ledgerStatement,
} from './institutions/agreementOperations';
import {
  constitutionDecide,
  constitutionPropose,
  constitutionRead,
  constitutionVote,
  debtIssue,
  debtPlaceOutside,
  debtPropose,
  debtRead,
  debtSubscribe,
  publicSpend,
} from './institutions/governanceOperations';
import {
  insolvencyAccept,
  insolvencyClaim,
  insolvencyDismiss,
  insolvencyDistribute,
  insolvencyFile,
  insolvencyLiquidate,
  insolvencyPlan,
  insolvencyRead,
  insolvencyReview,
  insolvencyRule,
  insolvencyTally,
  insolvencyVote,
} from './institutions/insolvencyOperations';

/**
 * Every operation this block knows, with the feature key that enables it. The ledger is a W2a base
 * debt with no key of its own: its operations ride on `insolvency-procedure-v1` (the procedure
 * reads its inventory from the ledger) and also need the definition's `w3.enterpriseLedger` clause.
 */
export const W3_INSTITUTION_FEATURE_OPERATION_KEYS = {
  'custody.read': 'court-custody-v1',
  'custody.release': 'court-custody-v1',
  'auction.buy': 'court-custody-v1',
  'insolvency.file': 'insolvency-procedure-v1',
  'insolvency.accept': 'insolvency-procedure-v1',
  'insolvency.dismiss': 'insolvency-procedure-v1',
  'insolvency.claim': 'insolvency-procedure-v1',
  'insolvency.review': 'insolvency-procedure-v1',
  'insolvency.rule': 'insolvency-procedure-v1',
  'insolvency.plan': 'insolvency-procedure-v1',
  'insolvency.vote': 'insolvency-procedure-v1',
  'insolvency.tally': 'insolvency-procedure-v1',
  'insolvency.liquidate': 'insolvency-procedure-v1',
  'insolvency.distribute': 'insolvency-procedure-v1',
  'insolvency.read': 'insolvency-procedure-v1',
  'claim.assign': 'transferable-claims-v1',
  'claim.read': 'transferable-claims-v1',
  'covenant.register': 'restrictive-covenants-v1',
  'covenant.breach': 'restrictive-covenants-v1',
  'covenant.relief': 'restrictive-covenants-v1',
  'covenant.enforce': 'restrictive-covenants-v1',
  'covenant.read': 'restrictive-covenants-v1',
  'constitution.propose': 'constitution-grammar-v1',
  'constitution.vote': 'constitution-grammar-v1',
  'constitution.decide': 'constitution-grammar-v1',
  'constitution.read': 'constitution-grammar-v1',
  'debt.propose': 'public-debt-v1',
  'debt.issue': 'public-debt-v1',
  'debt.subscribe': 'public-debt-v1',
  'debt.place-outside': 'public-debt-v1',
  'debt.read': 'public-debt-v1',
  'public.spend': 'public-debt-v1',
  'ledger.post': 'insolvency-procedure-v1',
  'ledger.statement': 'insolvency-procedure-v1',
} as const;
export type W3InstitutionFeatureOperation = keyof typeof W3_INSTITUTION_FEATURE_OPERATION_KEYS;

/** The operation names, in table order. */
export const W3_INSTITUTION_OPERATION_NAMES: readonly string[] = Object.keys(
  W3_INSTITUTION_FEATURE_OPERATION_KEYS,
);

export function isW3InstitutionFeatureOperation(
  name: string,
): name is W3InstitutionFeatureOperation {
  return Object.hasOwn(W3_INSTITUTION_FEATURE_OPERATION_KEYS, name);
}

const OPERATIONS: Readonly<
  Record<
    W3InstitutionFeatureOperation,
    (context: FeatureOperationContext) => FeatureOperationOutcome
  >
> = {
  'custody.read': custodyRead,
  'custody.release': custodyRelease,
  'auction.buy': auctionBuy,
  'insolvency.file': insolvencyFile,
  'insolvency.accept': insolvencyAccept,
  'insolvency.dismiss': insolvencyDismiss,
  'insolvency.claim': insolvencyClaim,
  'insolvency.review': insolvencyReview,
  'insolvency.rule': insolvencyRule,
  'insolvency.plan': insolvencyPlan,
  'insolvency.vote': insolvencyVote,
  'insolvency.tally': insolvencyTally,
  'insolvency.liquidate': insolvencyLiquidate,
  'insolvency.distribute': insolvencyDistribute,
  'insolvency.read': insolvencyRead,
  'claim.assign': claimAssign,
  'claim.read': claimRead,
  'covenant.register': covenantRegister,
  'covenant.breach': covenantBreach,
  'covenant.relief': covenantRelief,
  'covenant.enforce': covenantEnforce,
  'covenant.read': covenantRead,
  'constitution.propose': constitutionPropose,
  'constitution.vote': constitutionVote,
  'constitution.decide': constitutionDecide,
  'constitution.read': constitutionRead,
  'debt.propose': debtPropose,
  'debt.issue': debtIssue,
  'debt.subscribe': debtSubscribe,
  'debt.place-outside': debtPlaceOutside,
  'debt.read': debtRead,
  'public.spend': publicSpend,
  'ledger.post': ledgerPost,
  'ledger.statement': ledgerStatement,
};

/**
 * Run one block-Ⅰ operation, or `undefined` for a name this block does not own. A key the town's
 * manifest does not enable is refused by name before any state is read; a thrown domain error is
 * a refusal, never a partial commit.
 */
export function runW3InstitutionFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW3InstitutionFeatureOperation(operation)) return undefined;
  const key = W3_INSTITUTION_FEATURE_OPERATION_KEYS[operation];
  if (!manifestEnabledFeatures(context.manifest).includes(key))
    return { kind: 'refused', reason: 'feature-not-enabled' };
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return {
      kind: 'refused',
      reason: error instanceof Error ? error.message : 'feature-operation-failed',
    };
  }
}
