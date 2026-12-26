/**
 * `public-infra-v1`: Tax-funded public infrastructure expansion (`clinic`, `water-works`,
 * `power-station`, `road`).
 *
 * Strictly obeys Victoria 3 value composition and double-entry conservation:
 * - Upgrades never mint capacity for free or burn treasury money into thin air.
 * - Each upgrade procures real construction/equipment materials via `planMarketProcurement`
 *   (local active non-insider counters first, turning public spending into local firm revenue;
 *   remaining deficit via the outside port).
 * - Local purchases are balanced domestic transfers (`treasury -> seller`, `moneySupplyDelta = 0`)
 *   and decrement the seller's real counter shelf.
 * - What was bought comes by lorry like any other goods (`freight.ts`); the works are done, and the
 *   capacity there, when the last of it is.
 * - Outside-port imports are balanced external transfers (`treasury -> external:port`,
 *   `moneySupplyDelta = -totalCents`), automatically folded by `openSociety/outside/balance.ts`.
 * - Sidecar state (`projection.publicInfra`) keeps `projection.ts` frozen; old snapshots without
 *   the field default to `tier: 0`, `addedCapacity: 0` for 100% replay compatibility.
 */
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  applyEnterpriseCommerceCash,
  applyEnterpriseDomainEvent,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
} from '@aivilization/enterprise';
import type { WorldEvent } from './events';
import { withFreight } from './freight';
import type { InsiderCompared } from './procurement';
import { soldAt, trafficOf } from './traffic';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';
import { readStateOwnedState, writeStateOwnedState } from './stateOwned';

export const PUBLIC_INFRA_VERSION = 'public-infra-v1' as const;

export const PUBLIC_INFRA_TARGET_IDS = ['clinic', 'water-works', 'power-station', 'road'] as const;

export type PublicInfraTargetId = (typeof PUBLIC_INFRA_TARGET_IDS)[number];

export type PublicInfraSpec = {
  readonly targetId: PublicInfraTargetId;
  readonly label: string;
  readonly description: string;
  readonly unitLabel: string;
  readonly deltaCapacity: number;
  readonly maxTier: number;
  readonly materials: Readonly<Record<string, number>>;
};

/** Declarative BOMs grounded in `county-town-2024-v2` port catalog goods. */
export const PUBLIC_INFRA_SPECS: Readonly<Record<PublicInfraTargetId, PublicInfraSpec>> = {
  clinic: {
    targetId: 'clinic',
    label: '县镇诊所扩建',
    description: '扩建病房与接诊床位，提升县镇诊所同时接诊容量上限。',
    unitLabel: '床位',
    deltaCapacity: 15,
    maxTier: 10,
    materials: { 砖: 2, 水泥: 2, 板材: 1, 修缮耗材: 2 },
  },
  'water-works': {
    targetId: 'water-works',
    label: '国营水厂技改扩容',
    description: '增设泵站与净水管网，提升国营供水站日供水保障目标上限。',
    unitLabel: '吨/日',
    deltaCapacity: 50,
    maxTier: 10,
    materials: { 水泥: 3, 砂石: 5, 钢材: 150, 工具: 4 },
  },
  'power-station': {
    targetId: 'power-station',
    label: '国营变电所技改扩容',
    description: '扩建配电变压器与馈线，提升国营变电所日供电保障目标上限。',
    unitLabel: '千瓦时/日',
    deltaCapacity: 200,
    maxTier: 10,
    materials: { 钢材: 200, 水泥: 2, 五金件: 40, 工具: 5 },
  },
  road: {
    targetId: 'road',
    label: '城际公路与货运枢纽升级',
    description: '硬化拓宽主干道与装卸泊位，提升全镇跨镇路线每日货运容量上限。',
    unitLabel: '公斤/日',
    deltaCapacity: 500,
    maxTier: 10,
    materials: { 砂石: 10, 水泥: 4, 砖: 2, 工具: 3 },
  },
};

const TARGET_ALIASES: Readonly<Record<string, PublicInfraTargetId>> = {
  clinic: 'clinic',
  'county-clinic': 'clinic',
  诊所: 'clinic',
  卫生院: 'clinic',
  医院: 'clinic',
  'water-works': 'water-works',
  water: 'water-works',
  水厂: 'water-works',
  供水站: 'water-works',
  自来水厂: 'water-works',
  'power-station': 'power-station',
  power: 'power-station',
  电厂: 'power-station',
  发电站: 'power-station',
  变电所: 'power-station',
  road: 'road',
  'intertown-road': 'road',
  transit: 'road',
  highway: 'road',
  公路: 'road',
  道路: 'road',
  路网: 'road',
  货运枢纽: 'road',
};

/** Resolve `infra:<id>` or alias strings into a canonical `PublicInfraTargetId`. */
export function parsePublicInfraTarget(raw: string | undefined): PublicInfraTargetId | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const stripped = trimmed.toLowerCase().startsWith('infra:')
    ? trimmed.slice('infra:'.length).trim()
    : trimmed;
  if (stripped === '') return undefined;
  return TARGET_ALIASES[stripped] ?? TARGET_ALIASES[stripped.toLowerCase()];
}

export type PublicInfraTargetState = {
  readonly targetId: PublicInfraTargetId;
  readonly tier: number;
  readonly addedCapacity: number;
  readonly totalInvestedCents: number;
  readonly localSpendCents: number;
  readonly importSpendCents: number;
  readonly lastUpgradedAt: number;
  readonly lastUpgradedBy: string;
};

export type PublicInfraSpendEntry = {
  readonly targetId: PublicInfraTargetId;
  readonly at: number;
  readonly amountCents: number;
};

/** Works that are paid and wait for their materials. */
export type PublicInfraWorks = Pick<
  PublicInfraOrderedPayload,
  'targetId' | 'nextTier' | 'deltaCapacity' | 'nextAddedCapacity' | 'unitLabel' | 'actorId' | 'at'
> & {
  /** When the last of what was ordered in another town is to be at the edge of this one. */
  readonly nextDoorAt?: number;
  /** What a counter in another town could not serve after all: paid back, to be bought again. */
  readonly short?: Readonly<Record<string, number>>;
};

export type PublicInfraState = {
  readonly version: typeof PUBLIC_INFRA_VERSION;
  readonly targets: Readonly<Partial<Record<PublicInfraTargetId, PublicInfraTargetState>>>;
  readonly works?: Readonly<Partial<Record<PublicInfraTargetId, PublicInfraWorks>>>;
  /** Bounded log of recent spends for exact combined daily fiscal cap checks. */
  readonly recentSpends?: readonly PublicInfraSpendEntry[];
  /** What was bought of shops the spender had a part in, latest last: anybody may read it. */
  readonly ownShops?: readonly (InsiderCompared & {
    readonly at: number;
    readonly spenderId: string;
  })[];
};

export type PublicInfraLocalPurchase = {
  readonly offerId: string;
  readonly offerRevision: number;
  readonly sellerAccount: { readonly kind: 'enterprise' | 'agent'; readonly id: string };
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly totalCents: number;
};

export type PublicInfraImportPurchase = {
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly totalCents: number;
  readonly mode: 'port-v3';
  /** At the edge of the town by lorry then. */
  readonly gateAt: number;
};

/** The materials of works that were paid for are all there: they are done. */
export type PublicInfraUpgradedPayload = PublicInfraWorks;

/** Works on one of the town's own places are begun: everything they take is bought. */
export type PublicInfraOrderedPayload = {
  readonly version: typeof PUBLIC_INFRA_VERSION;
  readonly targetId: PublicInfraTargetId;
  readonly nextTier: number;
  readonly deltaCapacity: number;
  readonly nextAddedCapacity: number;
  readonly unitLabel: string;
  readonly actorId: string;
  readonly officeId?: string;
  readonly at: number;
  readonly materials: Readonly<Record<string, number>>;
  readonly localPurchases: readonly PublicInfraLocalPurchase[];
  readonly importPurchases: readonly PublicInfraImportPurchase[];
  readonly localSpendCents: number;
  readonly importSpendCents: number;
  readonly totalSpendCents: number;
  /** Bought in other towns: each order beside this fact moves its own money. */
  readonly nextDoor?: { readonly cents: number; readonly arrivesAt: number };
  /** Bought again for works that go on, in place of what another town could not serve. */
  readonly again?: true;
  /** Shops the spender has a part in, against what the goods cost elsewhere. */
  readonly insiders?: readonly InsiderCompared[];
  readonly transactions: readonly AccountingTransaction[];
  readonly note?: string;
};

type WorldProjectionWithPublicInfra = WorldProjection & {
  readonly publicInfra?: PublicInfraState;
};

const MAX_RECENT_SPEND_AGE_MS = 7 * 86_400_000;

/** Sidecar read of `public-infra-v1` state on `WorldProjection` (keeps `projection.ts` frozen). */
export function readPublicInfraState(projection: WorldProjection): PublicInfraState | undefined {
  return (projection as WorldProjectionWithPublicInfra).publicInfra;
}

/** Sidecar write of `public-infra-v1` state on `WorldProjection` (keeps `projection.ts` frozen). */
export function writePublicInfraState(
  projection: WorldProjection,
  publicInfra: PublicInfraState,
): WorldProjection {
  return { ...projection, publicInfra } as WorldProjectionWithPublicInfra;
}

/** Incremental capacity added to `targetId` (defaults to 0 on legacy snapshots/towns). */
export function publicInfraAddedCapacityOf(
  projection: WorldProjection,
  targetId: PublicInfraTargetId,
): number {
  const value = readPublicInfraState(projection)?.targets[targetId]?.addedCapacity;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Current upgrade tier of `targetId` (0 = baseline opening capacity). */
export function publicInfraTierOf(
  projection: WorldProjection,
  targetId: PublicInfraTargetId,
): number {
  const value = readPublicInfraState(projection)?.targets[targetId]?.tier;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** Total treasury cents spent on public infrastructure within `(at - dayMs, at]`. */
export function publicInfraSpentWithinDay(
  projection: WorldProjection,
  at: number,
  dayMs: number = 86_400_000,
): number {
  const entries = readPublicInfraState(projection)?.recentSpends;
  if (entries === undefined || entries.length === 0) return 0;
  let sum = 0;
  for (const entry of entries) {
    if (entry.at > at - dayMs) sum += entry.amountCents;
  }
  return Math.round(sum);
}

/** Effective patient capacity of a clinic location (base location capacity + clinic upgrades). */
export function effectiveClinicCapacity(projection: WorldProjection, locationId: string): number {
  const base = Math.max(0, Math.floor(projection.locations[locationId]?.capacity ?? 0));
  return base + publicInfraAddedCapacityOf(projection, 'clinic');
}

/** Build balanced transactions for local and imported public-infra procurement allocations. */
export function buildPublicInfraTransactions(input: {
  readonly transactionPrefix: string;
  readonly localPurchases: readonly PublicInfraLocalPurchase[];
  readonly importPurchases: readonly PublicInfraImportPurchase[];
}): AccountingTransaction[] {
  const transactions: AccountingTransaction[] = [];
  for (let i = 0; i < input.localPurchases.length; i += 1) {
    const lp = input.localPurchases[i]!;
    transactions.push(
      createMoneyTransfer({
        transactionId: `${input.transactionPrefix}:local:${i}`,
        reason: 'public-infra-local-procurement',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount(lp.sellerAccount.kind, lp.sellerAccount.id),
        amount: lp.totalCents,
      }),
    );
  }
  for (let i = 0; i < input.importPurchases.length; i += 1) {
    const ip = input.importPurchases[i]!;
    transactions.push(
      createMoneyTransfer({
        transactionId: `${input.transactionPrefix}:import:${i}`,
        reason: 'external-trade-import',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount('external', 'port'),
        amount: ip.totalCents,
      }),
    );
  }
  return transactions;
}

/**
 * Projection applier for public works (registered from `gen2DomainApplier.ts`).
 * Replays strictly from event payload facts with full money-supply and shelf conservation checks.
 */
export function applyPublicInfraEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'PublicInfraUpgraded') return withWorksDone(projection, event.payload);
  if (event.type !== 'PublicInfraOrdered') return undefined;
  const p = event.payload;
  const underWay = readPublicInfraState(projection)?.works?.[p.targetId];
  if ((underWay !== undefined) !== (p.again === true))
    throw new Error('public-infra-works-under-way');
  const spec = PUBLIC_INFRA_SPECS[p.targetId];
  if (spec === undefined) throw new Error(`public-infra-unknown-target:${String(p.targetId)}`);
  if (p.localSpendCents < 0 || p.importSpendCents < 0) {
    throw new Error('public-infra-negative-spend');
  }
  if (p.localSpendCents + p.importSpendCents !== p.totalSpendCents) {
    throw new Error('public-infra-spend-mismatch');
  }
  if (p.localPurchases.length + p.importPurchases.length !== p.transactions.length) {
    throw new Error('public-infra-transaction-count-mismatch');
  }
  if (projection.treasury === undefined || projection.treasury + 1e-9 < p.totalSpendCents) {
    throw new Error('public-infra-treasury-short');
  }

  let next = projection;
  let nextTreasury = projection.treasury;
  let nextMoneySupply = projection.moneySupply;

  // 1. Settle local counter purchases: balanced domestic transfer + real shelf decrement.
  for (let i = 0; i < p.localPurchases.length; i += 1) {
    const lp = p.localPurchases[i]!;
    const tx = p.transactions[i]!;
    assertMoneySupplyDelta({ transaction: tx, moneySupplyDelta: 0 });
    const commerce = next.residentCommerce;
    const offer = commerce?.offers[lp.offerId];
    if (commerce === undefined || offer === undefined || !offer.active || offer.counter !== true) {
      throw new Error(`public-infra-offer-missing:${lp.offerId}`);
    }
    const shelf = offer.shelf ?? 0;
    if (shelf < lp.quantity) {
      throw new Error(`public-infra-offer-short:${lp.offerId}`);
    }
    nextTreasury -= lp.totalCents;
    const nextOffer = {
      ...offer,
      shelf: shelf - lp.quantity,
      revision: offer.revision + 1,
    };
    next = {
      ...next,
      residentCommerce: {
        ...commerce,
        offers: cowSet('residentCommerce.offers', commerce.offers, lp.offerId, nextOffer),
      },
    };
    if (lp.sellerAccount.kind === 'enterprise') {
      const firm = next.enterprises[lp.sellerAccount.id];
      if (firm === undefined) {
        throw new Error(`public-infra-seller-enterprise-missing:${lp.sellerAccount.id}`);
      }
      next = {
        ...next,
        enterprises: cowSet(
          'enterprises',
          next.enterprises,
          lp.sellerAccount.id,
          applyEnterpriseCommerceCash(firm, lp.totalCents, 'sale'),
        ),
      };
    } else {
      const agent = next.agents[lp.sellerAccount.id];
      if (agent === undefined) {
        throw new Error(`public-infra-seller-agent-missing:${lp.sellerAccount.id}`);
      }
      next = {
        ...next,
        agents: cowSet('agents', next.agents, lp.sellerAccount.id, {
          ...agent,
          balance: agent.balance + lp.totalCents,
        }),
      };
    }
  }

  // 2. Settle outside-port import purchases: balanced external outflow (moneySupply drops).
  for (let i = 0; i < p.importPurchases.length; i += 1) {
    const ip = p.importPurchases[i]!;
    const tx = p.transactions[p.localPurchases.length + i]!;
    assertMoneySupplyDelta({ transaction: tx, moneySupplyDelta: -ip.totalCents });
    nextTreasury -= ip.totalCents;
    nextMoneySupply -= ip.totalCents;
  }

  next = {
    ...next,
    treasury: nextTreasury,
    moneySupply: nextMoneySupply,
  };

  // 3. What was bought goes on the way there.
  const place = worksPlace(projection, p.targetId);
  const bought = [
    ...p.localPurchases.map((one) => ({ ...one, from: soldAt(projection, one.offerId).from })),
    ...p.importPurchases.map((one) => ({ ...one, from: undefined, readyAt: one.gateAt })),
  ];
  bought.forEach(({ commodity, quantity, from, ...one }, index) => {
    next = withFreight(next, {
      id: `${event.id}:${index}`,
      goods: commodity,
      quantity,
      for: { kind: 'works', id: p.targetId },
      from: from ?? trafficOf(projection)?.terms.gate ?? '',
      ...(place === undefined ? {} : { to: place }),
      orderedAt: p.at,
      readyAt: 'readyAt' in one ? one.readyAt : p.at,
    });
  });

  // 4. Persist sidecar state.
  const prevState = readPublicInfraState(next);
  const ownShops = [
    ...(prevState?.ownShops ?? []),
    ...(p.insiders ?? [])
      .filter(({ bought }) => bought > 0)
      .map((one) => ({ ...one, at: p.at, spenderId: p.actorId })),
  ].slice(-10);
  const prevTarget = prevState?.targets[p.targetId];
  const nextTargetState: PublicInfraTargetState = {
    targetId: p.targetId,
    tier: prevTarget?.tier ?? 0,
    addedCapacity: prevTarget?.addedCapacity ?? 0,
    totalInvestedCents:
      (prevTarget?.totalInvestedCents ?? 0) + p.totalSpendCents + (p.nextDoor?.cents ?? 0),
    localSpendCents: (prevTarget?.localSpendCents ?? 0) + p.localSpendCents,
    importSpendCents: (prevTarget?.importSpendCents ?? 0) + p.importSpendCents,
    lastUpgradedAt: p.at,
    lastUpgradedBy: p.actorId,
  };
  const recentSpends = [
    ...(prevState?.recentSpends ?? []).filter((e) => e.at > p.at - MAX_RECENT_SPEND_AGE_MS),
    { targetId: p.targetId, at: p.at, amountCents: p.totalSpendCents + (p.nextDoor?.cents ?? 0) },
  ];
  return writePublicInfraState(next, {
    version: PUBLIC_INFRA_VERSION,
    targets: {
      ...(prevState?.targets ?? {}),
      [p.targetId]: nextTargetState,
    },
    works: {
      ...prevState?.works,
      [p.targetId]: {
        targetId: p.targetId,
        nextTier: p.nextTier,
        deltaCapacity: p.deltaCapacity,
        nextAddedCapacity: p.nextAddedCapacity,
        unitLabel: p.unitLabel,
        actorId: p.actorId,
        at: p.at,
        ...(p.nextDoor === undefined ? {} : { nextDoorAt: p.nextDoor.arrivesAt }),
      },
    },
    recentSpends,
    ...(ownShops.length === 0 ? {} : { ownShops }),
  });
}

/** Where the works on a target are, as far as it is one place; the materials for a road go to it. */
export function worksPlace(w: WorldProjection, targetId: string): string | undefined {
  if (targetId === 'clinic') return trafficOf(w)?.terms.clinic;
  return w.enterprises[targetId]?.placeId;
}

/** What another town could not serve is paid back, and the works still need it. */
export function withWorksShort(
  w: WorldProjection,
  targetId: string,
  commodity: string,
  quantity: number,
): WorldProjection {
  const state = readPublicInfraState(w);
  const works = state?.works?.[targetId as PublicInfraTargetId];
  if (state === undefined || works === undefined) throw new Error('public-infra-no-works');
  const short = { ...works.short, [commodity]: (works.short?.[commodity] ?? 0) + quantity };
  return writePublicInfraState(w, {
    ...state,
    works: { ...state.works, [targetId]: { ...works, short } },
  });
}

/** The capacity is there from now on. */
function withWorksDone(
  projection: WorldProjection,
  p: PublicInfraUpgradedPayload,
): WorldProjection {
  const state = readPublicInfraState(projection);
  const target = state?.targets[p.targetId];
  if (state?.works?.[p.targetId] === undefined || target === undefined)
    throw new Error('public-infra-no-works');
  let next = projection;
  // A state-owned utility keeps so much more.
  if (p.targetId === 'water-works' || p.targetId === 'power-station') {
    const so = readStateOwnedState(next);
    const record = so?.enterprises[p.targetId];
    if (so !== undefined && record !== undefined) {
      const nextTarget = record.minShelfTarget + p.deltaCapacity;
      next = writeStateOwnedState(next, {
        ...so,
        enterprises: {
          ...so.enterprises,
          [p.targetId]: {
            ...record,
            minShelfTarget: nextTarget,
            lastChangedAt: p.at,
            lastChangedBy: p.actorId,
          },
        },
      });
      const firm = next.enterprises[p.targetId];
      const existingPolicy = firm?.operatingPolicy;
      const existingSku = existingPolicy?.skus[record.commodity];
      if (firm !== undefined && existingPolicy !== undefined && existingSku !== undefined) {
        const nextSku: EnterpriseSkuPolicy = {
          ...existingSku,
          targetShelf: (existingSku.targetShelf ?? 0) + p.deltaCapacity,
          targetStock: (existingSku.targetStock ?? 0) + p.deltaCapacity,
        };
        const updatedPolicy: EnterpriseOperatingPolicy = {
          ...existingPolicy,
          updatedAt: p.at,
          skus: {
            ...existingPolicy.skus,
            [record.commodity]: nextSku,
          },
        };
        next = {
          ...next,
          enterprises: cowSet(
            'enterprises',
            next.enterprises,
            p.targetId,
            applyEnterpriseDomainEvent(firm, {
              type: 'EnterpriseOperatingPolicyUpdated',
              policy: updatedPolicy,
            }),
          ),
        };
      }
    }
  }
  const { [p.targetId]: _done, ...works } = state.works;
  void _done;
  return writePublicInfraState(next, {
    ...state,
    targets: {
      ...state.targets,
      [p.targetId]: { ...target, tier: p.nextTier, addedCapacity: p.nextAddedCapacity },
    },
    works,
  });
}
