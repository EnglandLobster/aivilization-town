import type { PartnerChange, Share } from '@aivilization/enterprise';

/** The operation a holders' decision is run and signed as (`firmDecisions.ts`). */
export const FIRM_DECISION = 'firm.decide';

/** The whole table of who holds what from now on, who runs it, and up to what alone. */
type Holding = {
  /** Everybody who holds a share before or after, with the money they put in or take out now. */
  readonly rows: readonly PartnerChange[];
  readonly managerId: string;
  readonly soloLimit?: number;
};

export type FirmDecision = { readonly enterpriseId: string } & (
  | (Holding & {
      readonly act: 'found';
      readonly name: string;
      readonly occupationName: string;
      readonly placeId?: string;
      readonly industryTag?: string;
    })
  | (Holding & {
      readonly act: 'partners';
      /** Who held what when this was written: a table for other holders is not this one. */
      readonly before: readonly Share[];
      /** Who manages after (passive holders outside it); absent: unchanged or all holders. */
      readonly managingIds?: readonly string[];
    })
  /** `to` as money is paid in this town: a person, `enterprise:<id>` or `public`. */
  | {
      readonly act: 'pay';
      readonly to: string;
      readonly cents: number;
      readonly purpose?: string;
      /** The offer it is paid for, where whoever pays said so. */
      readonly forId?: string;
    }
  | { readonly act: 'dividend'; readonly cents: number }
  | {
      readonly act: 'borrow';
      readonly cents: number;
      readonly collateralRef?: string;
      readonly collateralQuantity?: number;
      readonly guarantorId?: string;
    }
  | { readonly act: 'loan_repay'; readonly cents: number; readonly loanId?: string }
  | { readonly act: 'close' }
);
