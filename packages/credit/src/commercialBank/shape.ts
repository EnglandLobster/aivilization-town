/**
 * Structural predicates shared by the W4 banking contracts (block Ⅰ, RFC W4 §2). Internal: the
 * package index does not export this module, so no other context depends on it.
 */

/** A non-array object. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A trimmed, non-empty identifier. */
export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** A W4 money amount: a non-negative safe integer number of cents (RFC W4 D2). */
export const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A signed W4 cents amount (an equity reading or a balanced entry line). */
export const isSignedCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Basis points in [0, 10 000]. */
export const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** A rate in basis points that may exceed 100% (no rate ceiling: RFC W4 D3). */
export const isRateBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A simulated instant or duration in milliseconds. */
export const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const isNameList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isName) && new Set(value).size === value.length;

/** An array test that does not narrow a typed array to `any[]` (keeps element types for lint). */
export const isList = (value: unknown): boolean => Array.isArray(value);
