import { HOUSEHOLD_TOOLS } from './householdTools';

/** The household capability catalogue; empty in Wave 0 so the live catalog stays v90. */
export const HOUSEHOLD_CAPABILITY_TOOLS: readonly (typeof HOUSEHOLD_TOOLS)[number][] =
  HOUSEHOLD_TOOLS;
