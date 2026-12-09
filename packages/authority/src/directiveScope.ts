/**
 * `directive-scope-v1` (W2a.1): the employment clause a manager may direct within. The scope is a
 * value object owned by `authority`, shared by private employment and public posts. A directive
 * outside it is never executed; it is delivered to the person as a request (RFC §4 D5).
 *
 * Shape only. The pure predicate that checks one directive against the clause, the compilation of a
 * compliant directive into the worker's inertia, and the "hand back to the person" path arrive with
 * Track G.
 */

export const DIRECTIVE_SCOPE_VERSION = 'directive-scope-v1' as const;
export type DirectiveScopeVersion = typeof DIRECTIVE_SCOPE_VERSION;

/** One agreed weekly block: which days, which hours, where, and the overtime ceiling. */
export type DirectiveShift = {
  /** ISO weekday numbers, 1 (Monday) through 7 (Sunday), unique per scope. */
  readonly weekdays: readonly number[];
  /** Minutes after local midnight, at or after 0 and before 1440. */
  readonly startMinute: number;
  /** Minutes after local midnight, after `startMinute` and at most 1440. */
  readonly endMinute: number;
  /** The place ids the shift may be directed at. */
  readonly locationIds: readonly string[];
};

/** The full employment directive scope written into the contract. */
export type DirectiveScope = {
  readonly version: DirectiveScopeVersion;
  /** Occupation labels the contract names; empty means the contract names no occupation bound. */
  readonly occupations: readonly string[];
  readonly shifts: readonly DirectiveShift[];
  /** Overtime the person agreed to, in milliseconds, over the contract's term. */
  readonly maxOvertimeMs: number;
  /** A manager may direct a production plan only for these industry tags. */
  readonly industryTags: readonly string[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isMinute = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1440;

const uniqueNames = (value: unknown): value is readonly string[] =>
  isArrayOf(value) && value.every(isName) && new Set(value).size === value.length;

/** Throws `invalid-directive-scope:<detail>`. */
export function assertDirectiveScope(scope: DirectiveScope): void {
  if (!isRecord(scope)) throw new Error('invalid-directive-scope:shape');
  if (scope.version !== DIRECTIVE_SCOPE_VERSION)
    throw new Error(`invalid-directive-scope:version:${String(scope.version)}`);
  if (!uniqueNames(scope.occupations)) throw new Error('invalid-directive-scope:occupations');
  if (!uniqueNames(scope.industryTags)) throw new Error('invalid-directive-scope:industry-tags');
  if (!Number.isSafeInteger(scope.maxOvertimeMs) || scope.maxOvertimeMs < 0)
    throw new Error('invalid-directive-scope:overtime');
  if (!isArrayOf(scope.shifts) || scope.shifts.length === 0)
    throw new Error('invalid-directive-scope:shifts');
  for (const shift of scope.shifts) {
    if (!isRecord(shift)) throw new Error('invalid-directive-scope:shift');
    if (!isArrayOf(shift.weekdays) || shift.weekdays.length === 0)
      throw new Error('invalid-directive-scope:shift:weekdays');
    if (
      !shift.weekdays.every(
        (day: unknown) =>
          typeof day === 'number' && Number.isSafeInteger(day) && day >= 1 && day <= 7,
      ) ||
      new Set(shift.weekdays).size !== shift.weekdays.length
    )
      throw new Error('invalid-directive-scope:shift:weekday');
    if (!isMinute(shift.startMinute) || !isMinute(shift.endMinute))
      throw new Error('invalid-directive-scope:shift:minutes');
    if (shift.endMinute <= shift.startMinute)
      throw new Error('invalid-directive-scope:shift:empty-window');
    if (!uniqueNames(shift.locationIds) || shift.locationIds.length === 0)
      throw new Error('invalid-directive-scope:shift:locations');
  }
}
