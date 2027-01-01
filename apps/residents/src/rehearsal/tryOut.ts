/**
 * Whether the town does what it is asked, of everything that can be asked of it. Before a call is
 * made, the town tries it out (`journal.trial`): as it is written, with every argument given another
 * value, and with everything that can be left out of it, put in too much or taken for something near.
 * Nothing here knows a tool or what it is for. What is held against what was done is what was asked:
 *
 * - what is done leaves something in the books;
 * - a figure, a time, a name or a word stands in them as it was given, and another one as that one is
 *   given; what stands there instead is said;
 * - what makes no difference, whatever one writes, is no argument of it;
 * - what the act cannot do without is asked for, and what the town goes by instead of something left
 *   out is in the contract and in the receipt;
 * - a refusal names what is wrong: with that put right the call works.
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  propertyName,
  residentIdentity,
  type OpenSocietyRuntime,
  type ToolPropertySchema,
} from '@aivilization/worker';
import { formatTownReceipt } from '../residentAgentReceipt';
import { actOf, schemaOf, slipsOf, slipText, termsOf, TIME, WORDS, type Slip } from './slips';
import { TownRecords, townTime } from './truth';
import { TOOLS } from './writtenCalls';

type State = OpenSocietyRuntime['state'];
type Scalar = string | number | boolean;
type Args = Readonly<Record<string, unknown>>;
/** What only asks, and changes nothing. */
const ASKS: Readonly<Record<string, unknown>> = {
  query_table: undefined,
  bank_account: 'quote',
  build_on_land: 'house_types',
};
const onlyAsks = ({ name, args }: Call): boolean => name in ASKS && args.action === ASKS[name];
type Call = { readonly name: string; readonly args: Args };

/** What came of a call: what the commits hold, flat, and what was said. */
type Outcome = {
  readonly ok: boolean;
  readonly text: string;
  /** `type#n.path` and the value there; how long a list is stands under `path.#`. */
  readonly facts: ReadonlyMap<string, Scalar>;
};
export type Wrong = { readonly key: string; readonly fact: string; readonly call: Call };

const DAY = 86_400_000;
const isRecord = (value: unknown): value is Args =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value: unknown): value is Scalar =>
  ['string', 'number', 'boolean'].includes(typeof value);

/** Of a commit, what is no deed: its seals, what was asked, and the log of who was awake. */
const NOT_DONE = new Set([
  ...['schemaVersion', 'sequence', 'actorId', 'requestId', 'fingerprint', 'at', 'result'],
  ...['previousHash', 'hash', 'effectOrder', 'worldSequenceThrough', 'turns', 'experiences'],
  ...['placeReads', 'capability'],
]);
/** Of a resident's own record, what they do with their body and have it do by itself. */
const OWN_DOING = ['body', 'routines', 'gone'] as const;
/** What an event says of itself, or of how it was before, rather than of what happened. */
const OF_THE_RECORD =
  /(?:^|\.)previous[A-Z]|(?:^|\.)(?:sequence|commandId|causationId|correlationId|revision|digest|termsDigest|fingerprint|requestId|idempotencyKey)$/u;
/** That something was refused, and that they will remember it, changes nothing in the town. */
const NO_DEED = new Set(['ActionRejected', 'ShortTermMemoryRecorded']);

/** All the commits after that revision hold; `before`: how the residents were then. */
export function deedsSince(
  { journal, state }: OpenSocietyRuntime,
  { revision, residents }: Pick<State, 'revision' | 'residents'>,
): ReadonlyMap<string, Scalar> {
  const facts = new Map<string, Scalar>();
  const walk = (value: unknown, path: string): void => {
    if (isScalar(value)) {
      if (!OF_THE_RECORD.test(path)) facts.set(path, value);
    } else if (value !== null && typeof value === 'object') {
      if (Array.isArray(value)) facts.set(`${path}.#`, value.length);
      for (const [key, one] of Object.entries(value)) walk(one, `${path}.${key}`);
    }
  };
  const met = new Map<string, number>();
  for (const commit of journal.readCommits(revision + 1, state.revision - revision))
    for (const [part, value] of Object.entries(commit)) {
      if (NOT_DONE.has(part)) continue;
      if (part === 'residents') {
        for (const one of value as State['residents'][string][])
          for (const own of OWN_DOING)
            if (JSON.stringify(one[own]) !== JSON.stringify(residents[one.actorId]?.[own]))
              walk(one[own], `${one.actorId}.${own}`);
        continue;
      }
      for (const one of Array.isArray(value) ? (value as readonly unknown[]) : [value]) {
        const event = one as { readonly type?: unknown; readonly change?: unknown } | null;
        const type = [event?.type ?? part, event?.change].filter(isScalar).join(':');
        if (NO_DEED.has(type)) continue;
        met.set(type, (met.get(type) ?? 0) + 1);
        walk(one, `${type}#${met.get(type)}`);
      }
    }
  for (const [type, times] of met) facts.set(`${type}.#`, times);
  return facts;
}

/** A figure or an instant as it may stand in a sentence. */
const figureWords = (value: number): readonly string[] =>
  [value, value / 100, value * 100, value / 3_600_000, value / 60_000, value / DAY]
    .map((one) => String(Math.round(one * 100) / 100))
    .concat(value >= 60_000 ? [townTime(Math.ceil(value / 60_000) * 60_000)] : []);
export const isSaid = (text: string, words: readonly string[]): boolean => {
  const plain = text.replace(/(?<=\d),(?=\d)/gu, '');
  return words.some((word) =>
    /^[\d.]+$/u.test(word)
      ? new RegExp(`(?<![\\d.#])${word.replace('.', '\\.')}(?![\\d]|\\.\\d)`, 'u').test(plain)
      : word !== '' && plain.includes(word),
  );
};
/** One clause of the receipt says, by its name, that this argument was of no use. */
const isToldUseless = (text: string, name: string): boolean =>
  text
    .split(/[。；，\n]/u)
    .some((clause) => clause.includes('没有用上') && clause.split(/[^a-z_]+/u).includes(name));
const withoutTimes = (text: string) => text.replace(/第 \d+ 天(?: \d{2}:\d{2})?/gu, '');

/** What a figure is in the books, by the unit its name carries. */
const UNITS: readonly (readonly [RegExp, readonly number[]])[] = [
  [/_yuan$/u, [100]],
  [/hours$/u, [3_600_000, 3600, 60, 1]],
  [/minutes$/u, [60_000, 60, 1]],
  [/days$/u, [DAY, 24, 1]],
  [/percent$/u, [1, 0.01, 100]],
];

/** An instant or an hour of the day as a resident writes it: from, and how much later it still is. */
function instantOf(text: string, now: number): readonly [number, number] | undefined {
  const [, hour, minute] = /(\d{1,2}):(\d{2})$/u.exec(text) ?? [];
  const clock = hour === undefined ? undefined : (Number(hour) * 60 + Number(minute)) * 60_000;
  const on = (day: number): readonly [number, number] =>
    clock === undefined ? [day * DAY, DAY] : [day * DAY + clock, 0];
  const [, later, unit] = /^(\d+(?:\.\d+)?) ?(天|小时|分钟)后/u.exec(text) ?? [];
  if (later !== undefined) {
    const at = now + Number(later) * { 天: DAY, 小时: 3_600_000, 分钟: 60_000 }[unit as '天']!;
    return clock === undefined ? [at, 0] : on(Math.floor(at / DAY));
  }
  const [, day] = /^第 ?(\d+) ?天/u.exec(text) ?? [];
  if (day !== undefined) return on(Number(day) - 1);
  const word = ['今天', '明天', '后天'].indexOf(text.slice(0, 2));
  return word < 0 ? undefined : on(Math.floor(now / DAY) + word);
}
/** The same words for a day, or an hour, later; and for something sooner. */
function otherTimes(text: string): readonly string[] {
  const [, hour, minute] = /^(\d{1,2}):(\d{2})$/u.exec(text) ?? [];
  if (hour !== undefined)
    return [1, 23].map((by) => `${String((Number(hour) + by) % 24).padStart(2, '0')}:${minute}`);
  const later = text.replace(/\d+/u, (n) => String(Number(n) + 1));
  return [
    ...(/^(?:第 ?)?\d+/u.test(text) ? [later] : []),
    ...(text.startsWith('今天') ? [text.replace('今天', '明天')] : []),
    ...(text.startsWith('明天') ? [text.replace('明天', '后天')] : []),
    ...['1 小时后', '10 分钟后'].filter((one) => one !== text),
  ];
}

/** One argument as it stands in a call, at whatever depth. */
type Leaf = {
  readonly path: readonly (string | number)[];
  readonly name: string;
  readonly value: Scalar;
  readonly schema: ToolPropertySchema;
};
const textOf = (path: Leaf['path']) => path.filter((one) => typeof one === 'string').join('.');

function leavesOf(
  args: Args,
  properties: Readonly<Record<string, ToolPropertySchema>>,
  at: Leaf['path'] = [],
): Leaf[] {
  return Object.entries(args).flatMap(([name, value]): Leaf[] => {
    const schema = properties[name];
    if (schema === undefined) return [];
    const path = [...at, name];
    if (isScalar(value)) return [{ path, name, value, schema }];
    if (schema.type !== 'array' || !Array.isArray(value)) return [];
    const { items } = schema;
    return (value as readonly unknown[]).flatMap((one, i): Leaf[] =>
      items.type === 'object'
        ? isRecord(one)
          ? leavesOf(one, items.properties, [...path, i])
          : []
        : isScalar(one)
          ? [{ path: [...path, i], name, value: one, schema: items }]
          : [],
    );
  });
}
function withAt(held: unknown, [key, ...rest]: Leaf['path'], value: unknown): unknown {
  const inner = (held as Record<string | number, unknown>)[key!];
  const next = rest.length === 0 ? value : withAt(inner, rest, value);
  if (Array.isArray(held))
    return next === undefined
      ? held.filter((_, i) => i !== key)
      : held.map((one: unknown, i) => (i === key ? next : one));
  const copy = { ...(held as Record<string, unknown>), [key!]: next };
  if (next === undefined) delete copy[key!];
  return copy;
}
const put = ({ name, args }: Call, path: Leaf['path'], value: unknown): Call => ({
  name,
  args: withAt(args, path, value) as Args,
});

/** The contract says what the town goes by when it is left out. */
const SAYS_DEFAULT = /default|默认|不填|不写|omit|只改填的/iu;
/** Told that nothing was done, because it stands already. */
const STANDS_ALREADY = /already=|没有再/u;
/** What there is none of stays so, whatever else one asks about it. */
const NOTHING_THERE = /^(?:\(没有记录\)|.*没有)/u;
/** Nothing is what one gets who leaves something out. */
const NOTHING: readonly unknown[] = [undefined, 0, false, ''];
/** Of a name one might write instead, so many are tried before it is given up. */
const OTHERS = 4;

/** What there is in this town beside a thing: others of its kind, and what it is called. */
export class Around {
  private readonly records: TownRecords;
  constructor(private readonly runtime: OpenSocietyRuntime) {
    this.records = new TownRecords(runtime.state);
  }
  namesOf(id: string): readonly string[] {
    const person = residentIdentity(this.runtime.state, this.runtime.manifest, id)?.displayName;
    if (person !== undefined) return [person];
    const home = id.startsWith('property:')
      ? propertyName(this.runtime.state.world, this.runtime.manifest.townDefinition!, id)
      : id;
    if (home !== id) return [home];
    return (this.records.byId.get(id) ?? [])
      .flatMap(({ name, label, serviceText, commodity }) => [name, label, serviceText, commodity])
      .filter((one): one is string => typeof one === 'string' && one !== '');
  }
  /** The IDs of what is called that. */
  idsOf(name: string): readonly string[] {
    const { agents, enterprises, locations } = this.runtime.state.world;
    return [agents, enterprises, locations].flatMap((table) =>
      Object.keys(table).filter((id) => this.namesOf(id).includes(name)),
    );
  }
  /** Goods there are, by name. */
  private get goods(): readonly string[] {
    const { agents, enterprises } = this.runtime.state.world;
    return [
      ...new Set(
        [...Object.values(agents), ...Object.values(enterprises)].flatMap(({ inventory }) =>
          Object.keys(inventory),
        ),
      ),
    ].sort();
  }
  /** Others of the same kind, spread over all there are. */
  othersOf(written: string): readonly string[] {
    const id = this.records.tableOf.has(written) ? written : this.idsOf(written)[0];
    const table = id === undefined ? undefined : this.records.tableOf.get(id);
    const all =
      table !== undefined ? Object.keys(table) : this.goods.includes(written) ? this.goods : [];
    const at = all.indexOf(id ?? written);
    return all.length < 2
      ? []
      : [
          ...new Set(
            Array.from(
              { length: OTHERS },
              (_, i) =>
                all[(at + 1 + i * Math.max(1, Math.floor(all.length / OTHERS))) % all.length]!,
            ),
          ),
        ].filter((one) => one !== (id ?? written));
  }
  /** What goes with the thing of that ID, and might be written for it. */
  nearTo(id: string): readonly string[] {
    const { world } = this.runtime.state;
    if (world.agents[id] !== undefined) return this.namesOf(id);
    const fields = (this.records.byId.get(id) ?? []).flatMap((record) =>
      Object.entries(record).flatMap(([key, value]) =>
        typeof value === 'string' &&
        /^(?:name|commodity)$|(?:place|enterprise|parcel|property|bundle|seller)Id$/iu.test(key)
          ? [value]
          : [],
      ),
    );
    const there = Object.values(world.enterprises).flatMap(({ placeId, enterpriseId }) =>
      placeId === id ? [enterpriseId] : [],
    );
    const bare = id.includes(':') ? [id.slice(id.indexOf(':') + 1)] : [];
    return [...new Set([...fields, ...there, ...bare])].filter((one) => one !== id);
  }
}

/** Whether what stands in the books is what was written, or holds it among other words. */
type Keeps = (held: Scalar, alone?: boolean) => boolean;
function keeperOf({ name, value, schema }: Leaf, around: Around, now: number): Keeps {
  if (typeof value === 'number') {
    const units = UNITS.find(([of]) => of.test(name))?.[1] ?? [1];
    return (held) =>
      typeof held === 'number' &&
      units.some(
        (unit) => Math.abs(held - value * unit) < 1e-6 || Math.abs(held - now - value * unit) < 1,
      );
  }
  if (typeof value === 'boolean') return (held) => held === value;
  if (TIME.test(name)) {
    if (/^\d{1,2}:\d{2}$/u.test(value)) {
      const [hour, minute] = value.split(':').map(Number) as [number, number];
      const at = hour * 60 + minute;
      return (held) =>
        held === value ||
        held === at ||
        held === at / 60 ||
        held === at * 60_000 ||
        (typeof held === 'number' && held > DAY / 2 && held % DAY === at * 60_000);
    }
    const instant = instantOf(value, now);
    return (held) =>
      held === value ||
      (instant !== undefined &&
        typeof held === 'number' &&
        held >= instant[0] &&
        held <= instant[0] + instant[1]);
  }
  if (WORDS.test(name) || schema.type !== 'string' || schema.enum !== undefined)
    return (held, alone) => held === value || (!alone && String(held).includes(value));
  const all = [value, ...around.namesOf(value), ...around.idsOf(value)];
  return (held, alone) =>
    typeof held === 'string' &&
    all.some((one) => held === one || held.endsWith(`:${one}`) || (!alone && held.includes(one)));
}

/** Another value of the same kind, the likeliest to be taken first. */
function othersOf({ name, value, schema }: Leaf, around: Around): readonly Scalar[] {
  if (typeof value === 'number') {
    const { minimum, maximum } = schema as { readonly minimum?: number; readonly maximum?: number };
    const isWhole = schema.type === 'integer' || Number.isInteger(value);
    return [
      ...new Set([
        value + (isWhole ? 1 : 0.5),
        value * 2,
        value + 2,
        isWhole ? value - 1 : Math.round(value * 50) / 100,
        ...[minimum ?? (schema.type === 'integer' ? 1 : 0.01), maximum ?? 1_000_000],
      ]),
    ].filter(
      (one) =>
        one !== value &&
        (minimum === undefined ? one > 0 : one >= minimum) &&
        (maximum === undefined || one <= maximum),
    );
  }
  if (typeof value === 'boolean') return [!value];
  if (TIME.test(name)) return otherTimes(value);
  if (WORDS.test(name)) return [`${value}，就这样`];
  if (schema.type === 'string' && schema.enum !== undefined)
    return schema.enum.filter((one) => one !== value);
  return around.othersOf(value);
}

/** Something to write for an argument that is not in the call, by what its name says it is. */
function somethingFor(
  name: string,
  schema: ToolPropertySchema,
  { state }: OpenSocietyRuntime,
  actorId: string,
): readonly unknown[] {
  const { agents, enterprises, locations } = state.world;
  const few = (ids: readonly string[]) => ids.slice(0, OTHERS);
  if (schema.type === 'boolean') return [true];
  if (schema.type === 'number' || schema.type === 'integer')
    return [Math.max(schema.minimum ?? 1, 1), 5, 500].filter(
      (one) => one <= (schema.maximum ?? one),
    );
  if (schema.type === 'array')
    return schema.items.type === 'object'
      ? []
      : somethingFor(name, schema.items, { state } as OpenSocietyRuntime, actorId).map((one) => [
          one,
        ]);
  if (schema.type !== 'string') return [];
  if (schema.enum !== undefined) return schema.enum;
  // What stands between people already, the last first.
  if (name === 'ref_id')
    return few(
      Object.values(state.agreements?.agreements ?? {})
        .filter(
          ({ proposerId, counterpartyIds, status }) =>
            [proposerId, ...counterpartyIds].includes(actorId) &&
            (status === 'open' || status === 'accepted'),
        )
        .map(({ id }) => id)
        .reverse(),
    );
  if (name === 'already_paid')
    return few(
      Object.values(state.world.residentCommerce?.receipts ?? {})
        .filter(({ fromId, toId }) => fromId === actorId || toId === actorId)
        .map(({ no }) => `T${no}`)
        .reverse(),
    );
  if (name === 'collateral')
    return few(Object.keys(agents[actorId]!.inventory).filter((one) => !one.includes('#')));
  if (WORDS.test(name) || /_name$/u.test(name)) return ['照说好的办'];
  if (/^at_time$|^work_(?:from|until)$/u.test(name)) return ['09:00'];
  if (TIME.test(name)) return ['3 天后'];
  if (/person|employee|manager|guarantor|^run_by$/u.test(name))
    return few(Object.keys(agents).filter((id) => id !== actorId));
  if (/enterprise|firm/u.test(name)) {
    const isMine = (id: string) => String(enterprises[id]!.ownerAgentId) === actorId;
    return few(Object.keys(enterprises).sort((a, b) => Number(isMine(b)) - Number(isMine(a))));
  }
  if (/place/u.test(name)) {
    const here = agents[actorId]?.locationId;
    return few([...(here == null ? [] : [here]), ...Object.keys(locations)]);
  }
  return [];
}

/** Every act there is, and every argument of each that somebody can give. */
export function allThatCanBeAsked(): readonly string[] {
  return [...TOOLS.keys()].flatMap((name) => {
    const { by, properties } = termsOf({ name, args: {} });
    if (by === undefined) return [name, ...leafNames(properties).map((leaf) => `${name}.${leaf}`)];
    const acts = (properties[by] as { readonly enum?: readonly string[] }).enum ?? [];
    return acts.flatMap((act) => {
      const call = { name, args: { [by]: act } };
      const { usable } = termsOf(call);
      const given = Object.fromEntries(
        Object.entries(properties).filter(([key]) => usable.has(key) && key !== by),
      );
      return [actOf(call), ...leafNames(given).map((leaf) => `${actOf(call)}.${leaf}`)];
    });
  });
}
const leafNames = (properties: Readonly<Record<string, ToolPropertySchema>>): readonly string[] =>
  Object.entries(properties).flatMap(([name, schema]) =>
    schema.type === 'array' && schema.items.type === 'object'
      ? Object.keys(schema.items.properties).map((inner) => `${name}.${inner}`)
      : [name],
  );

export type TryOutOptions = {
  /** Of one act with the same arguments, so many calls are looked at. */
  readonly each: number;
};

export class TryOut {
  /** Every act that was done, and every argument it was done with. */
  readonly done = new Set<string>();
  trials = 0;
  private readonly seen = new Map<string, number>();
  constructor(private readonly options: TryOutOptions) {}

  /** That was done, and there is nothing to try: what a resident keeps for themselves. */
  note(name: string, args: Args): void {
    this.done.add(name);
    for (const key of Object.keys(args)) this.done.add(`${name}.${key}`);
  }

  /** What is wrong with what the town would do if this were asked of it now, in any way one might. */
  look(
    runtime: OpenSocietyRuntime,
    actorId: string,
    request: OpenToolRequest,
    /** It comes out of them like this. */
    slip?: { readonly call: Call; readonly slip: Slip },
  ): readonly Wrong[] {
    const call: Call = { name: request.name, args: request.arguments };
    const { properties } = termsOf(call);
    // To wait is to do nothing: it ends the wake, and nothing of it is the town's.
    if (Object.keys(properties).length === 0 || call.name === 'wait_until') {
      this.note(call.name, call.args);
      return [];
    }
    const kind = leavesOf(call.args, properties)
      .map(({ path, value }) => `${textOf(path)}:${kindOf(value, runtime.state)}`)
      .sort()
      .join(' ');
    const key = `${actOf(call)} ${kind}`;
    const times = this.seen.get(key) ?? 0;
    if (times >= this.options.each && slip === undefined) return [];
    const trier = new Trier(runtime, actorId, request);
    const meant = trier.of(call);
    if (!meant.ok || (meant.facts.size === 0 && STANDS_ALREADY.test(meant.text))) return [];
    this.seen.set(key, times + 1);
    this.done.add(actOf(call));
    const found: Wrong[] = [];
    if (slip !== undefined) found.push(...trier.slipped(slip, meant));
    if (times < this.options.each) {
      found.push(...trier.all(call, meant, this.done, times === 0));
    }
    this.trials += trier.trials;
    return found;
  }
}
/** Somebody, a firm, a place, another ID by its first letters, a name, a figure: what was written. */
const kindOf = (value: Scalar, { world }: State): string => {
  if (typeof value !== 'string') return typeof value;
  if (world.agents[value] !== undefined) return 'person';
  if (world.enterprises[value] !== undefined) return 'firm';
  if (world.locations[value] !== undefined) return 'place';
  return /^[a-z]+(?=[-:])|^[A-Z]+(?=-?\d)/u.exec(value)?.[0] ?? 'word';
};

class Trier {
  trials = 0;
  private readonly around: Around;
  private readonly now: number;
  constructor(
    private readonly runtime: OpenSocietyRuntime,
    private readonly actorId: string,
    private readonly request: OpenToolRequest,
  ) {
    this.around = new Around(runtime);
    this.now = runtime.state.world.clock.now;
  }

  of({ name, args }: Call): Outcome {
    this.trials += 1;
    const { runtime } = this;
    const before = runtime.state;
    return runtime.journal.trial(() => {
      const request = { ...this.request, name, arguments: { ...args } };
      const answer = runtime.invoke(this.actorId, request);
      const { ok, content } = formatTownReceipt(name, answer, request.arguments);
      const facts = deedsSince(runtime, before);
      // What only asks comes to what it is told.
      return onlyAsks({ name, args })
        ? {
            ok,
            text: content,
            facts: new Map(content.split('\n').map((line, i) => [`${i}`, line])),
          }
        : { ok, text: content, facts };
    });
  }

  all(
    call: Call,
    meant: Outcome,
    done: Set<string>,
    /** Nobody asked it with such arguments before: what goes with others may not go with these. */
    isNewKind: boolean,
  ): readonly Wrong[] {
    const { properties, usable } = termsOf(call);
    const found: Wrong[] = [];
    if (meant.facts.size === 0)
      found.push({ key: `${actOf(call)} 说办成了，账上什么都没有`, fact: meant.text, call });
    for (const leaf of leavesOf(call.args, properties)) {
      done.add(`${actOf(call)}.${textOf(leaf.path)}`);
      found.push(...this.asGiven(call, leaf, meant));
    }
    if (call.name === 'query_table') return found;
    for (const way of ['left-out', 'other-name', 'one-too-many', 'figure'] as const)
      for (const slipped of slipsOf(way, call, { nearTo: (id) => this.around.nearTo(id) }))
        found.push(...this.slipped(slipped, meant));
    // What it can use besides, and nobody here has given it yet.
    const besides = [...usable].flatMap(
      (name): { path: Leaf['path']; schema: ToolPropertySchema }[] => {
        const schema = properties[name]!;
        if (!(name in call.args)) return [{ path: [name], schema }];
        const first = (call.args[name] as readonly unknown[] | undefined)?.[0];
        return schema.type === 'array' && schema.items.type === 'object' && isRecord(first)
          ? Object.entries(schema.items.properties)
              .filter(([inner]) => !(inner in first))
              .map(([inner, one]) => ({ path: [name, 0, inner], schema: one }))
          : [];
      },
    );
    for (const { path, schema } of besides) {
      const key = `${actOf(call)}.${textOf(path)}`;
      if (done.has(key) && !isNewKind) continue;
      for (const value of somethingFor(String(path.at(-1)), schema, this.runtime, this.actorId)) {
        const more = put(call, path, value);
        const outcome = this.of(more);
        if (!outcome.ok) continue;
        done.add(key);
        for (const leaf of leavesOf(more.args, properties))
          if (textOf(leaf.path) === textOf(path)) found.push(...this.asGiven(more, leaf, outcome));
        break;
      }
    }
    return found;
  }

  /** Whether an argument counts, and stands in what was done as it was given. */
  private asGiven(call: Call, leaf: Leaf, meant: Outcome): readonly Wrong[] {
    const about = `${actOf(call)}.${textOf(leaf.path)}`;
    const keeps = keeperOf(leaf, this.around, this.now);
    const others = othersOf(leaf, this.around).map((value) => ({
      value,
      outcome: this.of(put(call, leaf.path, value)),
    }));
    const done = others.filter(({ outcome }) => outcome.ok);
    if (isToldUseless(meant.text, leaf.name)) return [];
    const first = done.find(({ outcome }) => changed(meant, outcome).length > 0);
    if (first === undefined) {
      // Words that reach nobody are told by repeating them; of anything else that is no answer.
      // And what was not wanted is not missed.
      const isTold =
        (WORDS.test(leaf.name) || leaf.value === false) &&
        done.some(({ outcome }) => outcome.text !== meant.text);
      return done.length === 0 ||
        done.length < others.length ||
        isTold ||
        (onlyAsks(call) && NOTHING_THERE.test(meant.text))
        ? []
        : [
            {
              key: `${about}：填什么都一样，没有说`,
              fact: `填 ${leaf.value} 和填 ${others.map(({ value }) => value).join('、')} 办成的是同一件事；回执：${meant.text}`,
              call,
            },
          ];
    }
    const { value, outcome } = first;
    const differs = changed(meant, outcome);
    if (
      leaf.name === termsOf(call).by ||
      typeof leaf.value === 'boolean' ||
      onlyAsks(call) ||
      // One of a few words: what it stands for is told in others.
      ('enum' in leaf.schema && leaf.schema.enum !== undefined && outcome.text !== meant.text)
    )
      return [];
    const keepsOther = keeperOf({ ...leaf, value }, this.around, this.now);
    const isEchoed = isSaid(withoutTimes(meant.text), this.wordsFor(leaf));
    const isThere =
      standing(meant, outcome, keeps, keepsOther) ||
      // The other one is in the same list already: this one is there only where it was written.
      (typeof leaf.value === 'string' && standsOnlyIn(meant, outcome, keeps)) ||
      differs.some((key) => {
        const [held, then] = [meant.facts.get(key), outcome.facts.get(key)];
        // Where there is nothing of it, and of the other one there is, the receipt is what they have.
        if (held === undefined) return then !== undefined && keepsOther(then, true) && isEchoed;
        const isHeldSaid = isSaid(meant.text, this.heldWords(held));
        return (
          // Where the other one stands as it was given, this one does not, and they are told what does.
          (then !== undefined && keepsOther(then, true) && isHeldSaid) ||
          // This one does, and where the other one could not be had whole, that is told instead of it.
          (then !== undefined &&
            keeps(held, true) &&
            isSaid(outcome.text, this.heldWords(then)) &&
            !isSaid(outcome.text, this.wordsFor({ name: leaf.name, value }))) ||
          // What stands for it, by its own name: the place somebody is at, the firm of a place.
          (typeof held === 'string' &&
            this.around.namesOf(held).length > 0 &&
            isEchoed &&
            isHeldSaid)
        );
      }) ||
      (typeof leaf.value === 'number'
        ? this.isReckoned({ name: leaf.name, value: leaf.value }, meant, done)
        : // That words reached nobody is told by repeating them. A receipt that repeats anything else
          // that was asked, where the books have another, is the very thing looked for.
          WORDS.test(leaf.name) && isEchoed);
    return isThere
      ? []
      : [
          {
            key: `${about}：填的是一个，办的是另一个，没有说`,
            fact: `填 ${leaf.value} 办成的：${show(meant, differs)}；填 ${value} 办成的：${show(outcome, differs)}；回执：${meant.text}`,
            call,
          },
        ];
  }

  /**
   * Whether the books go up with a figure as it does: on top of what there was (so many more to be
   * hired), or as an instant that is told (a lease of so many periods ends then).
   */
  private isReckoned(
    { name, value }: { readonly name: string; readonly value: number },
    meant: Outcome,
    others: readonly { readonly value: Scalar; readonly outcome: Outcome }[],
  ): boolean {
    const units = UNITS.find(([of]) => of.test(name))?.[1] ?? [1];
    return [...meant.facts].some(([key, held]) => {
      if (typeof held !== 'number') return false;
      const steps = others.flatMap(({ value: other, outcome }) => {
        const then = outcome.facts.get(key);
        return typeof then === 'number' ? [(then - held) / (Number(other) - value)] : [];
      });
      const [step] = steps;
      const alike = steps.filter((one) => Math.abs(one - step!) < 1e-6);
      return (
        step !== undefined &&
        step > 0 &&
        alike.length > 1 &&
        ((units.includes(step) && held >= step * value) ||
          (held > this.now && isSaid(meant.text, this.heldWords(held))))
      );
    });
  }

  private wordsFor({ name, value }: Pick<Leaf, 'name' | 'value'>): readonly string[] {
    if (typeof value === 'number') return [String(value)];
    if (typeof value === 'boolean') return [];
    const instant = TIME.test(name) ? instantOf(value, this.now) : undefined;
    return [
      value,
      ...(instant === undefined ? [] : [townTime(Math.ceil(instant[0] / 60_000) * 60_000)]),
      ...this.around.namesOf(value),
      ...this.around.idsOf(value),
    ];
  }

  /** What is wrong about what the town makes of a call that came out other than it was meant. */
  slipped(
    { slip, call }: { readonly call: Call; readonly slip: Slip },
    meant: Outcome,
  ): readonly Wrong[] {
    const outcome = this.of(call);
    const wrong = outcome.ok ? this.taken(slip, meant, outcome) : this.unnamed(slip, call, outcome);
    return wrong === undefined
      ? []
      : [{ key: `${slipText(slip)}，${wrong[0]}`, fact: wrong[1], call }];
  }

  /** The town says it was done. */
  private taken(slip: Slip, meant: Outcome, done: Outcome): readonly [string, string] | undefined {
    const differs = changed(meant, done);
    const difference = `他的意思：${show(meant, differs)}；办成的：${show(done, differs)}；回执：${done.text}`;
    if (slip.mustAsk)
      return slip.way === 'one-too-many'
        ? ['没有用上，也没有说', done.text]
        : differs.length === 0
          ? undefined
          : ['没有问就办了', difference];
    if (differs.length === 0 || onlyAsks(slip.meant)) return undefined;
    if (slip.way === 'left-out') {
      const schema = schemaOf(slip)!;
      if (!isScalar(slip.value))
        return done.text === meant.text ? ['没有说', difference] : undefined;
      const leaf = { path: [], name: slip.about.split('.').at(-1)!, value: slip.value, schema };
      const keeps = keeperOf(leaf, this.around, this.now);
      const instead = differs.flatMap((key) => {
        const [was, now] = [meant.facts.get(key), done.facts.get(key)];
        // Further down the same list it still stands.
        const list = /^(.*)\.\d+$/u.exec(key)?.[1];
        const stands = [...done.facts].some(
          ([at, held]) =>
            (at === key || (list !== undefined && at.startsWith(`${list}.`))) && keeps(held),
        );
        return was !== undefined && keeps(was, true) && !stands ? [now] : [];
      });
      const { description } = termsOf(slip.meant);
      const isDeclared = SAYS_DEFAULT.test(`${schema.description ?? ''} ${description}`);
      // Left out, it is not there; or their own, where a firm was to be named.
      if (instead.every((one) => NOTHING.includes(one) || String(one).endsWith(this.actorId)))
        return done.text === meant.text && !isDeclared ? ['没有说', difference] : undefined;
      const isTold =
        schema.type === 'boolean' || (schema.type === 'string' && schema.enum !== undefined)
          ? isDeclared || done.text !== meant.text
          : instead.some((one) => one !== undefined && isSaid(done.text, this.heldWords(one)));
      if (!isTold) return ['镇上自己定了一个，没有说', difference];
      return isDeclared || schema.type === 'boolean'
        ? undefined
        : ['镇上自己定了一个，工具说明里没有写', difference];
    }
    if (slip.way !== 'other-name')
      return done.text === meant.text && slip.way !== 'figure' ? ['没有说', difference] : undefined;
    const named = this.wordsFor({ name: slip.about, value: slip.value as Scalar });
    return isSaid(done.text, named) ? undefined : ['回执里没有他要的那个', difference];
  }
  private heldWords(held: Scalar): readonly string[] {
    return typeof held === 'number'
      ? figureWords(held)
      : [String(held), ...this.around.namesOf(String(held))];
  }

  /** The town refuses, and as it was meant it would have done it. */
  private unnamed(
    slip: Slip,
    { args }: Call,
    { text }: Outcome,
  ): readonly [string, string] | undefined {
    // Without it, it is another thing that can be asked, and the town says what stands in its way.
    if (slip.way === 'left-out' && !slip.mustAsk) return undefined;
    // By what they meant, or by what they wrote instead.
    const words = [slip.value, args[slip.about]].flatMap((one) =>
      typeof one === 'string' ? [one, ...this.around.namesOf(one)] : [],
    );
    return text.includes(slip.about.split('.').at(-1)!) ||
      isSaid(text, words) ||
      // Sent to the table that lists it is told too.
      (slip.way === 'other-name' && /\bquery_table\b/u.test(text))
      ? undefined
      : ['不给办，却没说错在这里', text];
  }
}

/** Where two deeds are not the same; an ID made up for what is new says nothing. */
function changed(one: Outcome, other: Outcome): readonly string[] {
  const bare = (held: Scalar | undefined) =>
    typeof held === 'string' ? held.replace(/[0-9a-f]{24,}/gu, '#') : held;
  return [...new Set([...one.facts.keys(), ...other.facts.keys()])].filter(
    (key) => bare(one.facts.get(key)) !== bare(other.facts.get(key)),
  );
}
/** Whether it stands, as a name or a place in the books, in the one and not in the other. */
function standsOnlyIn(mine: Outcome, theirs: Outcome, keep: Keeps): boolean {
  const held = new Set<Scalar>(
    [...theirs.facts].flatMap(([key, value]) => [...key.split('.'), value]),
  );
  return [...mine.facts].some(([key, value]) =>
    [...key.split('.'), value].some((piece) => keep(piece) && !held.has(piece)),
  );
}
/** What one argument was given as, and then as another: where the books have it each time. */
function standing(one: Outcome, other: Outcome, keeps: Keeps, keepsOther: Keeps): boolean {
  const isAt = [...one.facts].some(([key, held]) => {
    const then = other.facts.get(key);
    return then !== undefined && keeps(held) && keepsOther(then) && held !== then;
  });
  if (isAt) return true;
  // Not in the same place: a list has another order, or the name is the place.
  const isHere = standsOnlyIn(one, other, keeps);
  // What they asked to be rid of is where the other one leaves it, and not where it is gone.
  return isHere ? standsOnlyIn(other, one, keepsOther) : standsOnlyIn(other, one, keeps);
}
const show = ({ facts }: Outcome, keys: readonly string[]): string =>
  keys
    .filter((key) => facts.has(key) && !/#\d+\.(?:id|summary|occurredAt)$/u.test(key))
    .slice(0, 5)
    .map((key) => `${key}=${String(facts.get(key)).slice(0, 60)}`)
    .join('，') || '没有';
