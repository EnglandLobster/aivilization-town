import { describe, expect, test } from 'vitest';
import { assertMultiBranchEnterpriseTerms, type MultiBranchEnterpriseTerms } from './contracts';
import {
  activeBranches,
  actsForBranch,
  arrivedTransfers,
  branchHolderAt,
  branchStock,
  consolidatedBranchReport,
  decideBranchClose,
  decideBranchManager,
  decideBranchOpen,
  decideBranchTransfer,
  emptyBranchNetwork,
  foldBranchClosed,
  foldBranchManager,
  foldBranchOpened,
  foldTransferDispatched,
  foldTransferReceived,
  headBranch,
  inTransitStock,
  moveLocatedStock,
  stockIsLocated,
} from './network';

const terms: MultiBranchEnterpriseTerms = {
  version: 'multi-branch-enterprise-v1',
  locatedStockFromBranches: 2,
  maximumBranches: 3,
};

function network() {
  let net = emptyBranchNetwork('e-1');
  net = foldBranchOpened(net, {
    branchId: 'b-z',
    enterpriseId: 'e-1',
    placeId: 'p-1',
    openedAt: 0,
  });
  net = foldBranchOpened(net, {
    branchId: 'b-a',
    enterpriseId: 'e-1',
    placeId: 'p-2',
    openedAt: 0,
  });
  return net;
}

describe('multi-branch-enterprise-v1 network', () => {
  test('terms: the opening networks are checked', () => {
    expect(() => assertMultiBranchEnterpriseTerms(terms)).not.toThrow();
    const opening = (branches: { branchId: string; placeId: string }[]) => ({
      ...terms,
      openingNetworks: [{ enterpriseId: 'e-1', branches }],
    });
    expect(() =>
      assertMultiBranchEnterpriseTerms(opening([{ branchId: 'b', placeId: 'p' }])),
    ).not.toThrow();
    expect(() => assertMultiBranchEnterpriseTerms(opening([]))).toThrow('opening-branches');
    expect(() =>
      assertMultiBranchEnterpriseTerms(
        opening([
          { branchId: 'b', placeId: 'p' },
          { branchId: 'c', placeId: 'p' },
        ]),
      ),
    ).toThrow('opening-branch');
  });

  test('the head is the first registered branch; stock is located from the second', () => {
    const one = foldBranchOpened(emptyBranchNetwork('e-1'), {
      branchId: 'b-z',
      enterpriseId: 'e-1',
      placeId: 'p-1',
      openedAt: 0,
    });
    expect(stockIsLocated(one, terms)).toBe(false);
    expect(branchHolderAt(one, terms, 'e-1', 'p-1')).toBe('enterprise:e-1');
    const net = network();
    expect(headBranch(net)?.branchId).toBe('b-z');
    expect(branchHolderAt(net, terms, 'e-1', 'p-2')).toBe('enterprise:e-1@b-a');
    expect(branchHolderAt(net, terms, 'e-1', 'p-9')).toBe('enterprise:e-1');
    expect(branchHolderAt(undefined, terms, 'e-1', 'p-2')).toBe('enterprise:e-1');
    expect(branchStock(net, 'b-z', { x: 4 })).toEqual({ x: 4 });
    expect(branchStock(net, 'b-a', { x: 4 })).toEqual({});
  });

  test('open: owner, controlled premises, one branch per place, the network limit', () => {
    const base = {
      network: network(),
      terms,
      branchId: 'b-3',
      placeId: 'p-3',
      controlsPremises: true,
      actorIsOwner: true,
      at: 1,
    };
    expect(decideBranchOpen(base)).toMatchObject({ accepted: true, value: { placeId: 'p-3' } });
    expect(decideBranchOpen({ ...base, actorIsOwner: false })).toMatchObject({
      reason: 'branch:not-the-owner',
    });
    expect(decideBranchOpen({ ...base, controlsPremises: false })).toMatchObject({
      reason: 'branch:premises-not-controlled',
    });
    expect(decideBranchOpen({ ...base, placeId: 'p-1' })).toMatchObject({
      reason: 'branch:place-already-branch',
    });
    expect(decideBranchOpen({ ...base, branchId: 'b-a' })).toMatchObject({
      reason: 'branch:place-already-branch',
    });
    const full = foldBranchOpened(
      base.network,
      decideBranchOpen(base).accepted
        ? { branchId: 'b-3', enterpriseId: 'e-1', placeId: 'p-3', openedAt: 1 }
        : (undefined as never),
    );
    expect(
      decideBranchOpen({ ...base, network: full, branchId: 'b-4', placeId: 'p-4' }),
    ).toMatchObject({
      reason: 'branch:maximum-branches',
    });
  });

  test('close: not the head, not the last, nothing on the road, no stock left', () => {
    const net = network();
    const base = { network: net, branchId: 'b-a', actorIsOwner: true };
    expect(decideBranchClose(base)).toMatchObject({ accepted: true });
    expect(decideBranchClose({ ...base, actorIsOwner: false })).toMatchObject({
      reason: 'branch:not-the-owner',
    });
    expect(decideBranchClose({ ...base, branchId: 'none' })).toMatchObject({
      reason: 'branch:unknown-branch',
    });
    expect(decideBranchClose({ ...base, branchId: 'b-z' })).toMatchObject({
      reason: 'branch:head-branch',
    });
    const stocked = moveLocatedStock(net, 'b-a', [{ commodity: 'x', quantity: 1 }], 1);
    expect(decideBranchClose({ ...base, network: stocked })).toMatchObject({
      reason: 'branch:stock-remains',
    });
    const moving = foldTransferDispatched(net, {
      transferId: 't',
      fromBranchId: 'b-z',
      toBranchId: 'b-a',
      lines: [{ commodity: 'x', quantity: 1 }],
      dispatchedAt: 0,
      arrivesAt: 5,
    });
    expect(decideBranchClose({ ...base, network: moving })).toMatchObject({
      reason: 'branch:stock-in-transit',
    });
    const closed = foldBranchClosed(net, 'b-a', 3);
    expect(activeBranches(closed).map((branch) => branch.branchId)).toEqual(['b-z']);
    expect(decideBranchClose({ ...base, network: closed, branchId: 'b-z' })).toMatchObject({
      reason: 'branch:last-branch',
    });
    expect(foldBranchClosed(net, 'none', 3)).toBe(net);
  });

  test('manager: a scoped grant over one branch', () => {
    const net = network();
    const base = {
      network: net,
      branchId: 'b-a',
      managerId: 'm',
      managerKnown: true,
      actorIsOwner: true,
    };
    expect(decideBranchManager(base)).toMatchObject({ accepted: true });
    expect(decideBranchManager({ ...base, actorIsOwner: false })).toMatchObject({
      reason: 'branch:not-the-owner',
    });
    expect(decideBranchManager({ ...base, branchId: 'x' })).toMatchObject({
      reason: 'branch:unknown-branch',
    });
    expect(decideBranchManager({ ...base, managerKnown: false })).toMatchObject({
      reason: 'branch:unknown-manager',
    });
    const managed = foldBranchManager(net, 'b-a', 'm');
    expect(actsForBranch(managed, 'b-a', 'm', false)).toBe(true);
    expect(actsForBranch(managed, 'b-z', 'm', false)).toBe(false);
    expect(foldBranchManager(net, 'none', 'm')).toBe(net);
  });

  test('transfer: located stock, the route time, and goods on the road are nowhere', () => {
    const net = network();
    const base = {
      network: net,
      terms,
      transferId: 't-1',
      fromBranchId: 'b-z',
      toBranchId: 'b-a',
      lines: [
        { commodity: 'x', quantity: 2 },
        { commodity: 'x', quantity: 3 },
      ],
      enterpriseInventory: { x: 5 },
      actorMayAct: true,
      durationMs: 1_000,
      at: 10,
    };
    const decided = decideBranchTransfer(base);
    expect(decided).toEqual({
      accepted: true,
      value: {
        transferId: 't-1',
        fromBranchId: 'b-z',
        toBranchId: 'b-a',
        lines: [{ commodity: 'x', quantity: 5 }],
        dispatchedAt: 10,
        arrivesAt: 1_010,
      },
    });
    expect(decideBranchTransfer({ ...base, actorMayAct: false })).toMatchObject({
      reason: 'branch:not-a-branch-manager',
    });
    expect(decideBranchTransfer({ ...base, toBranchId: 'none' })).toMatchObject({
      reason: 'branch:unknown-branch',
    });
    expect(decideBranchTransfer({ ...base, toBranchId: 'b-z' })).toMatchObject({
      reason: 'branch:same-branch',
    });
    expect(decideBranchTransfer({ ...base, enterpriseInventory: { x: 4 } })).toMatchObject({
      reason: 'branch:insufficient-stock',
    });
    expect(decideBranchTransfer({ ...base, lines: [] })).toMatchObject({
      reason: 'branch:insufficient-stock',
    });
    expect(decideBranchTransfer({ ...base, durationMs: undefined })).toMatchObject({
      reason: 'branch:no-route',
    });
    const single = foldBranchClosed(net, 'b-a', 1);
    expect(
      decideBranchTransfer({
        ...base,
        network: foldBranchOpened(single, {
          branchId: 'b-q',
          enterpriseId: 'e-1',
          placeId: 'p-q',
          openedAt: 2,
          closedAt: 3,
        }),
        toBranchId: 'b-z',
        fromBranchId: 'b-z',
      }),
    ).toMatchObject({ reason: 'branch:same-branch' });
    if (!decided.accepted) throw new Error('expected');
    const moving = foldTransferDispatched(net, decided.value);
    expect(inTransitStock(moving)).toEqual({ x: 5 });
    expect(arrivedTransfers(moving, 1_009)).toEqual([]);
    expect(arrivedTransfers(moving, 1_010)).toHaveLength(1);
    const received = moveLocatedStock(
      foldTransferReceived(moving, 't-1', 1_010),
      'b-a',
      decided.value.lines,
      1,
    );
    expect(received.located?.['b-a']).toEqual({ x: 5 });
    expect(() => foldTransferReceived(received, 't-1', 1_011)).toThrow('received');
    expect(() => foldTransferReceived(received, 'none', 1_011)).toThrow('unknown-transfer');
    expect(() => moveLocatedStock(received, 'b-a', [{ commodity: 'x', quantity: 6 }], -1)).toThrow(
      'short',
    );
    expect(
      moveLocatedStock(received, 'b-a', [{ commodity: 'x', quantity: 5 }], -1).located?.['b-a'],
    ).toEqual({});
  });

  test('consolidated report = Σ segments; stock at every location and on the road', () => {
    let net = moveLocatedStock(network(), 'b-a', [{ commodity: 'x', quantity: 2 }], 1);
    net = { ...net, segments: { 'b-a': { branchId: 'b-a', revenue: 10.1, costs: 3.3 } } };
    net = foldTransferDispatched(net, {
      transferId: 't',
      fromBranchId: 'b-z',
      toBranchId: 'b-a',
      lines: [{ commodity: 'y', quantity: 1 }],
      dispatchedAt: 0,
      arrivesAt: 9,
    });
    net = foldBranchManager(net, 'b-a', 'm');
    const report = consolidatedBranchReport({
      network: net,
      totals: { revenue: 100, costs: 40 },
      enterpriseInventory: { x: 7 },
    });
    expect(
      report.segments.map((segment) => [
        segment.branchId,
        segment.head,
        segment.revenue,
        segment.costs,
      ]),
    ).toEqual([
      ['b-z', true, 89.9, 36.7],
      ['b-a', false, 10.1, 3.3],
    ]);
    expect(report.segments[1]?.managerId).toBe('m');
    expect(report.consolidated).toEqual({
      branchId: 'consolidated',
      revenue: 100,
      costs: 40,
      stock: { x: 9, y: 1 },
    });
    expect(report.inTransit).toEqual({ y: 1 });
  });
});
