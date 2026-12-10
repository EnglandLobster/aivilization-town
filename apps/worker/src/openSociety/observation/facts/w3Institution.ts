/**
 * W3 block Ⅰ's observation translator (empty Wave 0 module).
 *
 * Custody, insolvency, assignments, covenants, the constitution and public debt become neutral
 * facts in the v5 stream. The translator is split by block so the blocks never edit one file. Wave 0
 * recognizes its event types but emits no fact yet; the block fills this module.
 */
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
  'LedgerEntryCommitted',
]);

export function isW3InstitutionObservedType(type: string): boolean {
  return W3_INSTITUTION_OBSERVED_EVENT_TYPES.has(type);
}

/** Wave 0: recognized but not yet translated; the block fills the fact mapping. */
export function translateW3InstitutionFact(input: W3TranslateInput): W3TranslateResult {
  void input;
  return { recognized: true, facts: [], untranslated: true };
}
