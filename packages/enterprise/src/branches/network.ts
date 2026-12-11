/**
 * `multi-branch-enterprise-v1`: the branch network's decisions and fold (W4 block Ⅱ, RFC W4 D12).
 *
 * Pure functions over a `BranchNetwork`. An enterprise registers premises it controls as branches;
 * the first branch is its head, whose stock is the enterprise's own inventory, so production and
 * sales at the head run exactly as before. From the second branch on, every other branch holds its
 * own stock (`enterprise:<id>@<branchId>`): goods reach it only by a transfer, which takes the
 * route's real time and on which the goods are neither at the source nor at the destination, so
 * goods in transit can never be sold. There is no format whitelist (a wholesale hub is a storage
 * branch); the only gates are control of the premises, stock, consent of the owner and the network
 * limit of the definition. The consolidated report is the sum of the segments, to the cent.
 */
import {
  branchStockHolderId,
  enterpriseStockHolderId,
  MULTI_BRANCH_ENTERPRISE_VERSION,
  type BranchNetwork,
  type BranchSegmentReport,
  type BranchTransferRecord,
  type EnterpriseBranch,
  type MultiBranchEnterpriseTerms,
} from './contracts';

export type BranchDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): BranchDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): BranchDecision<T> => ({ accepted: false, reason });

type StockLine = { readonly commodity: string; readonly quantity: number };
const EPSILON = 1e-9;

export function emptyBranchNetwork(enterpriseId: string): BranchNetwork {
  return { version: MULTI_BRANCH_ENTERPRISE_VERSION, enterpriseId, branches: {} };
}

/**
 * Open branches, oldest first (the head is the first). Branches registered at one instant keep
 * their registration order (the network's insertion order, which a replay reproduces exactly).
 */
export function activeBranches(network: BranchNetwork): readonly EnterpriseBranch[] {
  return Object.values(network.branches)
    .filter((branch) => branch.closedAt === undefined)
    .sort((a, b) => a.openedAt - b.openedAt);
}

export function headBranch(network: BranchNetwork): EnterpriseBranch | undefined {
  return activeBranches(network)[0];
}

/** Stock is held by location once the network reaches the definition's threshold (D12: two). */
export function stockIsLocated(network: BranchNetwork, terms: MultiBranchEnterpriseTerms): boolean {
  return activeBranches(network).length >= terms.locatedStockFromBranches;
}

/** The holder of an enterprise's stock at a place (the `LocatedStockPort` answer). */
export function branchHolderAt(
  network: BranchNetwork | undefined,
  terms: MultiBranchEnterpriseTerms | undefined,
  enterpriseId: string,
  placeId: string,
): string {
  if (network === undefined || terms === undefined || !stockIsLocated(network, terms))
    return enterpriseStockHolderId(enterpriseId);
  const branch = activeBranches(network).find((candidate) => candidate.placeId === placeId);
  return branch === undefined
    ? enterpriseStockHolderId(enterpriseId)
    : branchStockHolderId(enterpriseId, branch.branchId);
}

/** A branch's own stock: the head reads the enterprise inventory, the others their located stock. */
export function branchStock(
  network: BranchNetwork,
  branchId: string,
  enterpriseInventory: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  return headBranch(network)?.branchId === branchId
    ? enterpriseInventory
    : (network.located?.[branchId] ?? {});
}

export function decideBranchOpen(input: {
  readonly network: BranchNetwork;
  readonly terms: MultiBranchEnterpriseTerms;
  readonly branchId: string;
  readonly placeId: string;
  /** A committed control fact over the premises exists for the enterprise (or its owner). */
  readonly controlsPremises: boolean;
  readonly actorIsOwner: boolean;
  readonly at: number;
}): BranchDecision<EnterpriseBranch> {
  if (!input.actorIsOwner) return refuse('branch:not-the-owner');
  if (!input.controlsPremises) return refuse('branch:premises-not-controlled');
  const active = activeBranches(input.network);
  if (active.some((branch) => branch.placeId === input.placeId))
    return refuse('branch:place-already-branch');
  if (input.network.branches[input.branchId] !== undefined)
    return refuse('branch:place-already-branch');
  if (active.length >= input.terms.maximumBranches) return refuse('branch:maximum-branches');
  return accept({
    branchId: input.branchId,
    enterpriseId: input.network.enterpriseId,
    placeId: input.placeId,
    openedAt: input.at,
  });
}

export function decideBranchClose(input: {
  readonly network: BranchNetwork;
  readonly branchId: string;
  readonly actorIsOwner: boolean;
}): BranchDecision<EnterpriseBranch> {
  if (!input.actorIsOwner) return refuse('branch:not-the-owner');
  const branch = input.network.branches[input.branchId];
  if (branch === undefined || branch.closedAt !== undefined) return refuse('branch:unknown-branch');
  const active = activeBranches(input.network);
  if (active.length <= 1) return refuse('branch:last-branch');
  if (active[0]?.branchId === input.branchId) return refuse('branch:head-branch');
  if (
    Object.values(input.network.transfers ?? {}).some(
      (transfer) =>
        transfer.receivedAt === undefined &&
        (transfer.fromBranchId === input.branchId || transfer.toBranchId === input.branchId),
    )
  )
    return refuse('branch:stock-in-transit');
  if (Object.values(input.network.located?.[input.branchId] ?? {}).some((q) => q > EPSILON))
    return refuse('branch:stock-remains');
  return accept(branch);
}

export function decideBranchManager(input: {
  readonly network: BranchNetwork;
  readonly branchId: string;
  readonly managerId: string;
  readonly managerKnown: boolean;
  readonly actorIsOwner: boolean;
}): BranchDecision<EnterpriseBranch> {
  if (!input.actorIsOwner) return refuse('branch:not-the-owner');
  const branch = input.network.branches[input.branchId];
  if (branch === undefined || branch.closedAt !== undefined) return refuse('branch:unknown-branch');
  if (!input.managerKnown) return refuse('branch:unknown-manager');
  return accept(branch);
}

/** True when the actor manages the branch (its scoped grant) or owns the enterprise. */
export function actsForBranch(
  network: BranchNetwork,
  branchId: string,
  actorId: string,
  actorIsOwner: boolean,
): boolean {
  return actorIsOwner || network.branches[branchId]?.managerId === actorId;
}

export function decideBranchTransfer(input: {
  readonly network: BranchNetwork;
  readonly terms: MultiBranchEnterpriseTerms;
  readonly transferId: string;
  readonly fromBranchId: string;
  readonly toBranchId: string;
  readonly lines: readonly StockLine[];
  readonly enterpriseInventory: Readonly<Record<string, number>>;
  readonly actorMayAct: boolean;
  /** The route's real duration between the two premises (`undefined`: no route). */
  readonly durationMs: number | undefined;
  readonly at: number;
}): BranchDecision<BranchTransferRecord> {
  if (!input.actorMayAct) return refuse('branch:not-a-branch-manager');
  const active = activeBranches(input.network);
  const ids = new Set(active.map((branch) => branch.branchId));
  if (!ids.has(input.fromBranchId) || !ids.has(input.toBranchId))
    return refuse('branch:unknown-branch');
  if (input.fromBranchId === input.toBranchId) return refuse('branch:same-branch');
  if (!stockIsLocated(input.network, input.terms)) return refuse('branch:not-located');
  if (
    input.lines.length === 0 ||
    !input.lines.every(
      (line) =>
        typeof line.commodity === 'string' &&
        line.commodity.length > 0 &&
        Number.isFinite(line.quantity) &&
        line.quantity > 0,
    )
  )
    return refuse('branch:insufficient-stock');
  const stock = branchStock(input.network, input.fromBranchId, input.enterpriseInventory);
  const wanted = new Map<string, number>();
  for (const line of input.lines)
    wanted.set(line.commodity, (wanted.get(line.commodity) ?? 0) + line.quantity);
  for (const [commodity, quantity] of wanted)
    if ((stock[commodity] ?? 0) + EPSILON < quantity) return refuse('branch:insufficient-stock');
  if (input.durationMs === undefined || !(input.durationMs > 0)) return refuse('branch:no-route');
  return accept({
    transferId: input.transferId,
    fromBranchId: input.fromBranchId,
    toBranchId: input.toBranchId,
    lines: [...wanted.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([commodity, quantity]) => ({ commodity, quantity })),
    dispatchedAt: input.at,
    arrivesAt: input.at + input.durationMs,
  });
}

/** Transfers on the road that have arrived by `at`, in arrival order. */
export function arrivedTransfers(
  network: BranchNetwork,
  at: number,
): readonly BranchTransferRecord[] {
  return Object.values(network.transfers ?? {})
    .filter((transfer) => transfer.receivedAt === undefined && transfer.arrivesAt <= at)
    .sort((a, b) => a.arrivesAt - b.arrivesAt || a.transferId.localeCompare(b.transferId, 'en'));
}

// --- fold ----------------------------------------------------------------------------------------

function addStock(
  stock: Readonly<Record<string, number>>,
  lines: readonly StockLine[],
  sign: 1 | -1,
): Record<string, number> {
  const next: Record<string, number> = { ...stock };
  for (const line of lines) {
    const quantity = (next[line.commodity] ?? 0) + sign * line.quantity;
    if (quantity < -EPSILON) throw new Error(`branch-stock-short:${line.commodity}`);
    if (Math.abs(quantity) < EPSILON) delete next[line.commodity];
    else next[line.commodity] = quantity;
  }
  return Object.fromEntries(
    Object.keys(next)
      .sort()
      .map((key) => [key, next[key]!]),
  );
}

export function foldBranchOpened(network: BranchNetwork, branch: EnterpriseBranch): BranchNetwork {
  return { ...network, branches: { ...network.branches, [branch.branchId]: branch } };
}

export function foldBranchClosed(
  network: BranchNetwork,
  branchId: string,
  at: number,
): BranchNetwork {
  const branch = network.branches[branchId];
  if (branch === undefined) return network;
  const located = { ...(network.located ?? {}) };
  delete located[branchId];
  return {
    ...network,
    branches: { ...network.branches, [branchId]: { ...branch, closedAt: at } },
    ...(network.located === undefined ? {} : { located }),
  };
}

export function foldBranchManager(
  network: BranchNetwork,
  branchId: string,
  managerId: string,
): BranchNetwork {
  const branch = network.branches[branchId];
  if (branch === undefined) return network;
  return { ...network, branches: { ...network.branches, [branchId]: { ...branch, managerId } } };
}

/**
 * The located half of a stock move: a non-head branch's located stock changes; the head's change is
 * the enterprise inventory, which the caller moves.
 */
export function moveLocatedStock(
  network: BranchNetwork,
  branchId: string,
  lines: readonly StockLine[],
  sign: 1 | -1,
): BranchNetwork {
  const located = network.located ?? {};
  return {
    ...network,
    located: { ...located, [branchId]: addStock(located[branchId] ?? {}, lines, sign) },
  };
}

export function foldTransferDispatched(
  network: BranchNetwork,
  transfer: BranchTransferRecord,
): BranchNetwork {
  return {
    ...network,
    transfers: { ...(network.transfers ?? {}), [transfer.transferId]: transfer },
  };
}

export function foldTransferReceived(
  network: BranchNetwork,
  transferId: string,
  at: number,
): BranchNetwork {
  const transfer = network.transfers?.[transferId];
  if (transfer === undefined) throw new Error(`branch-unknown-transfer:${transferId}`);
  if (transfer.receivedAt !== undefined) throw new Error(`branch-transfer-received:${transferId}`);
  return {
    ...network,
    transfers: { ...network.transfers, [transferId]: { ...transfer, receivedAt: at } },
  };
}

/** Goods on the road, by commodity. */
export function inTransitStock(network: BranchNetwork): Readonly<Record<string, number>> {
  let stock: Record<string, number> = {};
  for (const transfer of Object.values(network.transfers ?? {}))
    if (transfer.receivedAt === undefined) stock = addStock(stock, transfer.lines, 1);
  return stock;
}

/**
 * Segment accounts and the consolidated report. The head's segment is the enterprise totals minus
 * the other segments, so the consolidated report equals the enterprise totals to the cent.
 */
export function consolidatedBranchReport(input: {
  readonly network: BranchNetwork;
  readonly totals: { readonly revenue: number; readonly costs: number };
  readonly enterpriseInventory: Readonly<Record<string, number>>;
}): {
  readonly segments: readonly (BranchSegmentReport & {
    readonly placeId: string;
    readonly head: boolean;
    readonly stock: Readonly<Record<string, number>>;
    readonly managerId?: string;
  })[];
  readonly consolidated: BranchSegmentReport & { readonly stock: Readonly<Record<string, number>> };
  readonly inTransit: Readonly<Record<string, number>>;
} {
  const branches = activeBranches(input.network);
  const head = branches[0];
  const cents = (amount: number) => Math.round(amount * 100);
  let otherRevenue = 0;
  let otherCosts = 0;
  const segments = branches.map((branch) => {
    const own = input.network.segments?.[branch.branchId];
    const isHead = branch.branchId === head?.branchId;
    if (!isHead) {
      otherRevenue += cents(own?.revenue ?? 0);
      otherCosts += cents(own?.costs ?? 0);
    }
    return {
      branchId: branch.branchId,
      placeId: branch.placeId,
      head: isHead,
      revenue: own?.revenue ?? 0,
      costs: own?.costs ?? 0,
      stock: branchStock(input.network, branch.branchId, input.enterpriseInventory),
      ...(branch.managerId === undefined ? {} : { managerId: branch.managerId }),
    };
  });
  const headSegment = segments.find((segment) => segment.head);
  if (headSegment !== undefined) {
    headSegment.revenue = (cents(input.totals.revenue) - otherRevenue) / 100;
    headSegment.costs = (cents(input.totals.costs) - otherCosts) / 100;
  }
  const inTransit = inTransitStock(input.network);
  let stock: Record<string, number> = {};
  for (const segment of segments)
    stock = addStock(
      stock,
      Object.entries(segment.stock).map(([commodity, quantity]) => ({ commodity, quantity })),
      1,
    );
  stock = addStock(
    stock,
    Object.entries(inTransit).map(([commodity, quantity]) => ({ commodity, quantity })),
    1,
  );
  return {
    segments,
    consolidated: {
      branchId: 'consolidated',
      revenue: segments.reduce((sum, segment) => sum + cents(segment.revenue), 0) / 100,
      costs: segments.reduce((sum, segment) => sum + cents(segment.costs), 0) / 100,
      stock,
    },
    inTransit,
  };
}
