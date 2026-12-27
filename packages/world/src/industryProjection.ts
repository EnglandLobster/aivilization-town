/**
 * The optional industry projection slice: committed trials, what each made good is, and the
 * content-addressed product registry. Absent on towns that never committed an industry fact, so
 * other towns' snapshots and bytes stay unchanged.
 */
import {
  ingredientsOf,
  madeGoodIdFor,
  type MethodEvaluationBatch,
  type MethodEvaluationSuccess,
  type MethodEvaluationTool,
  type MethodFamily,
  type MethodSpec,
  type ProductRegistryState,
  type UseDimension,
  type UseSpaceTerms,
} from '@aivilization/industry';
import { emptyProductRegistry, holdsProductDefinition } from '@aivilization/industry';
import type { WorldProjection } from './projection';
import type { RecipeMakingStartedPayload } from './industryEvents';
import type { FactoryProjectionState } from './industryFactoryModel';

export type IndustryTrialRecord = {
  readonly trialId: string;
  readonly actorId: string;
  readonly ownerId: string;
  readonly ownerKind: 'agent' | 'enterprise';
  readonly method: MethodSpec;
  readonly methodId: string;
  readonly family: MethodFamily;
  readonly parameters: Readonly<Record<string, number>>;
  readonly definitionId: string;
  readonly displayName: string;
  readonly description?: string;
  readonly depth: number;
  readonly lineage: { readonly parentDefinitionIds: readonly string[] };
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly MethodEvaluationTool[];
  readonly dimensions?: readonly UseDimension[];
  readonly evaluation: MethodEvaluationSuccess;
  readonly at: number;
};

/**
 * What a good made in the town really is, by the name it is held under (`madeGoodIdFor`). How much
 * of it there is, and whose, is said by the ordinary stock alone: it is moved, sold, eaten and lost
 * like any other good.
 */
export type MadeGood = {
  readonly goodId: string;
  readonly definitionId: string;
  readonly label: string;
  /** What one unit holds, as the making computed it. */
  readonly coordinates: Readonly<Record<string, number>>;
  readonly provenanceDepth: number;
  /** The goods it was made of, fuel left out. */
  readonly madeOf: readonly string[];
  readonly byproductId?: string;
};

export type IndustryProjectionState = {
  readonly trials: Readonly<Record<string, IndustryTrialRecord>>;
  /** What is being made now, by the ID of its start; absent until anything was. */
  readonly makings?: Readonly<Record<string, RecipeMakingStartedPayload>>;
  readonly goods: Readonly<Record<string, MadeGood>>;
  readonly products: ProductRegistryState;
  readonly toolDurability: Readonly<Record<string, number>>;
  /** `factory-lines-v1` batch sessions; absent until the first firm line session is committed. */
  readonly factory?: FactoryProjectionState;
};

type WorldProjectionWithIndustry = WorldProjection & {
  readonly industry?: IndustryProjectionState;
};

export const emptyIndustryState = (): IndustryProjectionState => ({
  trials: {},
  goods: {},
  products: emptyProductRegistry(),
  toolDurability: {},
});

export function readIndustryProjection(
  projection: WorldProjection,
): IndustryProjectionState | undefined {
  return (projection as WorldProjectionWithIndustry).industry;
}

export function industryStateOf(projection: WorldProjection): IndustryProjectionState {
  return readIndustryProjection(projection) ?? emptyIndustryState();
}

export function writeIndustryProjection(
  projection: WorldProjection,
  state: IndustryProjectionState,
): WorldProjection {
  return { ...projection, industry: state } as WorldProjectionWithIndustry;
}

/**
 * Who may make a registered recipe: whoever holds it (its registrant, somebody it was passed to,
 * everybody when it is public), and whoever once got it right themselves.
 */
export function mayMakeRecipe(
  projection: WorldProjection,
  residentId: string,
  definitionId: string,
): boolean {
  const { products, trials } = industryStateOf(projection);
  return (
    holdsProductDefinition(products, residentId, definitionId) ||
    (products.definitions[definitionId] !== undefined &&
      Object.values(trials).some(
        (trial) =>
          trial.actorId === residentId &&
          trial.definitionId === definitionId &&
          trial.evaluation.outcome !== 'failed',
      ))
  );
}

/** What somebody of `cooks` tried out with success, the last time first; registered or not. */
export const triedBy = (
  projection: WorldProjection,
  cooks: readonly string[],
): readonly IndustryTrialRecord[] =>
  Object.values(industryStateOf(projection).trials)
    .filter((one) => cooks.includes(one.actorId) && one.evaluation.outcome !== 'failed')
    .sort((a, b) => b.at - a.at || (a.trialId < b.trialId ? -1 : 1));

/**
 * A good of the town's own table: traded outside, or used or made by a trade's recipe, which it may
 * be where the outside has no pool for it.
 */
export const isTownsOwnGood = (projection: WorldProjection, name: string): boolean =>
  Object.values(projection.marketPools).some((pool) => pool.commodity === name);

/**
 * Whether there is such a good at all: the town's own, one somebody made, or one somebody has or
 * sells. A bowl of noodles is served on the spot and no port trades it, but there it is.
 */
export const goodExists = (projection: WorldProjection, name: string): boolean =>
  isTownsOwnGood(projection, name) ||
  industryStateOf(projection).goods[name] !== undefined ||
  Object.values(projection.residentCommerce?.offers ?? {}).some((one) => one.commodity === name) ||
  [...Object.values(projection.enterprises), ...Object.values(projection.agents)].some(
    ({ inventory }) => (inventory[name] ?? 0) > 0,
  );

export function productRecordOf(projection: WorldProjection, definitionId: string) {
  return industryStateOf(projection).products.definitions[definitionId];
}

/** What one unit of a good holds: the town's own table, or what its making put in it. */
export function goodCoordinates(
  projection: WorldProjection,
  terms: UseSpaceTerms | undefined,
  commodity: string,
): Readonly<Record<string, number>> | undefined {
  return (
    terms?.points.find((point) => point.definitionId === commodity)?.coordinates ??
    readIndustryProjection(projection)?.goods[commodity]?.coordinates
  );
}

/** The goods one making brings about, with how much of each. */
export function goodsMadeBy(making: {
  readonly definitionId: string;
  readonly label: string;
  readonly method: MethodSpec;
  readonly evaluation: MethodEvaluationSuccess;
}): readonly { readonly good: MadeGood; readonly quantity: number }[] {
  const { definitionId, evaluation } = making;
  if (evaluation.outcome === 'failed') return [];
  const madeOf = ingredientsOf(making.method)
    .filter((one) => !one.fuel)
    .map((one) => one.commodity);
  return [
    { ...evaluation.output, label: making.label, byproductId: undefined },
    ...evaluation.byproducts.map((one) => ({ ...one, label: one.byproductId })),
  ]
    .filter((one) => one.quantity > 0)
    .map(({ quantity, coordinates, label, byproductId }) => ({
      quantity,
      good: {
        goodId: madeGoodIdFor({
          label,
          definitionId,
          coordinates,
          ...(byproductId === undefined ? {} : { byproductId }),
        }),
        definitionId,
        label,
        coordinates,
        provenanceDepth: evaluation.output.provenanceDepth,
        madeOf,
        ...(byproductId === undefined ? {} : { byproductId }),
      },
    }));
}

/**
 * What people elsewhere need to be told of these goods to know them: each that somebody made, and
 * whatever it was made of that was made too.
 */
export function madeGoodsAmong(
  projection: WorldProjection,
  commodities: readonly string[],
): readonly MadeGood[] {
  const { goods } = industryStateOf(projection);
  const found = new Map<string, MadeGood>();
  const add = (commodity: string) => {
    const good = goods[commodity];
    if (good === undefined || found.has(commodity)) return;
    found.set(commodity, good);
    good.madeOf.forEach(add);
  };
  commodities.forEach(add);
  return [...found.values()];
}

/** The town with these goods, made in another, known here. */
export function withGoodsFromElsewhere(
  projection: WorldProjection,
  made: readonly MadeGood[] = [],
): WorldProjection {
  if (made.length === 0) return projection;
  const industry = industryStateOf(projection);
  const goods = withMadeGoods(
    industry.goods,
    made.map((good) => ({ good })),
  );
  return goods === industry.goods
    ? projection
    : writeIndustryProjection(projection, { ...industry, goods });
}

/** The table with these goods in it; a good already known is the same good. */
export const withMadeGoods = (
  goods: Readonly<Record<string, MadeGood>>,
  made: readonly { readonly good: MadeGood }[],
): Readonly<Record<string, MadeGood>> =>
  made.every(({ good }) => goods[good.goodId] !== undefined)
    ? goods
    : { ...goods, ...Object.fromEntries(made.map(({ good }) => [good.goodId, good])) };
