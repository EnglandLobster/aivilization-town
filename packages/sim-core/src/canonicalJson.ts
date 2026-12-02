import { createHash } from 'node:crypto';

/**
 * Canonical JSON for content addressing: object keys sorted by UTF-16 code unit (locale
 * independent), arrays in order, no whitespace. Anything JSON would silently drop or alter
 * (`undefined`, functions, non-finite numbers, class instances such as Map, Set or Date) throws, so
 * two values have the same canonical form only when they are the same plain JSON data.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`canonical-json-non-finite-number:${value}`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`;
  throw new Error(`canonical-json-not-plain-data:${typeof value}`);
}

/** sha256 (hex) of `canonicalJson(value)`. */
export function canonicalJsonDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}
