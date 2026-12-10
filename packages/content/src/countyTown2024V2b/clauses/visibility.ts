/**
 * `scoped-visibility-v1` clause for `county-town-2024-v2b`.
 *
 * The information-side clause is read by the worker; public eligibility never accepts a member
 * scope, so the default here is only what an item carries when its author says nothing.
 */
export const SCOPED_VISIBILITY_CLAUSE = {
  version: 'scoped-visibility-v1',
  defaultScope: 'public',
} as const;
