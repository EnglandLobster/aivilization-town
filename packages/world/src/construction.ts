/**
 * Building sites: a building goes up where a firm's people work on it with the firm's materials.
 *
 * Nothing here is a second labour market or a second shop. A site is a workplace of the firm that
 * builds it, a shift there is a shift like any other, paid by the firm's payroll, and what the
 * shift takes leaves the firm's stock (`residentLabor.ts`), into the building instead of a shelf.
 */
import {
  applyConstructionWork,
  CONSTRUCTION_STEP_MS,
  decideConstructionWork,
  materialsForWork,
  parcelRightHolder,
  workStockAllows,
} from '@aivilization/premises';
import type { EnterpriseState } from '@aivilization/enterprise';
import { propertyRegistryOf } from './handlers/property';
import { firmStockToCome } from './freight';
import type { WorldProjection } from './projection';
import type { FirmProductionMade, FirmRecipe } from './residentLaborModel';
import type { ConstructionSite } from './w3PropertyEvents';
import { w3PropertyStateOf, writeW3PropertyProjection } from './w3PropertyApplierState';

const RECIPE_PREFIX = 'construction:';
/** The trade of whoever works on a site, whatever else their firm does. */
export const CONSTRUCTION_TRADE = 'construction';

export const constructionSites = (w: WorldProjection): readonly ConstructionSite[] =>
  Object.values(w3PropertyStateOf(w).construction?.open ?? {});

export const siteOnParcel = (w: WorldProjection, parcelId: string): ConstructionSite | undefined =>
  constructionSites(w).find((site) => site.parcelId === parcelId);

/** The sites a firm works on. */
export const sitesOfFirm = (
  w: WorldProjection,
  enterpriseId: string,
): readonly ConstructionSite[] =>
  constructionSites(w).filter((site) => site.enterpriseId === enterpriseId);

/** A crew: a firm that exists for one site and is over when the building is. */
export const isSiteCrew = (
  firm: { readonly placeId?: string | undefined },
  site: ConstructionSite,
): boolean => firm.placeId === site.place.locationId;

/** Whose building it will be: whoever holds the parcel. */
export const siteOwner = (w: WorldProjection, site: ConstructionSite): string =>
  parcelRightHolder(propertyRegistryOf(w), site.parcelId, 'use-right') ?? site.principalId;

/** Who is at work on a site now. */
export const siteHands = (w: WorldProjection, site: ConstructionSite): readonly string[] =>
  siteShifts(w, site).map((one) => one.actorId);

const siteShifts = (w: WorldProjection, site: ConstructionSite) =>
  Object.values(w.residentLabor?.process.activeByActor ?? {})
    .map((id) => w.residentLabor!.process.sessions[id]!)
    .filter((one) => one.locationId === site.place.locationId && one.status === 'active');

// --- a shift on a site ------------------------------------------------------------------------

/** What a firm's shift at this place builds, when the place is one of its sites. */
export function siteRecipeAt(
  w: WorldProjection,
  enterpriseId: string,
  locationId: string | null,
): FirmRecipe | undefined {
  const site = sitesOfFirm(w, enterpriseId).find((one) => one.place.locationId === locationId);
  return site === undefined
    ? undefined
    : {
        id: `${RECIPE_PREFIX}${site.processId}`,
        industryTag: CONSTRUCTION_TRADE,
        inputs: {},
        outputs: {},
        workMs: CONSTRUCTION_STEP_MS,
      };
}

export const siteOfRecipe = (recipeId: string | undefined): string | undefined =>
  recipeId?.startsWith(RECIPE_PREFIX) === true ? recipeId.slice(RECIPE_PREFIX.length) : undefined;

export const siteOnRecipe = (w: WorldProjection, recipeId: string): ConstructionSite | undefined =>
  w3PropertyStateOf(w).construction?.open[siteOfRecipe(recipeId) ?? ''];

/**
 * Whether a shift that was to build has nothing to do any more: the building is finished, another
 * firm builds it now, or the material is used up and none is about to come. People are sent home
 * then, paid for their time.
 */
export const nothingToBuild = (
  w: WorldProjection,
  recipeId: string | undefined,
  enterpriseId: string,
  /** The end of the shift: who waits for a lorry that is here before stays. */
  until: number,
): boolean => {
  if (siteOfRecipe(recipeId) === undefined) return false;
  const site = siteOnRecipe(w, recipeId!);
  const stock = w.enterprises[enterpriseId]?.inventory;
  return (
    site?.enterpriseId !== enterpriseId ||
    stock === undefined ||
    (workStockAllows(site, stock) === 0 && siteGoesOnAt(w, site, until) === undefined)
  );
};
/** When what is on the way lets a site that lacks material go on, if that is before an instant. */
export const siteGoesOnAt = (
  w: WorldProjection,
  site: ConstructionSite,
  until: number,
): number | undefined =>
  firmStockToCome(w, site.enterpriseId, until).find(
    ({ projection }) =>
      workStockAllows(site, projection.enterprises[site.enterpriseId]!.inventory) > 0,
  )?.at;

/** The goods the next step of work cannot be done without and the stock has not got. */
export const goodsMissing = (
  site: ConstructionSite,
  stock: Readonly<Record<string, number>>,
): readonly string[] =>
  Object.entries(materialsForWork(site, CONSTRUCTION_STEP_MS))
    .filter(([good, quantity]) => (stock[good] ?? 0) + 1e-6 < quantity)
    .map(([good]) => good);

/** What the time worked in a shift built, from the firm's stock. */
export function siteWorkMade(
  w: WorldProjection,
  recipe: FirmRecipe,
  enterprise: Pick<EnterpriseState, 'enterpriseId' | 'inventory'>,
  fromMs: number,
  toMs: number,
): FirmProductionMade | undefined {
  const site = siteOnRecipe(w, recipe.id);
  if (site === undefined || site.enterpriseId !== enterprise.enterpriseId) return undefined;
  const steps = Math.floor(toMs / recipe.workMs) - Math.floor(fromMs / recipe.workMs);
  const work = decideConstructionWork(site, enterprise.inventory, steps);
  return work === undefined
    ? undefined
    : { recipeId: recipe.id, units: work.steps, consumed: work.consumed, produced: {} };
}

export function applySiteWork(
  w: WorldProjection,
  made: FirmProductionMade,
  at: number,
): WorldProjection {
  const processId = siteOfRecipe(made.recipeId);
  const state = w3PropertyStateOf(w);
  const site = processId === undefined ? undefined : state.construction?.open[processId];
  if (site === undefined) return w;
  const worked = {
    ...applyConstructionWork(site, { steps: made.units, consumed: made.consumed }),
    lastWorkedAt: at,
  };
  return writeW3PropertyProjection(w, {
    ...state,
    construction: {
      ...state.construction!,
      open: { ...state.construction!.open, [site.processId]: worked },
    },
  });
}

/**
 * The next instant the people at work on a site now can be done, with the building or with its
 * material: a stop for the clock, so nobody is found standing idle hours later.
 */
export function nextSiteDone(w: WorldProjection): number | undefined {
  const done = constructionSites(w).flatMap((site) => {
    // How many steps are done in the time a practised hand takes for one.
    const pace = siteShifts(w, site).reduce(
      (sum, { id }) =>
        sum +
        CONSTRUCTION_STEP_MS /
          (w.residentLabor!.recipeBySession?.[id]?.workMs ?? CONSTRUCTION_STEP_MS),
      0,
    );
    if (pace === 0) return [];
    const work = workStockAllows(site, w.enterprises[site.enterpriseId]?.inventory ?? {});
    const steps = Math.ceil(work / CONSTRUCTION_STEP_MS / pace);
    return [w.clock.now + Math.max(1, steps) * CONSTRUCTION_STEP_MS];
  });
  return done.length === 0 ? undefined : Math.min(...done);
}
