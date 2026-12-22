/**
 * `town-rules-v1`: generic town rules as definition entries plus one generic public action.
 *
 * A town rule is one entry: key, kind, default value, bounds and who may change it (`mayor` direct,
 * `referendum`, or `fixed`). The action `set-town-rule` carries a complete `values` map of every
 * rule in the definition; it goes through the ordinary public procedure (proposal, vote, office
 * act, notice, invalidation) and later code reads the current value through the definition and the
 * committed public decisions. No new action kind or `office-set-*` entry is needed per rule.
 */
import { RefusedError, refusal } from '@aivilization/sim-core';
export const TOWN_RULES_VERSION = 'town-rules-v1' as const;
export const TOWN_RULE_SET_VERSION = 'town-rule-set-v1' as const;

export type TownRuleRecord = Readonly<Record<string, string | number | boolean>>;
export type TownRuleValue =
  | number
  | boolean
  | string
  | readonly number[]
  | readonly string[]
  | TownRuleRecord;
export type TownRuleKind =
  | 'integer'
  | 'cents'
  | 'boolean'
  | 'enum'
  | 'text'
  | 'integer-list'
  | 'text-list'
  | 'record';
export type TownRuleChangeBy = 'mayor' | 'referendum' | 'fixed';

export type TownRuleBounds = {
  readonly min?: number;
  readonly max?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly maxLength?: number;
  readonly options?: readonly string[];
  /** Allowed keys for a `record` value; absent means any named keys. */
  readonly keys?: readonly string[];
};

export type TownRuleEntry = {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly kind: TownRuleKind;
  readonly defaultValue: TownRuleValue;
  readonly bounds?: TownRuleBounds;
  readonly changeBy: TownRuleChangeBy;
};

export type TownRulesTerms = {
  readonly version: typeof TOWN_RULES_VERSION;
  readonly rules: readonly TownRuleEntry[];
};

export type TownRuleSetTerms = {
  readonly version: typeof TOWN_RULE_SET_VERSION;
  readonly values: Readonly<Record<string, TownRuleValue>>;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);
const KINDS: readonly TownRuleKind[] = [
  'integer',
  'cents',
  'boolean',
  'enum',
  'text',
  'integer-list',
  'text-list',
  'record',
];
const CHANGE_BY: readonly TownRuleChangeBy[] = ['mayor', 'referendum', 'fixed'];

function validBounds(bounds: unknown): bounds is TownRuleBounds | undefined {
  if (bounds === undefined) return true;
  if (!isRecord(bounds)) return false;
  const rawMin = bounds.min;
  const rawMax = bounds.max;
  const min = typeof rawMin === 'number' ? rawMin : undefined;
  const max = typeof rawMax === 'number' ? rawMax : undefined;
  if (rawMin !== undefined && (min === undefined || !Number.isFinite(min))) return false;
  if (rawMax !== undefined && (max === undefined || !Number.isFinite(max))) return false;
  if (min !== undefined && max !== undefined && min > max) return false;
  for (const key of ['minItems', 'maxItems', 'maxLength'] as const) {
    const value = bounds[key];
    if (value !== undefined && (!isInt(value) || value < 0)) return false;
  }
  const minItems = bounds.minItems;
  const maxItems = bounds.maxItems;
  if (
    minItems !== undefined &&
    maxItems !== undefined &&
    typeof minItems === 'number' &&
    typeof maxItems === 'number' &&
    minItems > maxItems
  )
    return false;
  if (
    bounds.options !== undefined &&
    (!Array.isArray(bounds.options) || !bounds.options.every(isName))
  )
    return false;
  if (bounds.keys !== undefined && (!Array.isArray(bounds.keys) || !bounds.keys.every(isName)))
    return false;
  return true;
}

function assertRuleRecord(entry: TownRuleEntry, value: unknown, fail: (detail: string) => never) {
  if (!isRecord(value)) fail('record');
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.length > 12) fail('record-size');
  for (const key of keys) {
    if (!isName(key) || key.length > 64) fail('record-key');
    if (entry.bounds?.keys !== undefined && !entry.bounds.keys.includes(key))
      fail('record-unknown-key');
    const item = value[key];
    if (typeof item === 'string') {
      if (item.length > 240) fail('record-value');
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item) || Math.abs(item) > 1e12) fail('record-value');
    } else if (typeof item !== 'boolean') fail('record-value');
  }
}

export function assertTownRuleValue(entry: TownRuleEntry, value: unknown): void {
  const fail = (detail: string): never => {
    const { options, min, max } = entry.bounds ?? {};
    throw new RefusedError(
      refusal('invalid-town-rule-value', {
        label: entry.label,
        detail,
        ...(options === undefined ? {} : { options }),
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
      }),
    );
  };
  const bounds = entry.bounds;
  if (entry.kind === 'integer' || entry.kind === 'cents') {
    if (!isInt(value)) fail(entry.kind);
    if (bounds?.min !== undefined && (value as number) < bounds.min) fail('min');
    if (bounds?.max !== undefined && (value as number) > bounds.max) fail('max');
    if (entry.kind === 'cents' && (value as number) < 0) fail('negative-cents');
    return;
  }
  if (entry.kind === 'boolean') {
    if (typeof value !== 'boolean') fail('boolean');
    return;
  }
  if (entry.kind === 'text') {
    if (typeof value !== 'string' || value.trim() === '') fail('text');
    if (bounds?.maxLength !== undefined && (value as string).length > bounds.maxLength)
      fail('max-length');
    if (bounds?.options !== undefined && !bounds.options.includes(value as string)) fail('option');
    return;
  }
  if (entry.kind === 'enum') {
    if (typeof value !== 'string' || !(bounds?.options ?? []).includes(value)) fail('option');
    return;
  }
  if (entry.kind === 'record') {
    assertRuleRecord(entry, value, fail);
    return;
  }
  if (entry.kind === 'integer-list' || entry.kind === 'text-list') {
    if (!Array.isArray(value)) fail(entry.kind);
    const items = value as readonly unknown[];
    if (bounds?.minItems !== undefined && items.length < bounds.minItems) fail('min-items');
    if (bounds?.maxItems !== undefined && items.length > bounds.maxItems) fail('max-items');
    if (new Set(items).size !== items.length) fail('duplicate');
    if (entry.kind === 'integer-list') {
      for (const item of items) {
        if (!isInt(item)) fail('integer-item');
        if (bounds?.min !== undefined && (item as number) < bounds.min) fail('item-min');
        if (bounds?.max !== undefined && (item as number) > bounds.max) fail('item-max');
      }
    } else {
      for (const item of items) {
        if (!isName(item)) fail('text-item');
        if (bounds?.options !== undefined && !bounds.options.includes(item as string))
          fail('item-option');
      }
    }
    return;
  }
  fail('kind');
}

export function assertTownRulesTerms(terms: unknown): asserts terms is TownRulesTerms {
  const fail = (detail: string): never => {
    throw Error(`invalid-town-rules:${detail}`);
  };
  if (!isRecord(terms)) fail('shape');
  const t = terms as Record<string, unknown>;
  if (t.version !== TOWN_RULES_VERSION) fail('version');
  if (!Array.isArray(t.rules) || t.rules.length === 0) fail('rules');
  const seen = new Set<string>();
  for (const raw of t.rules as unknown[]) {
    if (!isRecord(raw)) fail('rule');
    const entry = raw as Record<string, unknown>;
    if (!isName(entry.key)) fail('key');
    if (!isName(entry.label)) fail('label');
    if (typeof entry.description !== 'string' || entry.description.trim() === '')
      fail('description');
    if (!(KINDS as readonly unknown[]).includes(entry.kind)) fail('kind');
    if (!(CHANGE_BY as readonly unknown[]).includes(entry.changeBy)) fail('change-by');
    if (!validBounds(entry.bounds)) fail('bounds');
    if (seen.has(entry.key as string)) fail(`duplicate:${String(entry.key)}`);
    seen.add(entry.key as string);
    assertTownRuleValue(
      {
        key: entry.key as string,
        label: entry.label as string,
        description: entry.description as string,
        kind: entry.kind as TownRuleKind,
        defaultValue: entry.defaultValue as TownRuleValue,
        changeBy: entry.changeBy as TownRuleChangeBy,
        ...(entry.bounds === undefined ? {} : { bounds: entry.bounds as TownRuleBounds }),
      },
      entry.defaultValue,
    );
  }
}

/** Structural validation of the generic action terms; definition keys/bounds are checked by the world. */
export function assertTownRuleSetTerms(terms: unknown): asserts terms is TownRuleSetTerms {
  const fail = (detail: string): never => {
    throw Error(`invalid-town-rule-set:${detail}`);
  };
  if (!isRecord(terms)) fail('shape');
  const t = terms as Record<string, unknown>;
  if (t.version !== TOWN_RULE_SET_VERSION) fail('version');
  if (!isRecord(t.values)) fail('values');
  const values = t.values as Record<string, unknown>;
  const keys = Object.keys(values);
  if (keys.length === 0) fail('empty');
  for (const key of keys) {
    if (!isName(key)) fail('key');
    const value = values[key];
    const isPlainRecord =
      isRecord(value) &&
      Object.keys(value).length > 0 &&
      Object.entries(value).every(
        ([entryKey, item]) =>
          isName(entryKey) &&
          (typeof item === 'string' ||
            typeof item === 'boolean' ||
            (typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= 1e12)),
      );
    const valid =
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isSafeInteger(value)) ||
      (Array.isArray(value) && (value.every(isInt) || value.every((item) => isName(item)))) ||
      isPlainRecord;
    if (!valid) fail(`value:${key}`);
  }
}

/** Validate the complete values map against a definition's rule entries (exact keys). */
export function assertTownRuleSetForRules(terms: TownRuleSetTerms, rules: TownRulesTerms): void {
  assertTownRuleSetTerms(terms);
  const expected = new Set(rules.rules.map((rule) => rule.key));
  for (const key of Object.keys(terms.values)) {
    if (!expected.has(key)) throw Error(`invalid-town-rule-set:unknown-rule:${key}`);
  }
  for (const rule of rules.rules) {
    if (!Object.hasOwn(terms.values, rule.key))
      throw Error(`invalid-town-rule-set:missing-rule:${rule.key}`);
    assertTownRuleValue(rule, terms.values[rule.key]);
  }
}

/** Default values of every rule in a definition. */
export function defaultTownRuleValues(rules: TownRulesTerms): Record<string, TownRuleValue> {
  return Object.fromEntries(
    rules.rules.map((rule) => [rule.key, structuredClone(rule.defaultValue)]),
  );
}
