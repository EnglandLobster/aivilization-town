/**
 * The two W4 cross-block ports (W4 Wave 0, RFC W4 §6 S5). Every other cross-context answer reuses
 * the ten W3 ports.
 *
 * - `TaxClaimPort` (block Ⅱ → block Ⅰ): the outstanding tax claims against a debtor, for the tax
 *   tier of `insolvency-procedure-v2`.
 * - `LocatedStockPort` (block Ⅱ → block Ⅰ): which holder keeps an enterprise's stock at a place,
 *   for pledge enforcement on a multi-branch enterprise.
 *
 * The interfaces are frozen here with deterministic doubles; `w4PortBindings.ts` composes them in
 * Wave 0 and W4.F swaps in the real bindings. The doubles take only construction data and each
 * call's arguments: no clock, no randomness, no I/O.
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

export const W4_PORT_NAMES = [
  'taxClaims',
  'locatedStock',
] as const satisfies readonly (keyof W4Ports)[];

export type W4PortDoubleOptions = {
  /** W3's existing tax-claim sources by debtor (the double's whole answer). */
  readonly taxClaims?: Readonly<
    Record<string, readonly (TaxClaimReading & { readonly at?: number })[]>
  >;
  /** `enterpriseId/placeId` → holder; absent: the single pool `enterprise:<id>`. */
  readonly locatedHolders?: Readonly<Record<string, string>>;
};

/** Deterministic doubles: the single stock pool and the construction-time tax claims. */
export function createW4PortDoubles(options: W4PortDoubleOptions = {}): W4Ports {
  const taxClaims = options.taxClaims ?? {};
  const locatedHolders = options.locatedHolders ?? {};
  return {
    taxClaims: {
      outstandingTaxClaims: (debtorId, at) =>
        (taxClaims[debtorId] ?? [])
          .filter((claim) => claim.at === undefined || claim.at <= at)
          .map(({ claimId, cents, factId }) => ({ claimId, cents, factId })),
    },
    locatedStock: {
      stockHolderOf: (enterpriseId, placeId) =>
        locatedHolders[`${enterpriseId}/${placeId}`] ?? `enterprise:${enterpriseId}`,
    },
  };
}
