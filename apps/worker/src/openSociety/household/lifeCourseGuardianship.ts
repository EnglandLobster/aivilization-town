import type { WardCareKind } from '@aivilization/society';

/** Routine ward-care unit costs in integer cents (`money-cents-v1`: 3 / 1 / 1 / 2 元). */
export const WARD_CARE_COST_CENTS: Readonly<Record<WardCareKind, number>> = {
  eat: 300,
  wear: 100,
  care: 100,
  schooling: 200,
};
