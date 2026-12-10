/**
 * `society-report-v1` clause for `county-town-2024-v2b` (Track M1).
 *
 * The report is a read-side publication, not town data, so it has no definition clause beyond the
 * feature key. This file records the frozen seven section ids the county's observer report emits,
 * in publication order, for the content snapshot's own documentation.
 */
export const COUNTY_V2B_SOCIETY_REPORT_SECTIONS = [
  'sources-and-uses',
  'production-and-destruction',
  'knowledge',
  'organization',
  'niches',
  'attention',
  'institutions',
] as const;

export const SOCIETY_REPORT_CLAUSE = { feature: 'society-report-v1' } as const;
