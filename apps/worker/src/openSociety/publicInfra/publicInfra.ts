/**
 * Public Infrastructure Expansion orchestration (`public-infra-v1`).
 *
 * Bridges read-side views (`infrastructureProjects` for `query(gov)` & `query(utilities)`) and
 * write-side execution (`civic_governance(action="public_spend", to_account="infra:<id>", amount_yuan=…)`).
 * Reuses `planMarketProcurement` from `@aivilization/world` directly so public capital spending
 * buys real local construction materials/services first and only imports shortfalls via the port.
 */
import { PROCUREMENT_SHORT } from '../enterprise/procurementWords';
import { officeChecksOf, officePaidWithinDay } from '@aivilization/governance';
import { createEventEnvelope, refusal } from '@aivilization/sim-core';
import {
  buildPublicInfraTransactions,
  effectiveClinicCapacity,
  parsePublicInfraTarget,
  planMarketProcurement,
  PUBLIC_INFRA_SPECS,
  PUBLIC_INFRA_TARGET_IDS,
  PUBLIC_INFRA_VERSION,
  publicInfraAddedCapacityOf,
  publicInfraSpentWithinDay,
  publicInfraTierOf,
  readInterTownTradeState,
  readPublicInfraState,
  readStateOwnedState,
  type PublicInfraImportPurchase,
  type PublicInfraLocalPurchase,
  type PublicInfraSpec,
  type PublicInfraTargetId,
  type PublicInfraUpgradedPayload,
  type WorldEvent,
} from '@aivilization/world';
import {
  currentPortDepthUsage,
  outsidePortSeedOf,
  outsidePortTermsOf,
} from '../outsidePortCommands';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

const toYuan = (cents: number): number => Math.round(cents) / 100;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export type InfrastructureProjectView = {
  readonly targetId: PublicInfraTargetId;
  readonly commandTarget: string;
  readonly label: string;
  readonly description: string;
  readonly unitLabel: string;
  readonly tier: number;
  readonly maxTier: number;
  readonly baseCapacity: number;
  readonly addedCapacity: number;
  readonly currentCapacity: number;
  readonly currentLoad: number;
  readonly utilizationPct: number;
  readonly nextDeltaCapacity: number;
  readonly nextMaterials: Readonly<Record<string, number>>;
  readonly estimatedCostYuan: number | null;
  readonly estimatedLocalSpendYuan: number | null;
  readonly estimatedImportSpendYuan: number | null;
  readonly procurementReady: boolean;
  readonly totalInvestedYuan: number;
  /** The call that starts it, for whoever may. */
  readonly investCommand?: string;
};

function effectiveMaterialsForTown(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  spec: PublicInfraSpec,
): Readonly<Record<string, number>> {
  const portTerms = outsidePortTermsOf(manifest) ?? manifest.townDefinition?.w1?.port;
  const portGoods = new Set((portTerms?.goods ?? []).map((g) => g.commodity));
  const localGoods = new Set(
    Object.values(state.world.residentCommerce?.offers ?? {})
      .filter((o) => o.active && o.counter === true && (o.shelf ?? 0) >= 1)
      .map((o) => o.commodity),
  );
  if (portGoods.size === 0 && localGoods.size === 0) return spec.materials;
  const filtered: Record<string, number> = {};
  for (const [commodity, qty] of Object.entries(spec.materials)) {
    if (qty <= 0) continue;
    if (portGoods.has(commodity) || localGoods.has(commodity)) {
      filtered[commodity] = qty;
    }
  }
  return Object.keys(filtered).length > 0 ? filtered : spec.materials;
}

function capacityAndLoadOf(
  state: OpenSocietyState,
  targetId: PublicInfraTargetId,
): { readonly baseCapacity: number; readonly addedCapacity: number; readonly currentLoad: number } {
  const w = state.world;
  const addedCapacity = publicInfraAddedCapacityOf(w, targetId);
  const now = w.clock.now;

  if (targetId === 'clinic') {
    const clinics = Object.values(w.locations).filter((l) => l.kind === 'healthcare');
    const baseCapacity = clinics.reduce(
      (sum, loc) => sum + Math.max(0, Math.floor(loc.capacity ?? 0)),
      0,
    );
    const clinicIds = new Set(clinics.map((l) => l.locationId));
    let currentLoad = 0;
    for (const [id, act] of Object.entries(w.activityTimeByAgent)) {
      if (act === undefined || act.availableAt <= now) continue;
      if (act.commandType !== 'AgentSeeDoctor') continue;
      const locId = w.agents[id]?.locationId;
      if (locId !== undefined && locId !== null && clinicIds.has(locId)) currentLoad += 1;
    }
    // Keep helper referenced so read-side matches single-clinic enforcement.
    const single = clinics[0];
    const effective =
      clinics.length === 1 && single !== undefined
        ? effectiveClinicCapacity(w, single.locationId)
        : baseCapacity + addedCapacity;
    return {
      baseCapacity: Math.max(0, effective - addedCapacity),
      addedCapacity,
      currentLoad,
    };
  }

  if (targetId === 'water-works' || targetId === 'power-station') {
    const so = readStateOwnedState(w)?.enterprises[targetId];
    const firm = w.enterprises[targetId];
    const effectiveTarget = so?.minShelfTarget ?? 0;
    const baseCapacity = Math.max(0, effectiveTarget - addedCapacity);
    const shelfStock = Object.values(w.residentCommerce?.offers ?? {})
      .filter(
        (o) =>
          o.active &&
          o.counter === true &&
          o.sellerAccount?.kind === 'enterprise' &&
          o.sellerAccount.id === targetId &&
          (so === undefined || o.commodity === so.commodity),
      )
      .reduce((sum, o) => sum + Math.max(0, o.shelf ?? 0), 0);
    const warehouse = so === undefined ? 0 : Math.max(0, firm?.inventory[so.commodity] ?? 0);
    const available = shelfStock + warehouse;
    // Load = drawdown from current target capacity.
    const currentLoad = Math.max(0, Math.round((effectiveTarget - available) * 100) / 100);
    return { baseCapacity, addedCapacity, currentLoad };
  }

  // `road`: aggregate inter-town daily freight capacity and today's usage.
  const trade = readInterTownTradeState(w);
  if (trade === undefined) {
    return { baseCapacity: 0, addedCapacity, currentLoad: 0 };
  }
  const day = Math.floor((now - trade.federation.startsAt) / trade.federation.dayLengthMs);
  const routes = trade.federation.routes;
  const baseCapacity = routes.reduce(
    (sum, route) => sum + Math.max(0, route.freight.dailyCapacityKg),
    0,
  );
  const currentLoad = routes.reduce(
    (sum, route) => sum + Math.max(0, trade.freightUsedKg[`${route.routeId}:${day}`] ?? 0),
    0,
  );
  // Each route gains `addedCapacity`.
  const totalAdded = routes.length > 0 ? addedCapacity * routes.length : addedCapacity;
  return {
    baseCapacity: Math.round(baseCapacity * 1000) / 1000,
    addedCapacity: Math.round(totalAdded * 1000) / 1000,
    currentLoad: Math.round(currentLoad * 1000) / 1000,
  };
}

function estimateProcurement(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  materials: Readonly<Record<string, number>>,
) {
  const portTerms = outsidePortTermsOf(manifest);
  const extPolicy =
    state.world.townSafeguards?.policy.externalTrade ??
    manifest.townDefinition?.economy.externalTrade;
  return planMarketProcurement({
    projection: state.world,
    buyerId: 'treasury',
    buyerKind: 'enterprise',
    actorAgentId: actorId,
    needs: materials,
    buyFrom: 'town-first',
    maxTotalCents: Number.MAX_SAFE_INTEGER,
    ...(portTerms === undefined
      ? {}
      : {
          portTerms,
          portSeed: outsidePortSeedOf(manifest),
          portUsage: currentPortDepthUsage(state),
        }),
    ...(extPolicy === undefined ? {} : { externalTradePolicy: extPolicy }),
    at: state.world.clock.now,
  });
}

/** Whether this resident holds the office that pays out of the treasury now. */
export function holdsPayOffice(state: OpenSocietyState, actorId: string): boolean {
  const offices = state.world.publicGovernance?.authority.offices;
  return (
    offices?.offices.some(
      (office) =>
        office.actions.includes('pay') && offices.seats[office.id]?.holder?.residentId === actorId,
    ) === true
  );
}

/** Compact read-side catalog of public infrastructure projects for `query(gov)` & `query(utilities)`. */
export function buildInfrastructureProjectsView(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly InfrastructureProjectView[] {
  const infraState = readPublicInfraState(state.world);
  const mayPay = holdsPayOffice(state, actorId);
  return PUBLIC_INFRA_TARGET_IDS.map((targetId) => {
    const spec = PUBLIC_INFRA_SPECS[targetId];
    const tier = publicInfraTierOf(state.world, targetId);
    const { baseCapacity, addedCapacity, currentLoad } = capacityAndLoadOf(state, targetId);
    const currentCapacity = Math.round((baseCapacity + addedCapacity) * 1000) / 1000;
    const utilizationPct =
      currentCapacity > 0 ? round2(Math.min(100, (currentLoad / currentCapacity) * 100)) : 0;
    const materials = effectiveMaterialsForTown(state, manifest, spec);
    const quote = estimateProcurement(state, manifest, actorId, materials);
    const estimatedCostYuan = quote.ok ? toYuan(quote.totalSpendCents) : null;
    const commandTarget = `infra:${targetId}`;
    return {
      targetId,
      commandTarget,
      label: spec.label,
      description: spec.description,
      unitLabel: spec.unitLabel,
      tier,
      maxTier: spec.maxTier,
      baseCapacity,
      addedCapacity,
      currentCapacity,
      currentLoad,
      utilizationPct,
      nextDeltaCapacity: spec.deltaCapacity,
      nextMaterials: materials,
      estimatedCostYuan,
      estimatedLocalSpendYuan: quote.ok ? toYuan(quote.localSpendCents) : null,
      estimatedImportSpendYuan: quote.ok ? toYuan(quote.importSpendCents) : null,
      procurementReady: quote.ok && tier < spec.maxTier,
      totalInvestedYuan: toYuan(infraState?.targets[targetId]?.totalInvestedCents ?? 0),
      // Only whoever holds the purse can start it.
      ...(mayPay && quote.ok && tier < spec.maxTier
        ? {
            investCommand: `civic_governance(action="public_spend", to_account="${commandTarget}", amount_yuan=${estimatedCostYuan})`,
          }
        : {}),
    };
  });
}

export type PublicInfraPlanResult =
  | {
      readonly ok: true;
      readonly event: WorldEvent;
      readonly targetId: PublicInfraTargetId;
      readonly label: string;
      readonly nextTier: number;
      readonly deltaCapacity: number;
      readonly nextAddedCapacity: number;
      readonly unitLabel: string;
      readonly localSpendCents: number;
      readonly importSpendCents: number;
      readonly totalSpendCents: number;
      readonly materials: Readonly<Record<string, number>>;
      readonly remainingDailyCapCents: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly detail?: Readonly<Record<string, unknown>>;
    };

/**
 * Pure planner that validates sitting-office authority, treasury balance, daily pay cap, and
 * real material procurement before emitting one atomic `PublicInfraUpgraded` event.
 */
export function planPublicInfraUpgrade(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly rawTarget: string;
  readonly maxBudgetCents?: number;
  readonly note?: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): PublicInfraPlanResult {
  const { state, manifest, actorId, requestId, nextSequence } = input;
  const targetId = parsePublicInfraTarget(input.rawTarget);
  if (targetId === undefined) {
    return {
      ok: false,
      error: 'public-infra-unknown-target',
      message: `未知的公共基建标的「${input.rawTarget}」。可选：infra:clinic、infra:water-works、infra:power-station、infra:road。`,
    };
  }
  const spec = PUBLIC_INFRA_SPECS[targetId];
  const w = state.world;
  const now = w.clock.now;

  // 1. Authorization: only a sitting holder of a pay-authorized public office (e.g. mayor).
  const offices = w.publicGovernance?.authority.offices;
  const payOffices = offices?.offices.filter((o) => o.actions.includes('pay')) ?? [];
  const heldOffice = payOffices.find((o) => offices?.seats[o.id]?.holder?.residentId === actorId);
  if (heldOffice === undefined || offices === undefined) {
    return {
      ok: false,
      error: refusal('public-office-holder-required'),
      message: '只有现任在任镇长（持有财政拨付权限的公职官员）才能发起公共基建扩容投资。',
    };
  }

  // 2. Tier cap check.
  const currentTier = publicInfraTierOf(w, targetId);
  if (currentTier >= spec.maxTier) {
    return {
      ok: false,
      error: 'public-infra-max-tier',
      message: `「${spec.label}」已达到最高扩容档位（${spec.maxTier} 级）。`,
    };
  }

  // 3. Treasury balance & combined daily fiscal cap check.
  const treasuryCents = w.treasury ?? 0;
  const checks = officeChecksOf(offices.policy);
  const dailyCapCents =
    checks === undefined
      ? Math.max(0, treasuryCents)
      : Math.floor(checks.maxDailyPayShare * Math.max(0, treasuryCents));
  const paidTodayCents =
    officePaidWithinDay(offices, heldOffice.id, now) +
    publicInfraSpentWithinDay(w, now, offices.policy.dayMs);
  const remainingCapCents = Math.max(0, dailyCapCents - paidTodayCents);
  const budgetCap =
    input.maxBudgetCents !== undefined
      ? Math.min(treasuryCents, input.maxBudgetCents)
      : Math.min(treasuryCents, remainingCapCents);

  // 4. Real material procurement via shared `planMarketProcurement` (local counters first).
  const materials = effectiveMaterialsForTown(state, manifest, spec);
  const portTerms = outsidePortTermsOf(manifest);
  const extPolicy =
    w.townSafeguards?.policy.externalTrade ?? manifest.townDefinition?.economy.externalTrade;
  const plan = planMarketProcurement({
    projection: w,
    buyerId: 'treasury',
    buyerKind: 'enterprise',
    actorAgentId: actorId,
    needs: materials,
    buyFrom: 'town-first',
    maxTotalCents: Math.max(0, budgetCap),
    ...(portTerms === undefined
      ? {}
      : {
          portTerms,
          portSeed: outsidePortSeedOf(manifest),
          portUsage: currentPortDepthUsage(state),
        }),
    ...(extPolicy === undefined ? {} : { externalTradePolicy: extPolicy }),
    at: now,
  });

  if (!plan.ok) {
    if (plan.reason === 'budget-exceeded') {
      const requiredYuan = toYuan(plan.requiredCents ?? 0);
      const isDailyCap =
        plan.requiredCents !== undefined &&
        plan.requiredCents <= treasuryCents &&
        plan.requiredCents > remainingCapCents;
      return {
        ok: false,
        error: isDailyCap
          ? refusal('public-office-daily-pay-limit')
          : 'public-infra-budget-exceeded',
        message: isDailyCap
          ? `「${spec.label}」本期实际采购需要 ${requiredYuan} 元，超过今日剩余可拨限额 ${toYuan(remainingCapCents)} 元（国库余额 ${toYuan(treasuryCents)} 元）。`
          : `「${spec.label}」本期实际采购需要 ${requiredYuan} 元，超过可用预算上限 ${toYuan(Math.max(0, budgetCap))} 元（国库余额 ${toYuan(treasuryCents)} 元）。`,
        detail: {
          requiredYuan,
          treasuryBalanceYuan: toYuan(treasuryCents),
          remainingDailyCapYuan: toYuan(remainingCapCents),
        },
      };
    }
    return {
      ok: false,
      error: `public-infra-${plan.reason}`,
      message: `「${spec.label}」建材采购未凑齐：${PROCUREMENT_SHORT[plan.reason]}，请先补充本地库存或待口岸配额刷新。`,
      detail: { shortByCommodity: plan.shortByCommodity },
    };
  }

  if (plan.totalSpendCents > remainingCapCents) {
    return {
      ok: false,
      error: refusal('public-office-daily-pay-limit'),
      message: `「${spec.label}」本期采购需 ${toYuan(plan.totalSpendCents)} 元，超过今日剩余可拨限额 ${toYuan(remainingCapCents)} 元。`,
      detail: {
        requiredYuan: toYuan(plan.totalSpendCents),
        remainingDailyCapYuan: toYuan(remainingCapCents),
      },
    };
  }

  const localPurchases: PublicInfraLocalPurchase[] = [];
  const importPurchases: PublicInfraImportPurchase[] = [];
  for (const allocation of plan.allocations) {
    if (allocation.source === 'local-counter') {
      localPurchases.push({
        offerId: allocation.offerId,
        offerRevision: allocation.offerRevision,
        sellerAccount: allocation.sellerAccount,
        commodity: allocation.commodity,
        quantity: allocation.quantity,
        unitPriceCents: allocation.unitPriceCents,
        totalCents: allocation.totalCents,
      });
    } else {
      importPurchases.push({
        commodity: allocation.commodity,
        quantity: allocation.quantity,
        unitPriceCents: allocation.unitPriceCents,
        totalCents: allocation.totalCents,
        mode: allocation.mode,
      });
    }
  }

  const transactions = buildPublicInfraTransactions({
    transactionPrefix: `infra:${requestId}:${targetId}`,
    localPurchases,
    importPurchases,
  });
  const nextTier = currentTier + 1;
  const nextAddedCapacity = publicInfraAddedCapacityOf(w, targetId) + spec.deltaCapacity;
  const payload: PublicInfraUpgradedPayload = {
    version: PUBLIC_INFRA_VERSION,
    targetId,
    nextTier,
    deltaCapacity: spec.deltaCapacity,
    nextAddedCapacity,
    unitLabel: spec.unitLabel,
    actorId,
    officeId: heldOffice.id,
    at: now,
    materials,
    localPurchases,
    importPurchases,
    localSpendCents: plan.localSpendCents,
    importSpendCents: plan.importSpendCents,
    totalSpendCents: plan.totalSpendCents,
    transactions,
    ...(input.note === undefined ? {} : { note: input.note.slice(0, 500) }),
  };

  const event = createEventEnvelope({
    id: `${requestId}:public-infra:${targetId}`,
    simulationId: manifest.simulationId,
    type: 'PublicInfraUpgraded',
    sequence: nextSequence,
    occurredAt: now,
    payload,
  }) as unknown as WorldEvent;

  return {
    ok: true,
    event,
    targetId,
    label: spec.label,
    nextTier,
    deltaCapacity: spec.deltaCapacity,
    nextAddedCapacity,
    unitLabel: spec.unitLabel,
    localSpendCents: plan.localSpendCents,
    importSpendCents: plan.importSpendCents,
    totalSpendCents: plan.totalSpendCents,
    materials,
    remainingDailyCapCents: Math.max(0, remainingCapCents - plan.totalSpendCents),
  };
}
