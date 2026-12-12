/**
 * The v0 town's district grid (town-districts-v1), as data: every district is a copy of the
 * small-town map (`townLocations`) sized for `residentsPerDistrict` people, so that every place a
 * mechanic requires residents to be at (home, school, workplace) and the square where newcomers
 * arrive holds all of a district's residents at once. Districts sit on a grid `gridWidth` wide and
 * their town squares link to the left and upper neighbours, `linkTravelDurationSeconds` apart. The
 * replication itself is world founding logic (`@aivilization/world`, `townSpatial.ts`).
 */
export const TOWN_DISTRICTS_POLICY = {
  version: 'town-districts-v1',
  residentsPerDistrict: 40,
  gridWidth: 5,
  gatewayLocationId: 'town-square',
  linkTravelDurationSeconds: 900,
} as const;

/**
 * What one district brings to a town (town-districts-v1). A town of D districts has D times each, so
 * per-capita amounts stay those of a full small-town district at any size. Places, homes, sources and
 * construction sites come with each district's map; these are the town-wide accounts.
 */
export const TOWN_DISTRICT_ENDOWMENT = {
  // Money in cents (money-cents-v1): 50,000 yuan, 200,000 yuan and 1,000 yuan.
  treasury: 5_000_000,
  bankReserves: 20_000_000,
  marketCommodityReserve: 100,
  marketCurrencyReserve: 100_000,
} as const;
