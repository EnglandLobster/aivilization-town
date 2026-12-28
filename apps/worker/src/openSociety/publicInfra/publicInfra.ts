/**
 * Public Infrastructure Expansion orchestration (`public-infra-v1`).
 *
 * Bridges read-side views (`infrastructureProjects` for `query(gov)` & `query(utilities)`) and
 * write-side execution (`civic_governance(action="public_spend", to_account="infra:<id>", amount_yuan=…)`).
 * Reuses `planMarketProcurement` from `@aivilization/world` directly so public capital spending
 * buys real local construction materials/services first and only imports shortfalls via the port.
 */
import { PROCUREMENT_SHORT } from '../enterprise/procurementWords';
import {
  officeChecksOf,
  officeDayMoney,
  officeSpendsWithinDay,
  spentCents,
} from '@aivilization/governance';
import { createEventEnvelope, refusal } from '@aivilization/sim-core';
import { portGateAt } from '@aivilization/economy';
import {
  applyWorldEvent,
  buildPublicInfraTransactions,
  freeTreasuryCents,
  freightFor,
  handleOrderNextDoorCommand,
  effectiveClinicCapacity,
  parsePublicInfraTarget,
  planMarketProcurement,
  PUBLIC_INFRA_SPECS,
  PUBLIC_INFRA_TARGET_IDS,
  PUBLIC_INFRA_VERSION,
  publicInfraAddedCapacityOf,
  publicInfraTierOf,
  readInterTownTradeState,
  readPublicInfraState,
  readStateOwnedState,
  publicServiceBalance,
  townBorrowingsOf,
  townProjectFundDrawnTransaction,
  type InsiderCompared,
  type ProcurementAllocation,
  type PublicInfraImportPurchase,
  type PublicInfraLocalPurchase,
  type PublicInfraSpec,
  type PublicInfraTargetId,
  type PublicInfraOrderedPayload,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { dayLengthOfState, formatTownTime } from '../aiNative/selfHeal';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { outsidePortOf } from '../outside';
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
  /** In the neighbour towns, freight and all. */
  readonly estimatedNextDoorSpendYuan: number | null;
  readonly estimatedImportSpendYuan: number | null;
  /** Works on it are paid and wait for their materials. */
  readonly underWay?: string;
  readonly procurementReady: boolean;
  readonly totalInvestedYuan: number;
  /** Where shops the spender has a part in stand against the others, for all to read. */
  readonly ownShop?: string;
  /** The call that starts it, for whoever may. */
  readonly investCommand?: string;
  /** Why whoever holds the purse cannot start it now. */
  readonly waitsFor?: string;
};

function effectiveMaterialsForTown(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  spec: PublicInfraSpec,
): Readonly<Record<string, number>> {
  const portTerms = manifest.townDefinition?.w1?.port;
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
  const port = outsidePortOf(state, manifest);
  return planMarketProcurement({
    projection: state.world,
    buyerId: 'treasury',
    buyerKind: 'enterprise',
    actorAgentId: actorId,
    needs: materials,
    buyFrom: 'town-first',
    insidersAtBest: true,
    maxTotalCents: Number.MAX_SAFE_INTEGER,
    ...(port === undefined ? {} : { port }),
    ...worksCanWait(manifest, materials),
    at: state.world.clock.now,
  });
}

/** Works begin when all is there, so a lorry from a neighbour town is as good as any other. */
const worksCanWait = (
  manifest: OpenSocietyManifest,
  materials: Readonly<Record<string, number>>,
) => ({
  definition: manifest.townDefinition,
  stock: Object.fromEntries(Object.keys(materials).map((good) => [good, { has: 0, perHour: 0 }])),
});

const nextDoorOf = (allocations: readonly ProcurementAllocation[]) =>
  allocations.flatMap((one) => (one.source === 'neighbour-town' ? [one] : []));
const centsOf = (all: readonly { readonly totalCents: number }[]): number =>
  all.reduce((sum, { totalCents }) => sum + totalCents, 0);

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

/**
 * How a shop of the spender's own came out against the others: the town buys there at no more than
 * the goods cost elsewhere, and says so.
 */
export function insidersText(world: WorldProjection, insiders: readonly InsiderCompared[]): string {
  return insiders
    .map(({ sellerId, commodity, unitPriceCents, elsewhereCents, bought }) => {
      const shop = world.enterprises[sellerId]?.name ?? sellerId;
      const price = `${commodity} ${toYuan(unitPriceCents)} 元`;
      if (elsewhereCents === undefined)
        return `「${shop}」的${price}：花公款的人自己有份的店，别处没有这货可比价，不能买`;
      const against = `别处最低 ${toYuan(elsewhereCents)} 元`;
      return unitPriceCents <= elsewhereCents
        ? `「${shop}」的${price}，${against}：花公款的人自己有份的店，比过价不贵，${bought > 0 ? `买 ${bought} 份` : '可以买'}，记在公开的账上`
        : `「${shop}」的${price}，${against}：花公款的人自己有份的店，比别处贵就不能买`;
    })
    .join('；');
}

/**
 * What may still be paid out of the treasury today, by the town's rule on its officers: a share of
 * the treasury a day, less what went out within one. Undefined where the town has no such rule.
 */
export function publicMoneyToday(world: WorldProjection):
  | {
      readonly share: number;
      readonly capCents: number;
      readonly paidCents: number;
      /** When the first of what was paid is a day old, and how much may be paid again by that. */
      readonly next?: { readonly at: number; readonly cents: number };
    }
  | undefined {
  const offices = world.publicGovernance?.authority.offices;
  const checks = offices === undefined ? undefined : officeChecksOf(offices.policy);
  const office = offices?.offices.find((one) => one.actions.includes('pay'));
  if (offices === undefined || checks === undefined || office === undefined) return undefined;
  const { now } = world.clock;
  const spends = officeSpendsWithinDay(
    offices,
    office.id,
    now,
    readPublicInfraState(world)?.recentSpends ?? [],
  );
  const firstAt = Math.min(...spends.map(({ at }) => at));
  return {
    share: checks.maxDailyPayShare,
    capCents: officeDayMoney(offices, freeTreasuryCents(world)),
    paidCents: spentCents(spends),
    ...(spends.length === 0
      ? {}
      : {
          next: {
            at: firstAt + offices.policy.dayMs,
            cents: spentCents(spends.filter(({ at }) => at === firstAt)),
          },
        }),
  };
}

/** When the last of what works on a target wait for is there. */
const worksDoneAt = (w: WorldProjection, targetId: PublicInfraTargetId): number =>
  Math.max(
    w.clock.now,
    freightFor(w, { kind: 'works', id: targetId }).at(-1)?.expectedAt ?? 0,
    readPublicInfraState(w)?.works?.[targetId]?.nextDoorAt ?? 0,
  );

/** Compact read-side catalog of public infrastructure projects for `query(gov)` & `query(utilities)`. */
export function buildInfrastructureProjectsView(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly InfrastructureProjectView[] {
  const infraState = readPublicInfraState(state.world);
  const mayPay = holdsPayOffice(state, actorId);
  const spenderId = townRepresentativeOf(state.world) ?? actorId;
  const today = publicMoneyToday(state.world);
  const roomCents = today === undefined ? Infinity : Math.max(0, today.capCents - today.paidCents);
  return PUBLIC_INFRA_TARGET_IDS.map((targetId) => {
    const spec = PUBLIC_INFRA_SPECS[targetId];
    const tier = publicInfraTierOf(state.world, targetId);
    const under = infraState?.works?.[targetId];
    const { baseCapacity, addedCapacity, currentLoad } = capacityAndLoadOf(state, targetId);
    const currentCapacity = Math.round((baseCapacity + addedCapacity) * 1000) / 1000;
    const utilizationPct =
      currentCapacity > 0 ? round2(Math.min(100, (currentLoad / currentCapacity) * 100)) : 0;
    const materials = effectiveMaterialsForTown(state, manifest, spec);
    // As whoever holds the purse would buy it, whoever reads.
    const quote = estimateProcurement(state, manifest, spenderId, materials);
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
      estimatedNextDoorSpendYuan: quote.ok ? toYuan(centsOf(nextDoorOf(quote.allocations))) : null,
      estimatedImportSpendYuan: quote.ok
        ? toYuan(quote.importSpendCents - centsOf(nextDoorOf(quote.allocations)))
        : null,
      ...(under === undefined
        ? {}
        : {
            underWay: `第 ${under.nextTier} 档已付款，材料约 ${formatTownTime(worksDoneAt(state.world, targetId), dayLengthOfState(state))} 到齐，到齐完工`,
          }),
      procurementReady: quote.ok && tier < spec.maxTier && under === undefined,
      totalInvestedYuan: toYuan(infraState?.targets[targetId]?.totalInvestedCents ?? 0),
      ...((quote.ok ? quote : quote.available).insiders.length > 0
        ? { ownShop: insidersText(state.world, (quote.ok ? quote : quote.available).insiders) }
        : {}),
      // Only whoever holds the purse can start it.
      ...(mayPay && quote.ok && tier < spec.maxTier && under === undefined
        ? quote.totalSpendCents > roomCents
          ? { waitsFor: `马上能拨 ${toYuan(roomCents)} 元，还不够开这一档` }
          : {
              investCommand: `civic_governance(action="public_spend", to_account="${commandTarget}", amount_yuan=${estimatedCostYuan})`,
            }
        : {}),
    };
  });
}

export type PublicInfraPlanResult =
  | {
      readonly ok: true;
      readonly events: readonly WorldEvent[];
      /** When the last of the materials is there. */
      readonly expectedAt: number;
      readonly targetId: PublicInfraTargetId;
      readonly label: string;
      readonly nextTier: number;
      readonly deltaCapacity: number;
      readonly nextAddedCapacity: number;
      readonly unitLabel: string;
      readonly localSpendCents: number;
      readonly nextDoorSpendCents: number;
      readonly importSpendCents: number;
      readonly totalSpendCents: number;
      readonly insiders: readonly InsiderCompared[];
      readonly materials: Readonly<Record<string, number>>;
      readonly remainingDailyCapCents: number;
      /** Set when paid out of a town loan's ring-fenced project fund. */
      readonly projectFundSpentCents?: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly detail?: Readonly<Record<string, unknown>>;
    };

/**
 * Pure planner that validates sitting-office authority, treasury balance, daily pay cap, and
 * real material procurement before emitting one atomic `PublicInfraOrdered` event; the capacity is there when the lorries are.
 */
export function planPublicInfraUpgrade(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly rawTarget: string;
  readonly maxBudgetCents?: number;
  readonly projectLoanId?: string;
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

  if (readPublicInfraState(w)?.works?.[targetId] !== undefined) {
    return {
      ok: false,
      error: 'public-infra-works-under-way',
      message: `「${spec.label}」上一档的材料还在路上，约 ${formatTownTime(worksDoneAt(w, targetId), dayLengthOfState(state))} 到齐；完工后才能再投下一档。`,
    };
  }

  // 3. Treasury balance & combined daily fiscal cap check, or a loan's ring-fenced project account.
  const borrowedLoan =
    input.projectLoanId === undefined ? undefined : townBorrowingsOf(w).loans[input.projectLoanId];
  if (
    input.projectLoanId !== undefined &&
    (borrowedLoan === undefined || borrowedLoan.project !== targetId)
  )
    return {
      ok: false,
      error: 'public-project-loan-mismatch',
      message: '这笔工程借款专户不是给这一项工程的，专款不能挪用到别的工程。',
    };
  const projectFundCents =
    borrowedLoan === undefined
      ? undefined
      : publicServiceBalance(w, borrowedLoan.projectFundService);
  const treasuryCents = projectFundCents ?? freeTreasuryCents(w);
  const today = projectFundCents === undefined ? publicMoneyToday(w) : undefined;
  const remainingCapCents =
    projectFundCents ??
    Math.max(0, today === undefined ? treasuryCents : today.capCents - today.paidCents);
  const roomAgain =
    projectFundCents !== undefined
      ? '（来自本工程借款专户）'
      : today?.next === undefined
        ? ''
        : `，${formatTownTime(today.next.at, dayLengthOfState(state))} 起又能拨 ${toYuan(today.next.cents)} 元`;
  const budgetCap =
    input.maxBudgetCents !== undefined
      ? Math.min(treasuryCents, input.maxBudgetCents)
      : (projectFundCents ?? Math.min(treasuryCents, remainingCapCents));

  // 4. Real material procurement via shared `planMarketProcurement` (local counters first).
  const materials = effectiveMaterialsForTown(state, manifest, spec);
  const port = outsidePortOf(state, manifest);
  const plan = planMarketProcurement({
    projection: w,
    buyerId: 'treasury',
    buyerKind: 'enterprise',
    actorAgentId: actorId,
    needs: materials,
    buyFrom: 'town-first',
    insidersAtBest: true,
    maxTotalCents: Math.max(0, budgetCap),
    ...(port === undefined ? {} : { port }),
    ...worksCanWait(manifest, materials),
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
        error: isDailyCap ? 'public-office-daily-pay-limit' : 'public-infra-budget-exceeded',
        message: isDailyCap
          ? `「${spec.label}」本期实际采购需要 ${requiredYuan} 元，超过现在还能拨的 ${toYuan(remainingCapCents)} 元${roomAgain}；镇库现有 ${toYuan(treasuryCents)} 元。`
          : `「${spec.label}」本期实际采购需要 ${requiredYuan} 元，超过可用预算上限 ${toYuan(Math.max(0, budgetCap))} 元（镇库现有 ${toYuan(treasuryCents)} 元）。`,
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
      error: 'public-office-daily-pay-limit',
      message: `「${spec.label}」本期采购需 ${toYuan(plan.totalSpendCents)} 元，超过现在还能拨的 ${toYuan(remainingCapCents)} 元${roomAgain}。`,
      detail: {
        requiredYuan: toYuan(plan.totalSpendCents),
        remainingDailyCapYuan: toYuan(remainingCapCents),
      },
    };
  }

  const nextTier = currentTier + 1;
  const nextAddedCapacity = publicInfraAddedCapacityOf(w, targetId) + spec.deltaCapacity;
  const bought = worksPurchaseEvents({
    state,
    manifest,
    requestId,
    nextSequence,
    plan,
    works: {
      targetId,
      nextTier,
      deltaCapacity: spec.deltaCapacity,
      nextAddedCapacity,
      unitLabel: spec.unitLabel,
      actorId,
      at: now,
    },
    more: {
      officeId: heldOffice.id,
      materials,
      ...(input.note === undefined ? {} : { note: input.note.slice(0, 500) }),
    },
  });
  const nextDoorSpendCents = centsOf(nextDoorOf(plan.allocations));

  let allEvents: readonly WorldEvent[] = bought;
  if (borrowedLoan !== undefined) {
    const drawnId = `${requestId}:project-fund-drawn`;
    const transaction = townProjectFundDrawnTransaction({
      eventId: drawnId,
      service: borrowedLoan.projectFundService,
      amountCents: plan.totalSpendCents,
    });
    const drawn = createEventEnvelope({
      id: drawnId,
      simulationId: manifest.simulationId,
      type: 'TownProjectFundDrawn',
      occurredAt: now,
      sequence: nextSequence,
      payload: {
        loanId: borrowedLoan.loanId,
        service: borrowedLoan.projectFundService,
        amountCents: plan.totalSpendCents,
        transaction,
      },
    }) as unknown as WorldEvent;
    allEvents = [drawn, ...bought.map((event) => ({ ...event, sequence: event.sequence + 1 }))];
  }

  return {
    ok: true,
    events: allEvents,
    expectedAt: worksDoneAt(allEvents.reduce(applyWorldEvent, w), targetId),
    targetId,
    label: spec.label,
    nextTier,
    deltaCapacity: spec.deltaCapacity,
    nextAddedCapacity,
    unitLabel: spec.unitLabel,
    localSpendCents: plan.localSpendCents,
    nextDoorSpendCents,
    importSpendCents: plan.importSpendCents - nextDoorSpendCents,
    totalSpendCents: plan.totalSpendCents,
    insiders: plan.insiders,
    materials,
    remainingDailyCapCents: Math.max(0, remainingCapCents - plan.totalSpendCents),
    ...(projectFundCents === undefined ? {} : { projectFundSpentCents: plan.totalSpendCents }),
  };
}

type WorksPurchase = Extract<ReturnType<typeof planMarketProcurement>, { readonly ok: true }>;

/** What works take is bought: here and at the port in one fact, and an order for each counter next door. */
function worksPurchaseEvents(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly plan: WorksPurchase;
  readonly works: Pick<
    PublicInfraOrderedPayload,
    'targetId' | 'nextTier' | 'deltaCapacity' | 'nextAddedCapacity' | 'unitLabel' | 'actorId' | 'at'
  >;
  readonly more: Pick<PublicInfraOrderedPayload, 'officeId' | 'materials' | 'note' | 'again'>;
}): readonly WorldEvent[] {
  const { state, manifest, requestId, nextSequence, plan, works, more } = input;
  const { targetId, actorId, at: now } = works;
  const { simulationId, townDefinition: definition } = manifest;
  const port = outsidePortOf(state, manifest);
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
    } else if (allocation.source === 'outside-port') {
      importPurchases.push({
        commodity: allocation.commodity,
        quantity: allocation.quantity,
        unitPriceCents: allocation.unitPriceCents,
        totalCents: allocation.totalCents,
        mode: 'port-v3',
        gateAt: portGateAt(port!.terms, now),
      });
    }
  }

  const transactions = buildPublicInfraTransactions({
    transactionPrefix: `infra:${requestId}:${targetId}`,
    localPurchases,
    importPurchases,
  });
  const orders: WorldEvent[] = [];
  let nextDoorCents = 0;
  let arrivesAt = 0;
  let world = state.world;
  for (const [index, one] of nextDoorOf(plan.allocations).entries()) {
    const ordered =
      definition === undefined
        ? undefined
        : handleOrderNextDoorCommand({
            command: {
              id: `${requestId}:next-door:${index}`,
              simulationId,
              issuedAt: now,
              actorId,
              nextSequence: nextSequence + 1 + orders.length,
            },
            projection: world,
            definition,
            counterId: one.counterId,
            quantity: one.quantity,
            forWorksId: targetId,
          });
    // The plan was made of this very state: nothing can have come between.
    if (ordered?.status !== 'accepted') throw new Error('public-infra-order-next-door-refused');
    for (const event of ordered.events) {
      orders.push(event);
      world = applyWorldEvent(world, event);
    }
    nextDoorCents += one.totalCents;
    arrivesAt = Math.max(arrivesAt, one.arrivesAt);
  }
  const importSpendCents = centsOf(importPurchases);
  const payload: PublicInfraOrderedPayload = {
    version: PUBLIC_INFRA_VERSION,
    ...works,
    ...more,
    localPurchases,
    importPurchases,
    localSpendCents: plan.localSpendCents,
    importSpendCents,
    totalSpendCents: plan.localSpendCents + importSpendCents,
    ...(orders.length === 0 ? {} : { nextDoor: { cents: nextDoorCents, arrivesAt } }),
    ...(plan.insiders.length === 0 ? {} : { insiders: plan.insiders }),
    transactions,
  };
  return [
    createEventEnvelope({
      id: `${requestId}:public-infra:${targetId}`,
      simulationId,
      type: 'PublicInfraOrdered',
      sequence: nextSequence,
      occurredAt: now,
      payload,
    }) as unknown as WorldEvent,
    ...orders,
  ];
}

/**
 * Works another town could not serve after all buy what they lack here or at the port, out of what
 * came back; when that is not to be had yet, at the next hour. Undefined: none lack anything.
 */
export function worksBoughtAgain(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): readonly WorldEvent[] | undefined {
  const { state, manifest, requestId } = input;
  const { world } = state;
  for (const { short, nextDoorAt: _late, ...works } of Object.values(
    readPublicInfraState(world)?.works ?? {},
  )) {
    void _late;
    if (short === undefined) continue;
    const port = outsidePortOf(state, manifest);
    const plan = planMarketProcurement({
      projection: world,
      buyerId: 'treasury',
      buyerKind: 'enterprise',
      actorAgentId: works.actorId,
      needs: short,
      buyFrom: 'town-first',
      insidersAtBest: true,
      maxTotalCents: Math.max(0, world.treasury ?? 0),
      ...(port === undefined ? {} : { port }),
      at: world.clock.now,
    });
    if (!plan.ok) continue;
    return worksPurchaseEvents({
      state,
      manifest,
      requestId,
      nextSequence: state.worldSequence + 1,
      plan,
      works: { ...works, at: world.clock.now },
      more: { materials: short, again: true },
    });
  }
  return undefined;
}
