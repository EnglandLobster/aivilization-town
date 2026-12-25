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
import type { InsiderCompared } from './procurement';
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

export type PublicInfraState = {
  readonly version: typeof PUBLIC_INFRA_VERSION;
  readonly targets: Readonly<Partial<Record<PublicInfraTargetId, PublicInfraTargetState>>>;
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
};

export type PublicInfraUpgradedPayload = {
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
        from: economicAccount('treasury', 'town'),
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
        from: economicAccount('treasury', 'town'),
        to: economicAccount('external', 'port'),
        amount: ip.totalCents,
      }),
    );
  }
  return transactions;
}

/**
 * Projection applier for `PublicInfraUpgraded` (registered from `gen2DomainApplier.ts`).
 * Replays strictly from event payload facts with full money-supply and shelf conservation checks.
 */
export function applyPublicInfraUpgradedEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'PublicInfraUpgraded') return undefined;
  const p = event.payload;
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

  // 3. Apply real physical capacity expansion to state-owned utilities (`water-works` / `power-station`).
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
    tier: p.nextTier,
    addedCapacity: p.nextAddedCapacity,
    totalInvestedCents: (prevTarget?.totalInvestedCents ?? 0) + p.totalSpendCents,
    localSpendCents: (prevTarget?.localSpendCents ?? 0) + p.localSpendCents,
    importSpendCents: (prevTarget?.importSpendCents ?? 0) + p.importSpendCents,
    lastUpgradedAt: p.at,
    lastUpgradedBy: p.actorId,
  };
  const recentSpends = [
    ...(prevState?.recentSpends ?? []).filter((e) => e.at > p.at - MAX_RECENT_SPEND_AGE_MS),
    { targetId: p.targetId, at: p.at, amountCents: p.totalSpendCents },
  ];
  return writePublicInfraState(next, {
    version: PUBLIC_INFRA_VERSION,
    targets: {
      ...(prevState?.targets ?? {}),
      [p.targetId]: nextTargetState,
    },
    recentSpends,
    ...(ownShops.length === 0 ? {} : { ownShops }),
  });
}
