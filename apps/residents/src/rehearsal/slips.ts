/**
 * How a call comes out other than it was meant, the ways real models do it: of 53,657 calls of the
 * month-1 run the town refused 178 for something left out, 175 for something the act has no use
 * for, about 100 for a figure, about 300 for naming another thing than was meant (a place for the
 * shop or the class in it, a bundle for the card sold beside it) or doing the second step of an
 * advice before the first. What it took without asking is not in that count, and cost the most.
 * Here it happens more often than there, so that two days come to what a week of theirs does, and
 * each time the way this act has been tried least.
 */
import { TOOL_ACTIONS, type ToolPropertySchema } from '@aivilization/worker';
import type { BrainRng } from '../brains/random';
import { TOOLS } from './writtenCalls';

type Call = { readonly name: string; readonly args: Readonly<Record<string, unknown>> };
export const WAYS = {
  'left-out': '少填',
  'one-too-many': '多填',
  'other-name': '填成了相近的另一样',
  figure: '数写错了',
  'step-ahead': '跳过了前一步',
  'other-tool': '换了个工具办',
} as const;
export type Way = keyof typeof WAYS;
export type Slip = {
  readonly way: Way;
  /** The argument it is about; of one in a list, `list.argument`. */
  readonly about: string;
  readonly meant: Call;
  /** What they meant by that argument. */
  readonly value: unknown;
  /** The act cannot do without it, or has no use for it: the town has to ask. */
  readonly mustAsk: boolean;
};
type Slipped = { readonly call: Call; readonly slip: Slip };

const WEIGHTS: readonly (readonly [Way, number])[] = [
  ['other-name', 6],
  ['left-out', 5],
  ['other-tool', 4],
  ['figure', 2],
  ['one-too-many', 1],
];
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const without = (args: Call['args'], name: string): Call['args'] =>
  Object.fromEntries(Object.entries(args).filter(([key]) => key !== name));

/** Arguments that hold what somebody says, to others or to themselves. */
const WORDS = /^(?:text|title|reason|summary|purpose|note)$/u;

/** What the contract says of this act: what selects it, what it needs and what it can use. */
function termsOf({ name, args }: Call) {
  const tool = TOOLS.get(name);
  const table = (TOOL_ACTIONS as Readonly<Record<string, (typeof TOOL_ACTIONS)['talk']>>)[name];
  const by: string | undefined = table?.by;
  const act = by === undefined ? undefined : String(args[by] ?? table?.default ?? '');
  const uses = act === undefined ? undefined : table?.actions[act];
  const properties: Readonly<Record<string, ToolPropertySchema>> =
    tool?.parameters.properties ?? {};
  const required = new Set<string>([
    ...(tool?.parameters.required ?? []),
    ...(uses?.required ?? []),
  ]);
  const usable =
    uses === undefined
      ? new Set(Object.keys(properties))
      : new Set<string>([...required, ...(uses.optional ?? []), by!]);
  return { by, act, properties, required, usable };
}
/** The act in a word, for a finding and for counting what was tried. */
export const actOf = (call: Call): string => {
  const { act } = termsOf(call);
  return act === undefined || act === '' ? call.name : `${call.name}(${act})`;
};

/** Something one might write for an argument this act has no use for. */
const anything = (schema: ToolPropertySchema): unknown =>
  schema.type === 'string'
    ? (schema.enum?.[0] ?? '3 天后')
    : schema.type === 'boolean'
      ? true
      : schema.type === 'array'
        ? undefined
        : Math.max(1, schema.minimum ?? 1);
/**
 * A figure as models get it wrong: in quotes, nothing at all, a part of one, more than there can be.
 * Another figure that could be meant is theirs: nobody can tell.
 */
function figures(value: number, schema: ToolPropertySchema): readonly unknown[] {
  if (schema.type !== 'integer' && schema.type !== 'number') return [];
  return [
    String(value),
    ...(schema.minimum === undefined ? [0] : [schema.minimum - 1]),
    ...(schema.type === 'integer' ? [value + 0.4] : []),
    ...(schema.maximum === undefined ? [] : [schema.maximum + 3]),
  ];
}

export type SlipOptions = {
  readonly rng: BrainRng;
  /** How often each was tried so far, by everybody. */
  readonly tried: Map<string, number>;
  /** What else goes with the thing of that ID: its name, its place, its owner. */
  readonly nearTo: (value: string) => readonly string[];
  /** Whom one might name who has it to let, wherever it is. */
  readonly landlords: readonly string[];
  /** The same end by another tool, if somebody might think so. */
  readonly otherTool: (call: Call) => Call | undefined;
  /** Only what the town has to ask about: nothing that may go through as something else. */
  readonly asksOnly: boolean;
};

/** Every slip of one kind this call can come to. */
function slipsOf(way: Way, call: Call, options: SlipOptions): readonly Slipped[] {
  const { name, args } = call;
  const { by, properties, required, usable } = termsOf(call);
  const slipped = (about: string, sent: Call['args'], mustAsk = false): Slipped => {
    const [outer, inner] = about.split('.') as [string, string?];
    const held = args[outer];
    const value = inner === undefined ? held : (held as Call['args'][])[0]![inner];
    return {
      call: { name, args: sent },
      slip: { way, about, meant: call, value, mustAsk },
    };
  };
  switch (way) {
    case 'left-out':
      return Object.entries(args).flatMap(([key, value]) => {
        // What one says with it is one's own: unsaid, nobody took it for something else.
        if (WORDS.test(key) && !required.has(key)) return [];
        const one = slipped(key, without(args, key), required.has(key) || key === by);
        const first: unknown = Array.isArray(value) ? value[0] : undefined;
        const schema = properties[key];
        if (!isRecord(first) || schema?.type !== 'array' || schema.items.type !== 'object')
          return [one];
        const needs = schema.items.required;
        return [
          one,
          ...Object.keys(first).map((inner) =>
            slipped(
              `${key}.${inner}`,
              {
                ...args,
                [key]: [without(first, inner), ...(value as readonly unknown[]).slice(1)],
              },
              needs.includes(inner),
            ),
          ),
        ];
      });
    case 'one-too-many':
      return Object.entries(properties).flatMap(([key, schema]) => {
        const value = anything(schema);
        // What the act has no use for; or what it can use, and they did not mean.
        const isOdd = !usable.has(key);
        return key in args || value === undefined || !(isOdd || schema.type === 'boolean')
          ? []
          : [slipped(key, { ...args, [key]: value }, isOdd)];
      });
    case 'other-name':
      return [
        ...Object.entries(args).flatMap(([key, value]) =>
          typeof value !== 'string' || key === by || WORDS.test(key) || /_time$/u.test(key)
            ? []
            : options.nearTo(value).map((other) => slipped(key, { ...args, [key]: other })),
        ),
        // They want that place, whoever they think lets it.
        ...(args.template === 'rent' && !('to_person' in args)
          ? options.landlords.map((other) => {
              const one = slipped('to_person', { ...args, to_person: other });
              return { ...one, slip: { ...one.slip, value: args.place_id } };
            })
          : []),
      ];
    case 'figure':
      return Object.entries(args).flatMap(([key, value]) =>
        typeof value !== 'number'
          ? []
          : figures(value, properties[key]!).map((other) =>
              slipped(key, { ...args, [key]: other }, typeof other === 'number'),
            ),
      );
    case 'other-tool': {
      const other = options.otherTool(call);
      const [about, value] = Object.entries(args).find(([, one]) => typeof one === 'string') ?? [];
      return other === undefined || about === undefined
        ? []
        : [{ call: other, slip: { way, about, meant: call, value, mustAsk: false } }];
    }
    default:
      return [];
  }
}

/** The call they write instead of the one they mean, or nothing: this one they get right. */
export function slipIn(call: Call, options: SlipOptions): Slipped | undefined {
  const { rng, tried } = options;
  if (call.name === 'wait_until' || !TOOLS.has(call.name)) return undefined;
  const isRead = call.name === 'query_table';
  if (!rng.chance(isRead ? 0.03 : options.asksOnly ? 0.4 : 0.2)) return undefined;
  const open = WEIGHTS.map(([way, weight]) => ({
    weight,
    slips: slipsOf(way, call, options).filter(({ slip }) => slip.mustAsk || !options.asksOnly),
  })).filter(({ slips }) => slips.length > 0);
  let at = rng.next() * open.reduce((sum, { weight }) => sum + weight, 0);
  const chosen = open.find(({ weight }) => (at -= weight) < 0);
  if (chosen === undefined) return undefined;
  const times = (one: Slipped) => tried.get(slipKey(one.slip)) ?? 0;
  const fewest = Math.min(...chosen.slips.map(times));
  const slipped = rng.pick(chosen.slips.filter((one) => times(one) === fewest))!;
  tried.set(slipKey(slipped.slip), fewest + 1);
  return slipped;
}
export const slipKey = ({ way, about, meant }: Slip): string => `${actOf(meant)}|${way}|${about}`;
export const slipText = ({ way, about, meant }: Slip): string =>
  `${actOf(meant)} ${WAYS[way]} ${about}`;
