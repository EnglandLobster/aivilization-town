import type {
  BalanceOfPaymentsReport,
  BalanceOfPaymentsSource,
  BoundaryFlowFold,
} from '@aivilization/economy';
import type { BalanceOfPaymentsPolicy } from './policy';

/**
 * The optional sub-projection a town with `balance-of-payments-v1` keeps. It is a fold over the
 * accounting entries of committed world events, not a second ledger: `world.moneySupply` remains
 * the only money supply and the report only explains its change.
 *
 * The field is absent in every town without the policy, so old state digests, journals and tool
 * tables keep their bytes.
 */
export type BalanceOfPaymentsState = {
  readonly policy: BalanceOfPaymentsPolicy;
  readonly source: BalanceOfPaymentsSource;
  readonly currency: string;
  readonly window: { readonly from: number; readonly to: number };
  readonly fold: BoundaryFlowFold;
  /** Circulating money created or destroyed since the manifest's `initialWorld`. */
  readonly moneySupplyChange: number;
};

/** The report the government app serves; derived from the fold, never stored twice. */
export type BalanceOfPaymentsView = {
  readonly report: BalanceOfPaymentsReport;
};
