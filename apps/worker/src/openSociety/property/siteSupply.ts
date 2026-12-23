/**
 * What the town does for a building site between its people's shifts (`construction`): buys the
 * material the firm still needs, the way its owner decided, and says so when the work stands
 * still. Every purchase is a shop's purchase (`planMarketProcurement`); a site buys no more than
 * it can also pay the hands to build in.
 */
import { earnedPayrollArrears, isEnterpriseOperational } from '@aivilization/enterprise';
import {
  CONSTRUCTION_STEP_MS,
  materialsForWork,
  workLeftMs,
  workStockAllows,
} from '@aivilization/premises';
import type { OutsidePort } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  comingFromTowns,
  CONSTRUCTION_TRADE,
  firmPurchaseEvents,
  goodsMissing,
  planMarketProcurement,
  proficiencyOf,
  wagesOwedEvents,
  type ConstructionSite,
  type ConstructionStall,
  type ProcurementPlanResult,
  type WorldEvent,
  type WorldProjection,
  type WorkProficiencyTerms,
} from '@aivilization/world';
import type { OpenSocietyManifest } from '../types';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** What a firm has, and what it waits for from other towns. */
function withComing(world: WorldProjection, enterpriseId: string): Record<string, number> {
  const has: Record<string, number> = { ...world.enterprises[enterpriseId]?.inventory };
  for (const [good, coming] of Object.entries(comingFromTowns(world, enterpriseId)))
    has[good] = (has[good] ?? 0) + coming;
  return has;
}

/**
 * What a firm's hands cost for so much work, at the wage it offers and the pace of those it has
 * (a practised hand's while it has none); nothing when it hires nobody.
 */
export function siteWageCents(
  world: WorldProjection,
  enterpriseId: string,
  workMs: number,
  proficiency: WorkProficiencyTerms | undefined,
): number {
  const firm = world.enterprises[enterpriseId];
  const { wageOffer = 0, openSlots = 0 } = firm?.jobPosting ?? {};
  const seconds = world.residentLabor?.configuration.pay.referenceSeconds;
  if (seconds === undefined || (openSlots === 0 && firm?.employeeAgentIds.length === 0)) return 0;
  const hands = firm?.employeeAgentIds ?? [];
  const pace =
    hands.length === 0
      ? 1
      : hands.reduce(
          (sum, id) =>
            sum +
            (proficiencyOf(
              world,
              proficiency === undefined ? {} : { proficiency },
              id,
              CONSTRUCTION_TRADE,
            )?.output ?? 1),
          0,
        ) / hands.length;
  return Math.ceil((wageOffer * workMs) / pace / 1000 / seconds);
}

/** How far a building gets on the material its firm has, in percent of the whole. */
export function materialsReach(world: WorldProjection, site: ConstructionSite): number {
  const stock = world.enterprises[site.enterpriseId]?.inventory ?? {};
  return Math.floor(((site.workedMs + workStockAllows(site, stock)) / site.workMs) * 100);
}

type Order = {
  readonly plan: ProcurementPlanResult | undefined;
  /** Its cash builds only part of what is left. */
  readonly moneyShort: boolean;
};

/** What to buy now: material for all that is left, or for as much of it as the cash builds. */
function orderFor(input: {
  readonly world: WorldProjection;
  readonly manifest: OpenSocietyManifest;
  readonly site: ConstructionSite;
  readonly port: OutsidePort | undefined;
  readonly at: number;
}): Order {
  const { world, manifest, site, port, at } = input;
  const firm = world.enterprises[site.enterpriseId]!;
  const policy = firm.operatingPolicy;
  const owed = firm.earnedPayroll === undefined ? 0 : earnedPayrollArrears(firm.earnedPayroll);
  const cash = Math.max(0, Math.floor(firm.balance - owed - (policy?.cashReserveCents ?? 0)));
  const externalTradePolicy =
    world.townSafeguards?.policy.externalTrade ?? manifest.townDefinition?.economy.externalTrade;
  const caps = Object.fromEntries(
    Object.values(policy?.skus ?? {}).flatMap(({ commodity, maxBuyPriceCents }) =>
      maxBuyPriceCents === undefined ? [] : [[commodity, maxBuyPriceCents]],
    ),
  );
  const has = withComing(world, firm.enterpriseId);
  const covered = workStockAllows(site, has);
  const hands = Math.max(1, firm.employeeAgentIds.length);
  let work = workLeftMs(site);
  for (let tries = 0; tries < 8 && work >= CONSTRUCTION_STEP_MS; tries += 1) {
    const needs = Object.fromEntries(
      Object.entries(materialsForWork(site, work)).map(([good, quantity]) => [
        good,
        Math.max(0, quantity - (has[good] ?? 0)),
      ]),
    );
    const plan = planMarketProcurement({
      projection: world,
      buyerId: firm.enterpriseId,
      buyerKind: 'enterprise',
      actorAgentId: firm.ownerAgentId,
      needs,
      buyFrom: policy?.buyFrom ?? 'cheapest',
      maxUnitPriceByGood: caps,
      maxTotalCents: Number.MAX_SAFE_INTEGER,
      ...(port === undefined ? {} : { port }),
      ...(externalTradePolicy === undefined ? {} : { externalTradePolicy }),
      at,
      stock: Object.fromEntries(
        Object.entries(materialsForWork(site, HOUR_MS * hands)).map(([good, perHour]) => [
          good,
          { has: has[good] ?? 0, perHour },
        ]),
      ),
      definition: manifest.townDefinition,
    });
    const goodsCents = (plan.ok ? plan : plan.available).totalSpendCents;
    const cost =
      goodsCents +
      siteWageCents(world, firm.enterpriseId, work, manifest.townDefinition?.gen2?.proficiency);
    const moneyShort = work < workLeftMs(site);
    if (cost <= cash) return { plan, moneyShort };
    // Prices are nearly even over the building: the share the cash covers, a little under.
    const steps = Math.floor(((work * cash) / cost) * (0.99 / CONSTRUCTION_STEP_MS));
    work = steps * CONSTRUCTION_STEP_MS;
    if (work <= covered) break;
  }
  return { plan: undefined, moneyShort: true };
}

/** Why the site stands still, or is about to; undefined: it does not. */
function stallOf(
  world: WorldProjection,
  site: ConstructionSite,
  order: Order,
  at: number,
): ConstructionStall | undefined {
  const firm = world.enterprises[site.enterpriseId]!;
  const short = order.plan?.ok === false ? order.plan : undefined;
  if (workStockAllows(site, withComing(world, firm.enterpriseId)) === 0)
    return {
      reason: order.moneyShort ? 'money' : 'materials',
      commodities: goodsMissing(site, withComing(world, firm.enterpriseId)),
      ...(short === undefined ? {} : { because: short.reason }),
      at,
    };
  if (order.moneyShort) return { reason: 'money', at };
  return at - Math.max(site.at, site.lastWorkedAt ?? 0) >= DAY_MS
    ? { reason: 'hands', at }
    : undefined;
}

const stands = (stall: ConstructionStall) =>
  stall.commodities !== undefined || stall.reason === 'hands';

/** Said when it is news, and again each day that nothing gets built for it. */
function isNews(site: ConstructionSite, now: ConstructionStall): boolean {
  const said = site.stall;
  if (said === undefined || said.reason !== now.reason) return true;
  if (!stands(now)) return false;
  const workedSince = (site.lastWorkedAt ?? site.at) > said.at;
  return !stands(said) || workedSince || now.at - said.at >= DAY_MS;
}

/** One look at a site: buys what it needs and can pay, and notes what keeps it standing. */
export function supplySite(input: {
  readonly world: WorldProjection;
  readonly manifest: OpenSocietyManifest;
  readonly site: ConstructionSite;
  readonly port: OutsidePort | undefined;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly at: number;
}): {
  readonly world: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly port: OutsidePort | undefined;
} {
  const { manifest, site, at, requestId } = input;
  const firm = input.world.enterprises[site.enterpriseId];
  if (firm === undefined || !isEnterpriseOperational(firm))
    return { world: input.world, events: [], port: input.port };
  // Wages left from when the cash was gone come before new material.
  const settled = wagesOwedEvents({
    projection: input.world,
    enterpriseId: firm.enterpriseId,
    simulationId: manifest.simulationId,
    requestId,
    nextSequence: input.nextSequence,
  });
  const nextSequence = input.nextSequence + settled.events.length;
  const order: Order =
    firm.operatingPolicy?.autoRestock === false
      ? { plan: undefined, moneyShort: false }
      : orderFor({ ...input, world: settled.projection });
  const externalTradePolicy =
    input.world.townSafeguards?.policy.externalTrade ??
    manifest.townDefinition?.economy.externalTrade;
  const plan = order.plan;
  const bought = firmPurchaseEvents({
    projection: settled.projection,
    enterpriseId: firm.enterpriseId,
    allocations: plan === undefined ? [] : (plan.ok ? plan : plan.available).allocations,
    port: input.port,
    ...(externalTradePolicy === undefined ? {} : { externalTradePolicy }),
    definition: manifest.townDefinition,
    simulationId: manifest.simulationId,
    requestId: `${requestId}:buy`,
    nextSequence,
    at,
  });
  const events = [...settled.events, ...bought.events];
  const { port } = bought;
  const stall = stallOf(bought.projection, site, order, at);
  if (stall === undefined || !isNews(site, stall))
    return { world: bought.projection, events, port };
  const event = createEventEnvelope({
    id: `${requestId}:stalled`,
    simulationId: manifest.simulationId,
    commandId: requestId,
    type: 'ConstructionStalled',
    occurredAt: at,
    sequence: input.nextSequence + events.length,
    payload: { processId: site.processId, ...stall },
  }) as unknown as WorldEvent;
  return {
    world: applyWorldEvent(bought.projection, event),
    events: [...events, event],
    port,
  };
}
