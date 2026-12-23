/**
 * Generation-2 leisure defaults: free social activities (evening square dancing, walks, chats)
 * and small-stake card tables, plus the hourly table service a resident business can open.
 *
 * The numbers are coarse county-town bounds, not prices set for residents: a business picks its
 * own hourly price; an activity host picks the title, place and time; a table's stake is chosen by
 * its host and bounded only by the town's own rule (initially at most 5 元 a player a game). The
 * existing county businesses' 2,400 m² parcels fit at most 20 tables at 120 m² each.
 */
import type { VenueTablesTerms } from '@aivilization/world';
import type { GatheringTerms } from '@aivilization/society';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_VENUE_TABLES_TERMS: VenueTablesTerms = deepFreeze({
  version: 'venue-tables-v1' as const,
  areaPerTable: 120,
  maxTables: 20,
  maxHours: 8,
});
