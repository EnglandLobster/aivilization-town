/**
 * The neutral sector vocabulary the observation contracts share.
 *
 * It exists so a fact (what happened), a frame (what it looks like) and a balance-of-payments
 * report (what crossed the boundary) name the same side of a transaction the same way. The
 * vocabulary is the observer's, not a domain's: `economy` keeps its own account sectors, and the
 * anti-corruption layer maps one to the other. A reader never has to know how the write side
 * spells an account.
 */

/** A place in the town's money circuit as the observer sees it (the five-sector flow matrix). */
export const OBSERVATION_SECTORS = [
  'household',
  'enterprise',
  'treasury',
  'bank',
  'outside',
  'public-service',
  'collective',
  'estate',
  'monetary-authority',
  'unknown',
] as const;
export type ObservationSector = (typeof OBSERVATION_SECTORS)[number];
