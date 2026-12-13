/** These accessors follow validateOpenToolArguments at the capability boundary. */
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
export class ToolRefusal extends Error {
  /**
   * `data`: structured advice the refusal carries back to the resident (it decides nothing),
   * such as order-settlement-v2's delivery `guidance`. Absent on most refusals.
   */
  readonly data?: Readonly<Record<string, unknown>>;
  constructor(
    readonly reason: string,
    data?: Readonly<Record<string, unknown>>,
  ) {
    super(reason);
    this.name = 'ToolRefusal';
    // A refusal is journaled: a field left undefined is a field not said (the journal holds JSON
    // values only, and an undefined one refused the whole call as `undefined-journal-value`).
    if (data !== undefined)
      this.data = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  }
}

export function booleanArg(args: Readonly<Record<string, unknown>>, name: string): boolean {
  if (typeof args[name] !== 'boolean') throw new ToolRefusal(`invalid-boolean:${name}`);
  return args[name];
}
