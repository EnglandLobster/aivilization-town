import {
  TOOL_ACTIONS,
  TOWN_TOOLS,
  type ToolPropertySchema,
  type TownToolName,
} from '@aivilization/worker';
import type { ValuePools } from './perception';
import type { BrainRng } from './random';

/**
 * What a zero-intelligence brain can do: every action of every town tool that acts, straight from
 * the contract an LLM resident is given. Nothing is ranked or filtered by usefulness; an act the
 * town refuses is refused by the town. Leaving the town for good is not drawn: it ends the life that
 * is to be observed.
 */
export type BrainAct = { readonly tool: TownToolName; readonly action?: string };

export const BRAIN_ACTS: readonly BrainAct[] = TOWN_TOOLS.filter(
  ({ name }) => name !== 'query_table' && name !== 'wait_until',
).flatMap(({ name }) => {
  const table = TOOL_ACTIONS[name];
  return table === undefined
    ? [{ tool: name }]
    : Object.keys(table.actions)
        .filter((action) => action !== 'leave_for_good')
        .map((action) => ({ tool: name, action }));
});

export type DrawContext = {
  readonly rng: BrainRng;
  readonly pools: ValuePools;
  /** The most an amount of money may be, in 元. */
  readonly mostYuan: number;
  /** Probability that an optional argument is given. */
  readonly optionalShare: number;
};

/** The pool an argument's value is drawn from: what the tables showed under that kind of column. */
export function poolOf(name: string): string {
  if (/person|candidate|employee|manager|from_id|to_id|against|to_account/u.test(name))
    return 'person';
  if (/enterprise|firm_id/u.test(name)) return 'firm';
  if (/place|destination$/u.test(name)) return 'place';
  if (/commodity|^item$|item_or_offer/u.test(name)) return 'commodity';
  return name;
}

function draw(name: string, schema: ToolPropertySchema, context: DrawContext): unknown {
  const { rng, pools } = context;
  switch (schema.type) {
    case 'boolean':
      return rng.chance(0.5);
    case 'number':
    case 'integer': {
      if (name.endsWith('_yuan'))
        return Math.max(0.01, Math.round(rng.next() * context.mostYuan * 100) / 100);
      const low = Math.ceil(schema.minimum ?? 1);
      return rng.int(low, Math.max(low, schema.maximum ?? low + 9));
    }
    case 'array':
      return [
        schema.items.type === 'object'
          ? Object.fromEntries(
              Object.entries(schema.items.properties).map(([key, inner]) => [
                key,
                draw(key, inner, context),
              ]),
            )
          : draw(name === 'manager_ids' ? 'person_id' : 'commodity', schema.items, context),
      ];
    case 'string': {
      if (schema.enum !== undefined) return rng.pick(schema.enum);
      if (schema.description?.includes('HH:MM'))
        return `${String(rng.int(0, 23)).padStart(2, '0')}:00`;
      if (/_time$/u.test(name)) return `${rng.int(1, 72)} 小时后`;
      return rng.pick(pools.get(poolOf(name)) ?? []) ?? '随便';
    }
  }
}

/** One call of an act: its required arguments, and each optional one by chance. */
export function drawCall(
  { tool, action }: BrainAct,
  context: DrawContext,
): { readonly name: string; readonly arguments: string } {
  const { parameters } = TOWN_TOOLS.find(({ name }) => name === tool)!;
  const properties: Readonly<Record<string, ToolPropertySchema>> = parameters.properties;
  const table = TOOL_ACTIONS[tool];
  const uses = action === undefined ? undefined : table?.actions[action];
  const required = new Set<string>([...parameters.required, ...(uses?.required ?? [])]);
  const optional: readonly string[] =
    uses?.optional ?? (table === undefined ? Object.keys(properties) : []);
  const args: Record<string, unknown> = action === undefined ? {} : { [table!.by]: action };
  for (const name of new Set([...required, ...optional])) {
    if (name in args) continue;
    if (required.has(name) || context.rng.chance(context.optionalShare))
      args[name] = draw(name, properties[name]!, context);
  }
  return { name: tool, arguments: JSON.stringify(args) };
}
