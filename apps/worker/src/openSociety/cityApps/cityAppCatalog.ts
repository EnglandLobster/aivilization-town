import type { CITY_APP_TOOLS } from './cityAppTools';
import { CITY_APP_TOOLS_V1 } from './cityAppTools';

/**
 * The six-app capability catalogue (`city-apps-v2`). The entries, infrastructure mapping and act
 * aliases live in `cityAppEntries.ts` so the tool definitions and the routing table have no import
 * cycle; from Wave 2 (catalogue `open-capabilities-v91`) the live array is the complete set.
 *
 * Evidence level: `脚本`.
 */
export {
  CITY_APP_ENTRIES,
  CITY_APP_ACT_ALIASES,
  CITY_INFRASTRUCTURE_ROUTES,
} from './cityAppEntries';

/** The six-app capability catalogue; live from catalogue v91. */
export const CITY_APP_CAPABILITY_TOOLS: readonly (typeof CITY_APP_TOOLS)[number][] =
  CITY_APP_TOOLS_V1;
