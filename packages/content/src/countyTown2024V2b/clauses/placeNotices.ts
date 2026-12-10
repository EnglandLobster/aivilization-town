/**
 * `place-notices-v1` for `county-town-2024-v2b`: a notice lives seven simulated days and its body
 * is capped at 500 characters; posting and reading both require being at the place.
 */
export type PlaceNoticesClauseShape = {
  readonly feature: 'place-notices-v1';
  readonly version: 'place-notices-v1';
  readonly defaultDurationMs: number;
  readonly maxBodyChars: number;
};

export const PLACE_NOTICES_CLAUSE: PlaceNoticesClauseShape = {
  feature: 'place-notices-v1',
  version: 'place-notices-v1',
  defaultDurationMs: 7 * 24 * 60 * 60 * 1_000,
  maxBodyChars: 500,
};
