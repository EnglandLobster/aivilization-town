import type { HOUSEHOLD_TOOLS } from './householdTools';
import { HOUSEHOLD_TOOLS_V1 } from './householdTools';

/**
 * The live household capability catalogue. From Wave 2 (catalogue `open-capabilities-v91`) the live
 * array is Track T5's complete set; the executor still refuses when the household policy is absent.
 */
export const HOUSEHOLD_CAPABILITY_TOOLS: readonly (typeof HOUSEHOLD_TOOLS)[number][] =
  HOUSEHOLD_TOOLS_V1;

/** Track T5's full tool set; also the live array above from catalogue v91 onward. */
export const HOUSEHOLD_CAPABILITY_TOOLS_V1: readonly (typeof HOUSEHOLD_TOOLS_V1)[number][] =
  HOUSEHOLD_TOOLS_V1;
