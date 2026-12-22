/** These accessors follow validateOpenToolArguments at the capability boundary. */
import { type RefusalReason, RefusedError } from '@aivilization/sim-core';
export function stringArg(
  args: Readonly<Record<string, unknown>>,
  name: string,
  fallback = '',
): string {
  const value = args[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new ToolRefusal(`invalid-string:${name}`);
  return value;
}
export function numberArg(
  args: Readonly<Record<string, unknown>>,
  name: string,
  fallback = 0,
): number {
  const value = args[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new ToolRefusal(`invalid-number:${name}`);
  return value;
}
export function stringArrayArg(args: Readonly<Record<string, unknown>>, name: string): string[] {
  const value = args[name] ?? [];
  if (!Array.isArray(value) || value.some((entry: unknown) => typeof entry !== 'string'))
    throw new ToolRefusal(`invalid-array:${name}`);
  return value as string[];
}
export function pageItems<T>(
  items: readonly T[],
  args: Readonly<Record<string, unknown>>,
  maximum = 30,
) {
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', 10), maximum);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}
/**
 * What a refusal shows beside its reason (the state it was refused in): facts only. What it means
 * and what to do instead is said in one place, `aiNative/refusals.ts`, by its code.
 */
export type RefusalFacts = Readonly<Record<string, unknown>> & {
  readonly next?: never;
  readonly note?: never;
  readonly hint?: never;
  readonly usage?: never;
};
export class ToolRefusal extends RefusedError {
  readonly data?: RefusalFacts;
  constructor(refused: RefusalReason, data?: RefusalFacts) {
    super(refused);
    this.name = 'ToolRefusal';
    // A refusal is journaled: a field left undefined is a field not said (the journal holds JSON
    // values only, and an undefined one refused the whole call as `undefined-journal-value`).
    if (data !== undefined)
      this.data = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  }
  /** The code alone. */
  get reason(): string {
    return this.message;
  }
}

export function booleanArg(args: Readonly<Record<string, unknown>>, name: string): boolean {
  if (typeof args[name] !== 'boolean') throw new ToolRefusal(`invalid-boolean:${name}`);
  return args[name];
}
