/**
 * `multi-branch-enterprise-v1`: branches, located stock and segment accounts (W4 Wave 0, D12).
 *
 * An enterprise registers premises it controls as branches. With two or more branches its stock is
 * held by location (`enterprise:<id>@<branchId>`): a sale at a place draws only that branch's
 * stock, and a transfer between branches is a W3 carriage process that takes real time. Segment
 * accounts post into the enterprise's double-entry ledger and fold into a consolidated report; a
 * branch manager is a scoped grant. There is no business-format whitelist: a wholesale hub is a
 * storage branch.
 *
 * Types, version constants and structural validators only.
 */

export const MULTI_BRANCH_ENTERPRISE_VERSION = 'multi-branch-enterprise-v1' as const;
export type MultiBranchEnterpriseVersion = typeof MULTI_BRANCH_ENTERPRISE_VERSION;

/** The stock holder of one branch once an enterprise has two or more (D12). */
export const branchStockHolderId = (enterpriseId: string, branchId: string): string =>
  `enterprise:${enterpriseId}@${branchId}`;

/** The single stock pool of an enterprise with fewer than two branches. */
export const enterpriseStockHolderId = (enterpriseId: string): string =>
  `enterprise:${enterpriseId}`;

/** The named refusals of branch operations. */
export const BRANCH_REFUSALS = [
  'branch:premises-not-controlled',
  'branch:stock-in-transit',
  'branch:not-a-branch-manager',
  'branch:last-branch',
  // Block Ⅱ (append-only).
  'branch:unknown-branch',
  'branch:place-already-branch',
  'branch:maximum-branches',
  'branch:not-the-owner',
  'branch:head-branch',
  'branch:stock-remains',
  'branch:insufficient-stock',
  'branch:not-located',
  'branch:same-branch',
  'branch:unknown-manager',
  'branch:no-route',
  'branch:unknown-transfer',
] as const;
export type BranchRefusal = (typeof BRANCH_REFUSALS)[number];

/** `w4.branches`. */
export type MultiBranchEnterpriseTerms = {
  readonly version: typeof MULTI_BRANCH_ENTERPRISE_VERSION;
  /** Branches from which stock is held by location (D12: two). */
  readonly locatedStockFromBranches: number;
  readonly maximumBranches: number;
  /**
   * Block Ⅱ (append-only): the branch networks registered at the opening, the first branch of each
   * being its head. Founding registers them only for enterprises that exist.
   */
  readonly openingNetworks?: readonly {
    readonly enterpriseId: string;
    readonly branches: readonly { readonly branchId: string; readonly placeId: string }[];
  }[];
};

export type EnterpriseBranch = {
  readonly branchId: string;
  readonly enterpriseId: string;
  readonly placeId: string;
  readonly openedAt: number;
  readonly managerId?: string;
  readonly closedAt?: number;
};

/** One enterprise's branch network: the aggregate root (RFC W4 §4). */
export type BranchNetwork = {
  readonly version: typeof MULTI_BRANCH_ENTERPRISE_VERSION;
  readonly enterpriseId: string;
  readonly branches: Readonly<Record<string, EnterpriseBranch>>;
  /**
   * Block Ⅱ (append-only): the stock each non-head branch holds (`enterprise:<id>@<branchId>`). The
   * head branch's stock is the enterprise's own inventory, so every existing path keeps working.
   */
  readonly located?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Block Ⅱ (append-only): transfers on the road, neither at the source nor at the destination. */
  readonly transfers?: Readonly<Record<string, BranchTransferRecord>>;
  /** Block Ⅱ (append-only): segment revenue and costs each branch committed. */
  readonly segments?: Readonly<Record<string, BranchSegmentReport>>;
};

/** One transfer between two branches of the same enterprise. */
export type BranchTransferRecord = {
  readonly transferId: string;
  readonly fromBranchId: string;
  readonly toBranchId: string;
  readonly lines: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly dispatchedAt: number;
  readonly arrivesAt: number;
  readonly receivedAt?: number;
};

/** A consolidated report is the sum of the segments, to the cent. */
export type BranchSegmentReport = {
  readonly branchId: string;
  readonly revenue: number;
  readonly costs: number;
};

const isList = (value: unknown): boolean => Array.isArray(value);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isList(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-multi-branch-terms:<detail>`. */
export function assertMultiBranchEnterpriseTerms(terms: MultiBranchEnterpriseTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-multi-branch-terms:shape');
  if (terms.version !== MULTI_BRANCH_ENTERPRISE_VERSION)
    throw new Error('invalid-multi-branch-terms:version');
  if (!Number.isSafeInteger(terms.locatedStockFromBranches) || terms.locatedStockFromBranches < 2)
    throw new Error('invalid-multi-branch-terms:located-from');
  if (
    !Number.isSafeInteger(terms.maximumBranches) ||
    terms.maximumBranches < terms.locatedStockFromBranches
  )
    throw new Error('invalid-multi-branch-terms:maximum');
  if (terms.openingNetworks !== undefined) {
    if (!isList(terms.openingNetworks)) throw new Error('invalid-multi-branch-terms:opening');
    const enterprises = new Set<string>();
    for (const network of terms.openingNetworks) {
      if (
        !isRecord(network) ||
        !isName(network.enterpriseId) ||
        enterprises.has(network.enterpriseId)
      )
        throw new Error('invalid-multi-branch-terms:opening-network');
      enterprises.add(network.enterpriseId);
      if (
        !isList(network.branches) ||
        network.branches.length === 0 ||
        network.branches.length > terms.maximumBranches
      )
        throw new Error(`invalid-multi-branch-terms:opening-branches:${network.enterpriseId}`);
      const ids = new Set<string>();
      const places = new Set<string>();
      for (const branch of network.branches) {
        if (
          !isRecord(branch) ||
          !isName(branch.branchId) ||
          !isName(branch.placeId) ||
          ids.has(branch.branchId) ||
          places.has(branch.placeId)
        )
          throw new Error(`invalid-multi-branch-terms:opening-branch:${network.enterpriseId}`);
        ids.add(branch.branchId);
        places.add(branch.placeId);
      }
    }
  }
}

/** Throws `invalid-branch-network:<detail>`. */
export function assertBranchNetwork(network: BranchNetwork): void {
  if (!isRecord(network)) throw new Error('invalid-branch-network:shape');
  if (network.version !== MULTI_BRANCH_ENTERPRISE_VERSION)
    throw new Error('invalid-branch-network:version');
  if (!isName(network.enterpriseId)) throw new Error('invalid-branch-network:enterprise');
  if (!isRecord(network.branches)) throw new Error('invalid-branch-network:branches');
  const places = new Set<string>();
  for (const [branchId, branch] of Object.entries(network.branches)) {
    if (!isRecord(branch) || branch.branchId !== branchId || !isName(branch.placeId))
      throw new Error(`invalid-branch-network:branch:${branchId}`);
    if (branch.enterpriseId !== network.enterpriseId)
      throw new Error(`invalid-branch-network:owner:${branchId}`);
    if (branch.closedAt === undefined) {
      if (places.has(branch.placeId))
        throw new Error(`invalid-branch-network:place-twice:${branchId}`);
      places.add(branch.placeId);
    }
  }
}
