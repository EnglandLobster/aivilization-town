import { HOUSEHOLD_TOOLS, HOUSEHOLD_TOOLS_V1 } from './householdTools';

/**
 * The live household capability catalogue. It stays empty in Wave 1 so the shared catalogue is
 * still `open-capabilities-v90` and every snapshot is unchanged. Wave 2 spreads
 * `HOUSEHOLD_CAPABILITY_TOOLS_V1` in, bumps the version and registers the declarations.
 */
export const HOUSEHOLD_CAPABILITY_TOOLS: readonly (typeof HOUSEHOLD_TOOLS)[number][] =
  HOUSEHOLD_TOOLS;

/** Track T5's full tool set, exported for Wave 2's catalogue and boundary wiring. */
export const HOUSEHOLD_CAPABILITY_TOOLS_V1: readonly (typeof HOUSEHOLD_TOOLS_V1)[number][] =
  HOUSEHOLD_TOOLS_V1;
