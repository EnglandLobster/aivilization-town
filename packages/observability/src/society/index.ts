/**
 * The published observation language (W0.1).
 *
 * These contracts are the only thing the observer side and the front-end share, and they are
 * types plus light structural validation only: no domain rule, no money arithmetic, no "should".
 * They are exported through this package's barrel (`@aivilization/observability`) so
 * `apps/web → observability` needs no new dependency edge, and write-side code never has to import
 * the read side.
 *
 * - `observation-facts-v1` — the neutral fact stream an ACL produces from committed events.
 * - `society-observation-v1` — the observer DTO: overview, live and replay frames, places and foot
 *   traffic, the five-sector money map, the brain layer, and one resident's day.
 *
 * Contracts version by adding a new name, never by changing this one's meaning
 * (`AGENTS.md` §6).
 */
export * from './sectors';
export * from './observationFacts';
export * from './reports';
export * from './societyObservation';
export * from './townAtlas';
export * from './townStats';
export * from './societyW2a';

export * from './countyAtlas';
export * from './residentName';
export * from './parcelName';
export * from './atlasDay';
export * from './atlasStreet';
export * from './marketDay';
export * from './perspectives';
