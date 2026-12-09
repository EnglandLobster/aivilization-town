/**
 * `interrupt-filter-v1` contract (W2a.1): while asleep, only the person's own exception list and a
 * closed set of emergency categories may wake them; all other messages are batched until natural
 * wake (RFC §4 D17).
 *
 * The list belongs to the person and starts from their existing relations (family). The emergency
 * set is closed and code does not decide who matters. This file fixes the preference shape; the
 * delivery filter itself is a resident-runtime concern installed by Track C through the single
 * `interruptDelivery.ts` call site.
 */

export const INTERRUPT_FILTER_VERSION = 'interrupt-filter-v1' as const;
export type InterruptFilterVersion = typeof INTERRUPT_FILTER_VERSION;

/** The closed emergency categories that may always wake a sleeper. */
export const EMERGENCY_CATEGORIES = [
  'medical-emergency',
  'court-summons',
  'ward-in-danger',
] as const;
export type EmergencyCategory = (typeof EMERGENCY_CATEGORIES)[number];

/** One person's filter: their exception list and the emergency categories they accept. */
export type InterruptFilterPreferences = {
  readonly version: InterruptFilterVersion;
  readonly residentId: string;
  /** People the resident chose; starts from family relations, editable at any wake. */
  readonly exceptionIds: readonly string[];
  readonly emergencyCategories: readonly EmergencyCategory[];
  /** The revision the resident last confirmed; an edit is a new revision. */
  readonly revision: number;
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

/** True when `value` is a frozen emergency category. */
export function isEmergencyCategory(value: unknown): value is EmergencyCategory {
  return (EMERGENCY_CATEGORIES as readonly unknown[]).includes(value);
}

/** Throws `invalid-interrupt-filter:<detail>`. */
export function assertInterruptFilterPreferences(preferences: InterruptFilterPreferences): void {
  if (!isRecord(preferences)) throw new Error('invalid-interrupt-filter:shape');
  if (preferences.version !== INTERRUPT_FILTER_VERSION)
    throw new Error(`invalid-interrupt-filter:version:${String(preferences.version)}`);
  if (!isName(preferences.residentId)) throw new Error('invalid-interrupt-filter:resident');
  if (
    !isArrayOf(preferences.exceptionIds) ||
    !preferences.exceptionIds.every(isName) ||
    new Set(preferences.exceptionIds).size !== preferences.exceptionIds.length
  )
    throw new Error('invalid-interrupt-filter:exceptions');
  if (preferences.exceptionIds.includes(preferences.residentId))
    throw new Error('invalid-interrupt-filter:self-exception');
  if (!isArrayOf(preferences.emergencyCategories))
    throw new Error('invalid-interrupt-filter:emergency');
  for (const category of preferences.emergencyCategories)
    if (!isEmergencyCategory(category))
      throw new Error(`invalid-interrupt-filter:emergency:${String(category)}`);
  if (new Set(preferences.emergencyCategories).size !== preferences.emergencyCategories.length)
    throw new Error('invalid-interrupt-filter:emergency-duplicate');
  if (!Number.isSafeInteger(preferences.revision) || preferences.revision < 1)
    throw new Error('invalid-interrupt-filter:revision');
}
