/**
 * The two W4 cross-block ports (W4 Wave 0, RFC W4 §6 S5). Every other cross-context answer reuses
 * the ten W3 ports.
 *
 * - `TaxClaimPort` (block Ⅱ → block Ⅰ): the outstanding tax claims against a debtor, for the tax
 *   tier of `insolvency-procedure-v2`.
 * - `LocatedStockPort` (block Ⅱ → block Ⅰ): which holder keeps an enterprise's stock at a place,
 *   for pledge enforcement on a multi-branch enterprise.
 *
 * The interfaces are frozen here; `w4PortBindings.ts` composes the real bindings over committed
 * state.
 */

/** One outstanding tax claim; the cents and the committed fact it rests on. */
export type TaxClaimReading = {
  readonly claimId: string;
  readonly cents: number;
  readonly factId: string;
};

export type TaxClaimPort = {
  outstandingTaxClaims(debtorId: string, at: number): readonly TaxClaimReading[];
};

export type LocatedStockPort = {
  /** `enterprise:<id>` for a single pool; `enterprise:<id>@<branchId>` once located (D12). */
  stockHolderOf(enterpriseId: string, placeId: string): string;
};

export type W4Ports = {
  readonly taxClaims: TaxClaimPort;
  readonly locatedStock: LocatedStockPort;
};
