import { createOpenSocietyManifest } from './manifest';
import { TOWN_LIFE_BODY, TOWN_LIFE_INTERRUPTS, TOWN_LIFE_ROUTINES } from './townLifeTerms';
import { countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';

/**
 * `county-town-2024-g2`: the sole canonical town profile.
 */
export const COUNTY_G2_PROFILE = 'county-g2';
/** Everything a current town has. Optional features need a reviewed change here, never implicit enabling. */
export const TOWN_FEATURES = {
  cityChannels: true,
  life: true,
  continuity: true,
  societyKernel: true,
  elapsedRest: true,
  elapsedStudy: true,
  elapsedLabor: true,
  productiveEmployment: true,
  educationAuthority: true,
  publicLabor: true,
  publicGovernance: true,
  publicEmployment: true,
  housingChoice: true,
  housingOccupancy: true,
  physicalHousingRest: true,
  publicHousing: true,
  materials: true,
  premises: true,
  messagePacing: true,
  wakeGrid: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * What county-g2 adds to the base town features so its residents can run a business the way the
 * definition's opening firms do: places of sale with service on site (a meal eaten there) and
 * order reviews (`marketStreet`, which needs `publicRegistries`), offers published by an
 * enterprise's management, goods on a shelf taken in one step, hiring without tier gates, order
 * settlement and price-limited outside trades.
 */
export const COUNTY_G2_COMMERCE = {
  publicRegistries: true,
  marketStreet: true,
  enterpriseSellers: true,
  counterSales: true,
  openLabor: true,
  orderSettlement: true,
  // amm-execution-v1: a resident's outside-market trade honours its own price limit
  // (`maxCurrencyIn`/`minCurrencyOut`), so no buy pays past what it stated (W2a soak §6.10).
  ammExecution: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * county-g2: the elected offices of the definition's roster (a mayor and a judge), paid from the
 * treasury, so the town has a judge for its cases and seats to stand for.
 * `residentSpending` (`resident-public-spending-v1`) starts public budget allocations at zero so
 * the inherited v0 hourly allocations (30 元/h across education/healthcare/infrastructure) do not
 * drain the treasury into unspent service accounts; residents or the mayor enact any budget.
 */
export const COUNTY_G2_PUBLIC_OFFICES = {
  publicPayments: true,
  publicOffices: true,
  residentSpending: true,
  officeNotice: true,
  liveElectorate: true,
  enterpriseClosureTax: true,
  liquidAssets: true,
  residentProvision: true,
  logistics: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** Unified founding feature bundle for the sole canonical `county-g2` profile. */
export const COUNTY_G2_FEATURES = {
  ...TOWN_FEATURES,
  ...COUNTY_G2_COMMERCE,
  ...COUNTY_G2_PUBLIC_OFFICES,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** Body layer bundle: body executor, routines, interrupt hook and readable time. */
export const TOWN_BODY_FEATURES = {
  body: true,
  routines: true,
  interrupts: true,
  readableTime: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** The body and life layers together. */
export function townLifeFeatures() {
  return {
    ...TOWN_BODY_FEATURES,
    nearby: true as const,
    mood: true as const,
    cityLedgers: true as const,
    attestedReviews: true as const,
    household: true as const,
    body: TOWN_LIFE_BODY,
    routines: TOWN_LIFE_ROUTINES,
    interrupts: TOWN_LIFE_INTERRUPTS,
  };
}
export function createTownManifest(
  input: Omit<
    Parameters<typeof createOpenSocietyManifest>[0],
    keyof typeof COUNTY_G2_FEATURES
  > = {},
) {
  const manifest = createOpenSocietyManifest({
    ...input,
    // A town's own definition says who lives there; the county's sizes bound only the county.
    ...(input.definition === undefined
      ? {
          definition:
            input.seed === undefined
              ? countyTownG2DefinitionFor(input.count ?? 150)
              : countyTownG2DefinitionFor(input.count ?? 150, input.seed),
        }
      : {}),
    ...COUNTY_G2_FEATURES,
  });
  return { ...manifest, provenance: { ...manifest.provenance, runProfile: COUNTY_G2_PROFILE } };
}
