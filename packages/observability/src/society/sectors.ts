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

/** The five sectors the front-end matrix must always show, whether or not they moved. */
export const OBSERVATION_FLOW_SECTORS = [
  'household',
  'enterprise',
  'treasury',
  'bank',
  'outside',
] as const;
export type ObservationFlowSector = (typeof OBSERVATION_FLOW_SECTORS)[number];

/**
 * The closed classification of a flow across the boundary of the circulating money set.
 *
 * `market-spread-and-fees` is the outside counterparty's own margin on a trade (it is money that
 * leaves or enters the town without a matching good or service); `monetary-authority` is a mint or
 * a burn. A flow that fits none of these is `unclassified` and must be reported as such, never
 * folded into a neighbour: a nonzero unclassified count is a finding, not noise.
 */
export const BOP_FLOW_CATEGORIES = [
  'goods',
  'services',
  'transfers',
  'market-spread-and-fees',
  'monetary-authority',
  'unclassified',
] as const;
export type BopFlowCategory = (typeof BOP_FLOW_CATEGORIES)[number];

/** Direction of a boundary flow from the town's point of view. */
export const BOP_FLOW_DIRECTIONS = ['in', 'out'] as const;
export type BopFlowDirection = (typeof BOP_FLOW_DIRECTIONS)[number];
