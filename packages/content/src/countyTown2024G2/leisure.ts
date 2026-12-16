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

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

export const COUNTY_G2_ACTIVITIES_TERMS: GatheringTerms = deepFreeze({
  version: 'gathering-v1' as const,
  defaultDurationMs: 2 * HOUR_MS,
  minDurationMs: 30 * MINUTE_MS,
  maxDurationMs: 6 * HOUR_MS,
  earlyJoinWindowMs: 30 * MINUTE_MS,
  maxParticipants: 20,
  maxInvitees: 10,
  game: {
    version: 'cards-chance-skill-v1' as const,
    minPlayers: 2,
    maxPlayers: 4,
    skillEdge: 0.15,
    practiceHoursPerGame: 1,
    initialRules: {
      version: 'leisure-rules-v1' as const,
      mode: 'capped' as const,
      maxStakeCents: 500,
    },
  },
});

export const COUNTY_G2_VENUE_TABLES_TERMS: VenueTablesTerms = deepFreeze({
  version: 'venue-tables-v1' as const,
  areaPerTable: 120,
  maxTables: 20,
  maxHours: 8,
});
