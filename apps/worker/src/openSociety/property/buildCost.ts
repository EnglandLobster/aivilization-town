/**
 * What a building costs, as the town knows it now: the material, with what the counters and the
 * port ask for it and have of it, and the work, with what people are paid here. Facts for whoever
 * builds, lends or sells; the choice of whom to pay is theirs.
 */
import { constructionWorkMs, type BuiltStockSpec } from '@aivilization/premises';
import {
  industryUseSpaceConfigOf,
  nominalConstructionMaterials,
  planMarketProcurement,
  type WorldProjection,
} from '@aivilization/world';
import type { QueryContext } from '../aiNative/queryContext';
import { outsidePortOf } from '../outside';
import {
  localLowestCounterPriceCents,
  outsideAskCents,
  outsideLeftToday,
} from '../aiNative/sourcing';

export type BuildNeeds = {
  readonly materials: Readonly<Record<string, number>>;
  readonly workDays: number;
};

/** What so much floor of this kind of building takes; a day's work is the town's paid day. */
export function buildNeeds(c: QueryContext, spec: BuiltStockSpec, areaSqm: number): BuildNeeds {
  const useSpace = industryUseSpaceConfigOf(c.manifest.townDefinition?.industry);
  const daySeconds = c.state.world.residentLabor?.configuration.pay.referenceSeconds ?? 28_800;
  return {
    materials: nominalConstructionMaterials({
      spec,
      floorAreaSqm: areaSqm,
      ...(useSpace === undefined ? {} : { useSpace }),
    }),
    workDays:
      Math.round((constructionWorkMs(areaSqm, spec.workMsPerSqm) / 1000 / daySeconds) * 10) / 10,
  };
}

/** The middle one of the day wages people are employed at in town. */
export function goingDailyWageCents(world: WorldProjection): number | undefined {
  const wages = Object.values(world.enterprises)
    .filter((firm) => firm.status === 'active')
    .flatMap((firm) => firm.employeeAgentIds.map((id) => firm.employeeWageOffers?.[id] ?? 0))
    .filter((wage) => wage > 0)
    .sort((a, b) => a - b);
  return wages[Math.floor(wages.length / 2)];
}

/** One good for a building: what it costs and how much there is, in town and at the port. */
export function materialOffers(c: QueryContext, commodity: string) {
  const counters = Object.values(c.state.world.residentCommerce?.offers ?? {}).filter(
    (one) =>
      one.active &&
      one.counter === true &&
      one.commodity === commodity &&
      one.sellerId !== c.actorId,
  );
  return {
    commodity,
    townCents: localLowestCounterPriceCents(c, commodity),
    townStock: counters.reduce((sum, one) => sum + (one.shelf ?? 0), 0),
    portCents: outsideAskCents(c, commodity),
    portLeftToday: outsideLeftToday(c, commodity),
  };
}

/** What a building comes to now, in money. */
export type BuildCost = { readonly materialCents: number; readonly wagesCents: number };

/**
 * The material as a site would buy it today (`planMarketProcurement`: counters here and next
 * door and the port, each as far as it goes) and the work at the going wage. Undefined where a good is not to be had.
 */
export function buildCost(
  c: QueryContext,
  { materials, workDays }: BuildNeeds,
): BuildCost | undefined {
  const port = outsidePortOf(c.state, c.manifest);
  const plan = planMarketProcurement({
    projection: c.state.world,
    buyerId: c.actorId,
    buyerKind: 'agent',
    needs: materials,
    buyFrom: 'cheapest',
    maxTotalCents: Number.MAX_SAFE_INTEGER,
    ...(port === undefined ? {} : { port }),
    at: c.state.world.clock.now,
    // Used up evenly over one hand's hours: what a lorry brings from a neighbour town is in time.
    stock: Object.fromEntries(
      Object.entries(materials).map(([good, quantity]) => [
        good,
        { has: 0, perHour: quantity / Math.max(1, workDays * 8) },
      ]),
    ),
    definition: c.manifest.townDefinition,
  });
  let materialCents = (plan.ok ? plan : plan.available).totalSpendCents;
  // What is not to be had today is bought on the days after, at today's price.
  for (const [good, short] of Object.entries(plan.ok ? {} : plan.shortByCommodity)) {
    const { townCents = Infinity, portCents = Infinity } = materialOffers(c, good);
    materialCents += short * Math.min(townCents, portCents);
  }
  return Number.isFinite(materialCents)
    ? {
        materialCents: Math.round(materialCents),
        wagesCents: Math.round(workDays * (goingDailyWageCents(c.state.world) ?? 0)),
      }
    : undefined;
}

/** The whole of it, for so much floor of the first kind of building there is. */
export function estimateBuildCents(c: QueryContext, areaSqm: number): number | undefined {
  const [spec] = c.manifest.townDefinition?.w2?.builtStock?.specs ?? [];
  const cost = spec === undefined ? undefined : buildCost(c, buildNeeds(c, spec, areaSqm));
  return cost === undefined ? undefined : cost.materialCents + cost.wagesCents;
}
