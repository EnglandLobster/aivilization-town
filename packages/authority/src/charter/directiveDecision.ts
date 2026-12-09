/**
 * `employment-directive-v1` scope decisions (W2a Track G, RFC §4 D5).
 *
 * The scope is the clause both parties wrote into the contract. A manager's schedule or production
 * plan is checked clause by clause against it at issue time. Inside the scope it compiles into the
 * worker's inertia; outside it is never executed and goes back to the person as an ordinary
 * request. The check names one stable reason per boundary so every branch is testable.
 *
 * The predicate is pure: no clock, randomness or I/O. Which role may direct, and whether that
 * role's authorization is suspended, is decided by the charter kernel before this check runs.
 */
import type { DirectiveScope } from '../directiveScope';

export const DIRECTIVE_DECISION_VERSION = 'directive-decision-v1' as const;

export const DIRECTIVE_SCOPE_REASONS = [
  'within-scope',
  'scope-not-written',
  'occupation-outside-scope',
  'industry-outside-scope',
  'weekday-outside-scope',
  'hours-outside-scope',
  'location-outside-scope',
  'overtime-above-scope',
] as const;
export type DirectiveScopeReason = (typeof DIRECTIVE_SCOPE_REASONS)[number];

/** The material clauses of one directive; it deliberately carries no wage or contract term. */
export type DirectiveScopeRequest = {
  readonly occupation: string;
  readonly industryTag: string;
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly locationId: string;
  readonly overtimeMs: number;
};

export type DirectiveScopeCheck =
  | { readonly within: true; readonly reason: 'within-scope' }
  | {
      readonly within: false;
      readonly reason: Exclude<DirectiveScopeReason, 'within-scope'>;
    };

const within = (): DirectiveScopeCheck => ({ within: true, reason: 'within-scope' });
const outside = (reason: Exclude<DirectiveScopeReason, 'within-scope'>): DirectiveScopeCheck => ({
  within: false,
  reason,
});

/**
 * Check one directive against the written scope.
 *
 * Precedence is fixed so the same request always reports the same first boundary: occupation,
 * industry, overtime, weekday, location, then the shift hours. An empty occupation or industry
 * list means the contract names no bound there (the Wave 0 value-object rule).
 */
export function checkDirectiveScope(
  scope: DirectiveScope | undefined,
  request: DirectiveScopeRequest,
): DirectiveScopeCheck {
  if (scope === undefined) return outside('scope-not-written');
  if (scope.occupations.length > 0 && !scope.occupations.includes(request.occupation))
    return outside('occupation-outside-scope');
  if (scope.industryTags.length > 0 && !scope.industryTags.includes(request.industryTag))
    return outside('industry-outside-scope');
  if (!Number.isFinite(request.overtimeMs) || request.overtimeMs > scope.maxOvertimeMs)
    return outside('overtime-above-scope');
  if (
    !Number.isSafeInteger(request.startMinute) ||
    !Number.isSafeInteger(request.endMinute) ||
    request.endMinute <= request.startMinute
  )
    return outside('hours-outside-scope');
  const dayShifts = scope.shifts.filter((shift) => shift.weekdays.includes(request.weekday));
  if (dayShifts.length === 0) return outside('weekday-outside-scope');
  const atPlace = dayShifts.filter((shift) => shift.locationIds.includes(request.locationId));
  if (atPlace.length === 0) return outside('location-outside-scope');
  const insideHours = atPlace.filter(
    (shift) => request.startMinute >= shift.startMinute && request.endMinute <= shift.endMinute,
  );
  if (insideHours.length === 0) return outside('hours-outside-scope');
  return within();
}
