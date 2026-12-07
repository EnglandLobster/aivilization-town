import { CITY_APP_TOOLS } from './cityAppTools';

/**
 * The six-app capability catalogue (`city-apps-v2`). The entries, infrastructure mapping and act
 * aliases live in `cityAppEntries.ts` so the tool definitions and the routing table have no import
 * cycle; this file only joins the empty Wave 1 catalogue slot.
 *
 * `CITY_APP_CAPABILITY_TOOLS` stays empty until Wave 2 merges the track into catalogue v91; the
 * complete `CITY_APP_CAPABILITY_TOOLS_V1` is exported from `cityAppTools.ts`.
 *
 * Evidence level: `脚本`.
 */
export {
  CITY_APP_ENTRIES,
  CITY_APP_ACT_ALIASES,
  CITY_INFRASTRUCTURE_ROUTES,
} from './cityAppEntries';

/** The six-app capability catalogue; empty in Wave 1 so the live catalog stays v90. */
export const CITY_APP_CAPABILITY_TOOLS: readonly (typeof CITY_APP_TOOLS)[number][] = CITY_APP_TOOLS;
