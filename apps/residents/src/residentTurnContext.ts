/**
 * Clean native resident turn context preparation: strips capability/contract/feature dumps and
 * rounds binary floating-point noise without any `town` CLI routing or command translation.
 */

const DROPPED_CONTEXT_KEYS = new Set(['capabilities', 'contract', 'features']);

/** The town explicitly enabled the read-only balance-of-payments view. */
export function balanceOfPaymentsFromContext(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).balanceOfPayments === true
  );
}

/**
 * Numbers as a resident reads them: binary floating-point residue (`92.00000000000045`) rounded
 * away at six decimals. Integers, IDs and text are untouched.
 */
export function withoutFloatNoise<T>(value: T): T {
  if (typeof value === 'number')
    return (
      Number.isInteger(value) || !Number.isFinite(value) ? value : Number(value.toFixed(6))
    ) as T;
  if (Array.isArray(value)) return value.map(withoutFloatNoise) as T;
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, withoutFloatNoise(inner)]),
    ) as T;
  return value;
}

/**
 * Prepares the raw worker context for the native resident agent: drops CLI/capability metadata and
 * rounds floating-point residue, leaving resident-facing content untouched.
 */
export function prepareResidentTurnContext(value: unknown): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid-resident-context');
  const context = value as Record<string, unknown>;
  const rest = Object.fromEntries(
    Object.entries(context).filter(([key]) => !DROPPED_CONTEXT_KEYS.has(key)),
  );
  return withoutFloatNoise(rest);
}
