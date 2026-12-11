/**
 * `multi-branch-enterprise-v1` world handlers (W4 block Ⅱ, RFC W4 §1 D12).
 *
 * The application edge of the branch network: control of the premises is read from committed facts
 * (the opening registration of a holding at the place, or a W3 property record over it, held by the
 * enterprise or its owner); a transfer's duration is the real route between the two premises over
 * the town's walkable links. The decisions are the enterprise domain's; this edge only builds the
 * facts. A transfer takes the goods off the source at dispatch and puts them at the destination at
 * receipt (the day-end cadence or the next commit past the arrival), so goods on the road can be
 * neither sold nor sent again.
 */
import {
  arrivedTransfers,
  branchHolderAt,
  consolidatedBranchReport,
  decideBranchClose,
  decideBranchManager,
  decideBranchOpen,
  decideBranchTransfer,
  actsForBranch,
  type MultiBranchEnterpriseTerms,
} from '@aivilization/enterprise';
import type { TaxCollectionTerms } from '@aivilization/governance';
import { asLocationId } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import { travelSecondsFrom } from '../spatial';
import { readW3PropertyProjection } from '../w3PropertyApplierState';
import { branchNetworkOf, readW4MetroState } from '../w4MetroApplier';
import type {
  BranchClosedPayload,
  BranchManagerAssignedPayload,
  BranchOpenedPayload,
  BranchTransferDispatchedPayload,
  BranchTransferReceivedPayload,
} from '../w4MetroEvents';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';

type Builder = ReturnType<typeof eventBuilder>;
type StockLine = { readonly commodity: string; readonly quantity: number };

/** The enterprise's owner of record acts for it (a branch manager acts for one branch). */
function ownerOf(projection: WorldProjection, enterpriseId: string): string | undefined {
  return projection.enterprises[enterpriseId]?.ownerAgentId;
}

/** A committed control fact over the premises exists for the enterprise or its owner. */
export function enterpriseControlsPremises(
  projection: WorldProjection,
  input: {
    readonly enterpriseId: string;
    readonly placeId: string;
    readonly tax?: TaxCollectionTerms;
  },
): boolean {
  const controllers = new Set([input.enterpriseId, ownerOf(projection, input.enterpriseId) ?? '']);
  const registered = (input.tax?.openingRegister ?? []).some(
    (holding) => holding.placeId === input.placeId && controllers.has(holding.holderId),
  );
  if (registered) return true;
  const records = readW3PropertyProjection(projection)?.property?.records ?? {};
  return Object.values(records).some(
    (record) => record.parcelId === input.placeId && controllers.has(record.holderId),
  );
}

/** The route's real duration between two places over the walkable links (ms). */
export function routeDurationMs(
  projection: WorldProjection,
  fromPlaceId: string,
  toPlaceId: string,
): number | undefined {
  if (projection.locations[fromPlaceId] === undefined) return undefined;
  const seconds = travelSecondsFrom(projection.locations, asLocationId(fromPlaceId)).get(
    asLocationId(toPlaceId),
  );
  return seconds === undefined || seconds <= 0 ? undefined : seconds * 1000;
}

export function handleBranchOpenCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: MultiBranchEnterpriseTerms;
  readonly tax?: TaxCollectionTerms;
  readonly enterpriseId: string;
  readonly placeId: string;
}): W3HandlerResult {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined || enterprise.status === 'closed')
    return rejected('branch:not-the-owner');
  const network = branchNetworkOf(input.projection, input.enterpriseId);
  const branchId = `branch:${input.placeId}`;
  const decided = decideBranchOpen({
    network,
    terms: input.terms,
    branchId,
    placeId: input.placeId,
    controlsPremises: enterpriseControlsPremises(input.projection, input),
    actorIsOwner: enterprise.ownerAgentId === input.command.actorId,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const builder = eventBuilder(input.command);
  const payload: BranchOpenedPayload = { branch: decided.value, at: input.command.issuedAt };
  builder.push('BranchOpened', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: { branchId, placeId: input.placeId },
  };
}

export function handleBranchCloseCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly branchId: string;
}): W3HandlerResult {
  const decided = decideBranchClose({
    network: branchNetworkOf(input.projection, input.enterpriseId),
    branchId: input.branchId,
    actorIsOwner: ownerOf(input.projection, input.enterpriseId) === input.command.actorId,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const builder = eventBuilder(input.command);
  const payload: BranchClosedPayload = {
    enterpriseId: input.enterpriseId,
    branchId: input.branchId,
    at: input.command.issuedAt,
  };
  builder.push('BranchClosed', payload);
  return { status: 'accepted', events: builder.events, data: { branchId: input.branchId } };
}

export function handleBranchManagerCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly branchId: string;
  readonly managerId: string;
}): W3HandlerResult {
  const decided = decideBranchManager({
    network: branchNetworkOf(input.projection, input.enterpriseId),
    branchId: input.branchId,
    managerId: input.managerId,
    managerKnown: input.projection.agents[input.managerId] !== undefined,
    actorIsOwner: ownerOf(input.projection, input.enterpriseId) === input.command.actorId,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const grantId = `branch-manager:${input.enterpriseId}:${input.branchId}:${input.managerId}`;
  const builder = eventBuilder(input.command);
  const payload: BranchManagerAssignedPayload = {
    enterpriseId: input.enterpriseId,
    branchId: input.branchId,
    managerId: input.managerId,
    grantId,
    at: input.command.issuedAt,
  };
  builder.push('BranchManagerAssigned', payload);
  return { status: 'accepted', events: builder.events, data: { grantId } };
}

export function handleBranchTransferCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: MultiBranchEnterpriseTerms;
  readonly enterpriseId: string;
  readonly fromBranchId: string;
  readonly toBranchId: string;
  readonly lines: readonly StockLine[];
}): W3HandlerResult {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return rejected('branch:unknown-branch');
  const network = branchNetworkOf(input.projection, input.enterpriseId);
  const from = network.branches[input.fromBranchId];
  const to = network.branches[input.toBranchId];
  const transferId = `transfer:${input.command.id}`;
  const decided = decideBranchTransfer({
    network,
    terms: input.terms,
    transferId,
    fromBranchId: input.fromBranchId,
    toBranchId: input.toBranchId,
    lines: input.lines,
    enterpriseInventory: enterprise.inventory,
    actorMayAct: actsForBranch(
      network,
      input.fromBranchId,
      input.command.actorId,
      enterprise.ownerAgentId === input.command.actorId,
    ),
    durationMs:
      from === undefined || to === undefined
        ? undefined
        : routeDurationMs(input.projection, from.placeId, to.placeId),
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const builder = eventBuilder(input.command);
  const payload: BranchTransferDispatchedPayload = {
    transferId,
    enterpriseId: input.enterpriseId,
    fromBranchId: input.fromBranchId,
    toBranchId: input.toBranchId,
    lines: decided.value.lines,
    arrivesAt: decided.value.arrivesAt,
    at: input.command.issuedAt,
  };
  builder.push('BranchTransferDispatched', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: { transferId, arrivesAt: decided.value.arrivesAt },
  };
}

/**
 * Take delivery of one arrived transfer (the owner or the receiving branch's manager). Used where no
 * block Ⅱ cadence runs; the cadence receives the same transfer at the same instant otherwise.
 */
export function handleBranchReceiveCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly transferId: string;
}): W3HandlerResult {
  const network = branchNetworkOf(input.projection, input.enterpriseId);
  const transfer = network.transfers?.[input.transferId];
  if (transfer === undefined || transfer.receivedAt !== undefined)
    return rejected('branch:unknown-transfer');
  const owner = ownerOf(input.projection, input.enterpriseId) === input.command.actorId;
  if (!actsForBranch(network, transfer.toBranchId, input.command.actorId, owner))
    return rejected('branch:not-a-branch-manager');
  if (transfer.arrivesAt > input.command.issuedAt) return rejected('branch:stock-in-transit');
  const builder = eventBuilder(input.command);
  const payload: BranchTransferReceivedPayload = {
    transferId: transfer.transferId,
    enterpriseId: input.enterpriseId,
    toBranchId: transfer.toBranchId,
    lines: transfer.lines,
    at: transfer.arrivesAt,
  };
  builder.push('BranchTransferReceived', payload, transfer.arrivesAt);
  return { status: 'accepted', events: builder.events, data: { transferId: transfer.transferId } };
}

/** Every transfer on the road that has arrived by `at`, received at its arrival instant. */
export function branchArrivalFacts(
  projection: WorldProjection,
  builder: Builder,
  input: { readonly at: number },
): number {
  let count = 0;
  const networks = readW4MetroState(projection)?.branches ?? {};
  for (const enterpriseId of Object.keys(networks).sort()) {
    const network = networks[enterpriseId]!;
    for (const transfer of arrivedTransfers(network, input.at)) {
      const payload: BranchTransferReceivedPayload = {
        transferId: transfer.transferId,
        enterpriseId,
        toBranchId: transfer.toBranchId,
        lines: transfer.lines,
        at: transfer.arrivesAt,
      };
      builder.push('BranchTransferReceived', payload, transfer.arrivesAt);
      count += 1;
    }
  }
  return count;
}

/** The enterprise's segment accounts and consolidated report (owner or a branch manager). */
export function branchReportOf(
  projection: WorldProjection,
  enterpriseId: string,
): ReturnType<typeof consolidatedBranchReport> | undefined {
  const enterprise = projection.enterprises[enterpriseId];
  if (enterprise === undefined) return undefined;
  return consolidatedBranchReport({
    network: branchNetworkOf(projection, enterpriseId),
    totals: {
      revenue: enterprise.cumulativeSales,
      costs: enterprise.cumulativePurchases + enterprise.cumulativeWages,
    },
    enterpriseInventory: enterprise.inventory,
  });
}

/** The `LocatedStockPort` answer over committed state. */
export function locatedStockHolder(
  projection: WorldProjection,
  terms: MultiBranchEnterpriseTerms | undefined,
  enterpriseId: string,
  placeId: string,
): string {
  return branchHolderAt(
    readW4MetroState(projection)?.branches?.[enterpriseId],
    terms,
    enterpriseId,
    placeId,
  );
}
