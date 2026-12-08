/**
 * Structural validation helpers for the published observation contracts.
 *
 * These checks are deliberately about shape only: a contract decides what a reader may rely on,
 * never what a value means or what should happen next. A reader that accepts a value here may
 * still find the situation uninteresting; a value that fails here is not a reader's mistake to
 * guess around, so every refusal names the path and what was expected.
 *
 * Contract versions are additive: a reader ignores unknown properties, so validators never reject
 * extra fields. They only refuse a missing required field, a wrong type, a value outside a closed
 * set, or a number JSON could not carry (NaN, Infinity).
 */

export type ContractValue = Record<string, unknown>;

export function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

export function expectRecord(value: unknown, path: string): ContractValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`invalid-contract:${path}:expected-object:got-${describe(value)}`);
  return value as ContractValue;
}

export function expectString(
  record: ContractValue,
  key: string,
  path: string,
  options: { readonly nonEmpty?: boolean } = {},
): string {
  const value = record[key];
  if (typeof value !== 'string')
    throw new Error(`invalid-contract:${path}.${key}:expected-string:got-${describe(value)}`);
  if (options.nonEmpty === true && value.trim().length === 0)
    throw new Error(`invalid-contract:${path}.${key}:expected-non-empty-string`);
  return value;
}

export function optionalString(
  record: ContractValue,
  key: string,
  path: string,
  options: { readonly nonEmpty?: boolean } = {},
): string | undefined {
  if (record[key] === undefined) return undefined;
  return expectString(record, key, path, options);
}

export function expectBoolean(record: ContractValue, key: string, path: string): boolean {
  const value = record[key];
  if (typeof value !== 'boolean')
    throw new Error(`invalid-contract:${path}.${key}:expected-boolean:got-${describe(value)}`);
  return value;
}

export function optionalBoolean(
  record: ContractValue,
  key: string,
  path: string,
): boolean | undefined {
  if (record[key] === undefined) return undefined;
  return expectBoolean(record, key, path);
}

export function expectNumber(
  record: ContractValue,
  key: string,
  path: string,
  options: {
    readonly minimum?: number;
    readonly maximum?: number;
    readonly integer?: boolean;
  } = {},
): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(
      `invalid-contract:${path}.${key}:expected-finite-number:got-${describe(value)}`,
    );
  if (options.integer === true && !Number.isSafeInteger(value))
    throw new Error(`invalid-contract:${path}.${key}:expected-safe-integer`);
  if (options.minimum !== undefined && value < options.minimum)
    throw new Error(`invalid-contract:${path}.${key}:expected-at-least-${options.minimum}`);
  if (options.maximum !== undefined && value > options.maximum)
    throw new Error(`invalid-contract:${path}.${key}:expected-at-most-${options.maximum}`);
  return value;
}

export function optionalNumber(
  record: ContractValue,
  key: string,
  path: string,
  options: {
    readonly minimum?: number;
    readonly maximum?: number;
    readonly integer?: boolean;
  } = {},
): number | undefined {
  if (record[key] === undefined) return undefined;
  return expectNumber(record, key, path, options);
}

export function expectEnum<T extends string>(
  record: ContractValue,
  key: string,
  path: string,
  allowed: readonly T[],
): T {
  const value = expectString(record, key, path);
  if (!(allowed as readonly string[]).includes(value))
    throw new Error(`invalid-contract:${path}.${key}:expected-one-of-${allowed.join('|')}`);
  return value as T;
}

export function expectStringArray(
  record: ContractValue,
  key: string,
  path: string,
  options: { readonly nonEmpty?: boolean } = {},
): readonly string[] {
  const value = record[key];
  if (!Array.isArray(value))
    throw new Error(`invalid-contract:${path}.${key}:expected-array:got-${describe(value)}`);
  for (const [index, item] of value.entries())
    if (typeof item !== 'string')
      throw new Error(
        `invalid-contract:${path}.${key}[${index}]:expected-string:got-${describe(item)}`,
      );
  if (options.nonEmpty === true && value.length === 0)
    throw new Error(`invalid-contract:${path}.${key}:expected-non-empty-array`);
  return value as readonly string[];
}

export function optionalStringArray(
  record: ContractValue,
  key: string,
  path: string,
  options: { readonly nonEmpty?: boolean } = {},
): readonly string[] | undefined {
  if (record[key] === undefined) return undefined;
  return expectStringArray(record, key, path, options);
}

export function expectArray<T>(
  record: ContractValue,
  key: string,
  path: string,
  item: (value: unknown, itemPath: string) => T,
): readonly T[] {
  const value = record[key];
  if (!Array.isArray(value))
    throw new Error(`invalid-contract:${path}.${key}:expected-array:got-${describe(value)}`);
  return value.map((entry, index) => item(entry, `${path}.${key}[${index}]`));
}

export function expectCountMap(record: ContractValue, key: string, path: string) {
  const value = expectRecord(record[key], `${path}.${key}`);
  const counts: Record<string, number> = {};
  for (const [name, count] of Object.entries(value)) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new Error(`invalid-contract:${path}.${key}.${name}:expected-non-negative-integer`);
    counts[name] = count;
  }
  return counts as Readonly<Record<string, number>>;
}

/** The one place a validated value becomes its contract type: shape was checked above. */
export function checked<T>(value: unknown): T {
  return value as T;
}
