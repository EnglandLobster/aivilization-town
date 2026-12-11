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
] as const;
export type BranchRefusal = (typeof BRANCH_REFUSALS)[number];

/** `w4.branches`. */
export type MultiBranchEnterpriseTerms = {
  readonly version: typeof MULTI_BRANCH_ENTERPRISE_VERSION;
  /** Branches from which stock is held by location (D12: two). */
  readonly locatedStockFromBranches: number;
  readonly maximumBranches: number;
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
