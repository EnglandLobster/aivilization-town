/**
 * What a building costs, as the town knows it now: the material, with what the counters and the
 * port ask for it and have of it, and the work, with what people are paid here. Facts for whoever
 * builds, lends or sells; the choice of whom to pay is theirs.
 */
import {
  constructionWorkMs,
  type BuiltStockLaw,
  type BuiltStockSpec,
} from '@aivilization/premises';
import {
  industryUseSpaceConfigOf,
  nominalConstructionMaterials,
  type WorldProjection,
} from '@aivilization/world';
import type { QueryContext } from '../aiNative/queryContext';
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

/** What it comes to with each good where it is cheaper today and the hands at the going wage. */
export function estimateBuildCents(
  c: QueryContext,
  areaSqm: number,
  specId?: string,
): number | undefined {
  const law: BuiltStockLaw | undefined = c.manifest.townDefinition?.w2?.builtStock;
  const spec = law?.specs.find((one) => one.specId === specId) ?? law?.specs[0];
  if (spec === undefined) return undefined;
  const { materials, workDays } = buildNeeds(c, spec, areaSqm);
  let cents = workDays * (goingDailyWageCents(c.state.world) ?? 0);
  for (const [good, quantity] of Object.entries(materials)) {
    const { townCents = Infinity, portCents = Infinity } = materialOffers(c, good);
    cents += quantity * Math.min(townCents, portCents);
  }
  return Number.isFinite(cents) ? Math.round(cents) : undefined;
}
