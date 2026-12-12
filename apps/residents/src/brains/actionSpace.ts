import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import type { ChatTool } from '@aivilization/llm';
import { capabilityFunctionName } from '@aivilization/worker';
import { RESIDENT_COMMANDS } from '../cliCatalog';
import type { BrainRng } from './random';
import type { SelfState, ValuePools } from './perception';

/**
 * The action space a zero-intelligence brain samples from: every capability of the resident
 * catalog that changes the world (`mutates`), reached the way an LLM resident reaches it: as a
 * direct function when the request's tools array has one, otherwise through the `town` tree with
 * the operation's route. Nothing is ranked or filtered by usefulness; an act the town refuses is
 * refused by the town. Town feature operations without a typed schema are not in the space (they
 * have no machine-readable arguments to draw).
 */
export type BrainOperation = {
  /** Capability name (`world.trade`). */
  readonly capability: string;
  /** The function the reply calls, and how its arguments are wrapped. */
  readonly via:
    | { readonly kind: 'direct'; readonly name: string }
    | { readonly kind: 'town'; readonly route: string };
  readonly definition: OpenToolDefinition;
};

/**
 * Acts left out of the space: the notebook (no world effect), ending the wake (the brain ends
 * wakes itself) and the resident's own notification settings.
 */
const OUTSIDE_THE_SPACE = new Set([
  'cognition.update',
  'schedule.wait',
  'schedule.configure',
  'notifications.settings',
  'notifications.configure',
]);

let cached:
  | { readonly signature: string; readonly operations: readonly BrainOperation[] }
  | undefined;

export function brainOperations(tools: readonly ChatTool[]): readonly BrainOperation[] {
  const signature = tools.map((tool) => tool.name).join(',');
  if (cached?.signature === signature) return cached.operations;
  const direct = new Set(tools.map((tool) => tool.name));
  const hasTown = direct.has('town');
  const operations: BrainOperation[] = [];
  for (const command of RESIDENT_COMMANDS) {
    const definition = command.definition;
    if (!definition.mutates || OUTSIDE_THE_SPACE.has(definition.name)) continue;
    const name = capabilityFunctionName(definition.name);
    if (direct.has(name))
      operations.push({ capability: definition.name, via: { kind: 'direct', name }, definition });
    else if (hasTown)
      operations.push({
        capability: definition.name,
        via: { kind: 'town', route: command.route },
        definition,
      });
  }
  cached = { signature, operations };
  return operations;
}

/** One call as the reply carries it: the function name and its JSON arguments. */
export function callOf(
  operation: BrainOperation,
  args: Readonly<Record<string, unknown>>,
): { readonly name: string; readonly arguments: string } {
  return operation.via.kind === 'direct'
    ? { name: operation.via.name, arguments: JSON.stringify(args) }
    : { name: 'town', arguments: JSON.stringify({ command: operation.via.route, args }) };
}

export type SynthesisContext = {
  readonly rng: BrainRng;
  readonly self: SelfState | undefined;
  readonly pools: ValuePools;
  readonly now: number;
  /**
   * The most a money field may name (ZI-C: the resident's cash); undefined draws from twice the
   * cash (ZI-U), so an unaffordable amount is as likely as an affordable one.
   */
  readonly budget?: number;
  /** Probability that an optional argument is given. */
  readonly optionalShare: number;
};

const MONEY =
  /(price|amount|wage|budget|principal|capital|rent|fee|fare|salary|cost|currency|cash|payment|deposit|loan|stake|bid|offer)/iu;
const QUANTITY = /(quantity|count|units|qty|seats|hours)$/iu;
const DURATION_SECONDS = /(seconds|duration)/iu;
const INSTANT =
  /^(until|at|validUntil|triggerAt|leaveAt|startAt|startsAt|untilTime|deadline|dueAt|expiresAt|from|to|time|after|before)$/u;
const REVISION = /revision/iu;
const TEXT =
  /^(content|statement|summary|note|reason|title|description|text|message|body|name|label|terms|comment|answer|purpose|query|prefix|tag|words|reply|path)$/iu;

const PERSON_KEYS = [
  'agentId',
  'residentId',
  'senderId',
  'recipientId',
  'personId',
  'actorId',
  'ownerId',
  'authorId',
  'sellerId',
  'buyerId',
  'employeeId',
  'otherId',
  'speakerId',
  'partnerId',
  'memberId',
  'borrowerId',
  'lenderId',
  'candidate',
];
const PERSON_FIELD =
  /(resident|person|recipient|sender|agent|candidate|employee|member|author|seller|buyer|partner|defendant|plaintiff|borrower|lender|counterparty|subject|target|other|invitee|guardian|heir|kin|respondent|nominee|holder|grantee)/iu;
const PLACE_FIELD = /(location|place|destination|station|site|stop)/iu;
const GOOD_FIELD = /(commodity|good|product|food|item)/iu;
const JOB_FIELD = /(occupation|job)/iu;

function poolOf(pools: ValuePools, keys: readonly string[]): readonly string[] {
  const values: string[] = [];
  for (const key of keys) for (const value of pools.get(key) ?? []) values.push(value);
  return values;
}
function keysMatching(pools: ValuePools, pattern: RegExp): readonly string[] {
  return [...pools.keys()].filter((key) => pattern.test(key));
}

/** A string value for one argument, from what the conversation has shown under a related key. */
function idFor(field: string, group: string, context: SynthesisContext): string | undefined {
  const { pools, rng } = context;
  const exact = pools.get(field);
  if (exact !== undefined && exact.length > 0) return rng.pick(exact);
  if (PERSON_FIELD.test(field)) {
    const people = poolOf(pools, PERSON_KEYS).filter((id) => id !== context.self?.actorId);
    if (people.length > 0) return rng.pick(people);
  }
  if (PLACE_FIELD.test(field))
    return rng.pick(poolOf(pools, keysMatching(pools, /(location|place|destination)Id$/u)));
  if (GOOD_FIELD.test(field))
    return rng.pick(poolOf(pools, ['commodity', 'commodityName', 'good', 'productName']));
  if (JOB_FIELD.test(field))
    return rng.pick(poolOf(pools, ['job', 'occupationName', 'occupation']));
  // An operation's own target (`id`): a value seen under `id` or `<group>Id`, else any ID.
  const own = poolOf(pools, [`${group}Id`, `${group.replace(/s$/u, '')}Id`]);
  if (own.length > 0) return rng.pick(own);
  if (field === 'id' || field.endsWith('Id'))
    return rng.pick(poolOf(pools, field === 'id' ? ['id'] : keysMatching(pools, /Id$/u)));
  return undefined;
}

function numberFor(
  field: string,
  property: OpenToolProperty,
  context: SynthesisContext,
): number | undefined {
  const { rng } = context;
  const low = property.minimum ?? 0;
  const high = property.maximum ?? Number.MAX_SAFE_INTEGER;
  const within = (value: number) => Math.min(high, Math.max(low, value));
  const integer = property.type === 'integer';
  const draw = (from: number, to: number) =>
    integer ? rng.int(Math.ceil(from), Math.floor(to)) : from + rng.next() * (to - from);
  if (REVISION.test(field)) {
    const seen = (context.pools.get('revision') ?? []).map(Number).filter(Number.isFinite);
    return within(seen.length > 0 ? rng.pick(seen)! : rng.int(0, 3));
  }
  if (INSTANT.test(field) || field.endsWith('At') || field.startsWith('until'))
    return within(context.now + rng.int(15, 12 * 60) * 60_000);
  if (DURATION_SECONDS.test(field)) return within(Math.round(draw(600, 4 * 3600)));
  if (field.endsWith('Ms')) return within(Math.round(draw(600_000, 4 * 3_600_000)));
  if (MONEY.test(field)) {
    const cash = Math.max(1, context.self?.cash ?? 100);
    const top = context.budget === undefined ? 2 * cash : Math.max(1, context.budget);
    const value = draw(1, Math.min(top, high));
    return within(integer ? value : Math.round(value * 100) / 100);
  }
  if (QUANTITY.test(field)) return within(draw(1, 5));
  return within(draw(low, Math.min(high, low + 10)));
}

/** A future instant as residents write it in a readable-time town (`Day N · HH:MM`). */
function townClock(at: number): string {
  const day = Math.floor(at / 86_400_000) + 1;
  const minutes = Math.floor((at % 86_400_000) / 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `Day ${day} · ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function valueFor(
  field: string,
  property: OpenToolProperty,
  group: string,
  context: SynthesisContext,
): unknown {
  const { rng } = context;
  if (property.enum !== undefined && property.enum.length > 0) return rng.pick(property.enum);
  switch (property.type) {
    case 'boolean':
      return rng.chance(0.5);
    case 'number':
    case 'integer':
      return numberFor(field, property, context);
    case 'array': {
      const item = property.items;
      if (item === undefined || !('type' in item) || item.type !== 'string') return [];
      const one = idFor(field.replace(/s$/u, ''), group, context);
      return one === undefined ? [] : [one];
    }
    case 'object':
      return {};
    case 'string': {
      if (INSTANT.test(field) || property.acceptsNumber === true)
        return townClock(context.now + rng.int(15, 12 * 60) * 60_000);
      if (TEXT.test(field)) return 'zi';
      const id = idFor(field, group, context);
      if (id !== undefined) return id;
      return field.endsWith('Id') || field === 'id' ? undefined : 'zi';
    }
  }
}

/**
 * Arguments drawn for one operation: every required argument and each optional one with the
 * context's share. An argument with nothing to draw from (an ID the resident has never seen) is
 * left out; the town then refuses the call for it, as it would an LLM's.
 */
export function drawArguments(
  operation: BrainOperation,
  context: SynthesisContext,
): Record<string, unknown> {
  const schema = operation.definition.inputSchema;
  const required = new Set(schema.required);
  const group = operation.capability.split('.')[0] ?? '';
  const args: Record<string, unknown> = {};
  for (const [field, property] of Object.entries(schema.properties)) {
    if (!required.has(field) && !context.rng.chance(context.optionalShare)) continue;
    const value = valueFor(field, property, group, context);
    if (value !== undefined) args[field] = value;
  }
  return args;
}
