import type { ChatMessage, ChatTool } from '@aivilization/llm';
import { brainOperations, callOf, drawArguments } from './actionSpace';
import {
  latestSelf,
  latestTime,
  toolResult,
  type ValuePools,
  type WakePosition,
} from './perception';
import type { BrainRng } from './random';

/** One reply: a tool call, or text that ends the wake. */
export type BrainReply =
  | { readonly kind: 'call'; readonly name: string; readonly arguments: string }
  | { readonly kind: 'text'; readonly content: string };

export type BrainInput = {
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ChatTool[];
  readonly position: Extract<WakePosition, { kind: 'step' }>;
  readonly pools: ValuePools;
  /** Drawn for this request. */
  readonly rng: BrainRng;
  /** Drawn once per wake (the same for every request of the wake). */
  readonly wakeRng: BrainRng;
  readonly stepsPerWake: StepsPerWake;
};

/**
 * How many acts a wake holds, matched to the LLM arm being compared against: a geometric draw with
 * the measured mean (the 48h town ran 4.66 requests per wake), or an empirical histogram
 * (`counts[k]` = wakes with k acts). A run parameter, recorded with the run; never town data.
 */
export type StepsPerWake =
  | { readonly kind: 'geometric'; readonly mean: number }
  | { readonly kind: 'histogram'; readonly counts: readonly number[] };

export const DEFAULT_STEPS_PER_WAKE: StepsPerWake = { kind: 'geometric', mean: 4.66 };
/** A wake ends after this many acts whatever is drawn (a runaway guard, far above the means). */
const MAX_ACTS = 40;

export function drawActs(steps: StepsPerWake, rng: BrainRng): number {
  if (steps.kind === 'geometric') {
    const p = 1 / Math.max(1, steps.mean);
    let acts = 1;
    while (acts < MAX_ACTS && !rng.chance(p)) acts++;
    return acts;
  }
  const total = steps.counts.reduce((sum, count) => sum + Math.max(0, count), 0);
  if (total <= 0) return 1;
  let roll = rng.next() * total;
  for (const [acts, count] of steps.counts.entries()) {
    roll -= Math.max(0, count);
    if (roll < 0) return Math.min(MAX_ACTS, acts);
  }
  return Math.min(MAX_ACTS, steps.counts.length - 1);
}

/** The perception call every brain opens a wake with: its own state, as a resident reads it. */
export const OBSERVE_SELF: BrainReply = {
  kind: 'call',
  name: 'city_observe',
  arguments: JSON.stringify({ view: 'self' }),
};

/** End the wake: half of the time a chosen wait of 15 minutes to 6 hours, else a bare reply. */
export function endWake(rng: BrainRng, now: number, summary: string): BrainReply {
  return rng.chance(0.5)
    ? {
        kind: 'call',
        name: 'schedule_wait',
        arguments: JSON.stringify({ until: now + rng.int(15, 360) * 60_000, summary }),
      }
    : { kind: 'text', content: summary };
}

/** Replies of this wake after the opening observation: [call, result] pairs. */
function actsOfWake(input: BrainInput): { readonly ok: boolean; readonly spent: number }[] {
  const acts: { ok: boolean; spent: number }[] = [];
  const messages = input.messages;
  let observed = false;
  for (let index = input.position.wakeAt + 1; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role !== 'assistant' || message.toolCalls === undefined) continue;
    const call = message.toolCalls[0];
    if (call === undefined) continue;
    if (!observed && call.name === 'city_observe') {
      observed = true;
      continue;
    }
    const result = toolResult(messages[index + 1]);
    acts.push({
      ok: result?.ok === true,
      spent: result?.ok === true ? moneyNamed(call.arguments) : 0,
    });
  }
  return acts;
}

const MONEY_KEY =
  /(price|amount|wage|budget|principal|capital|rent|fee|currency|payment|deposit)/iu;
/** Money an accepted call named (what ZI-C keeps inside its budget for the rest of the wake). */
function moneyNamed(raw: string): number {
  let total = 0;
  const walk = (value: unknown, key: string) => {
    if (typeof value === 'number' && MONEY_KEY.test(key)) total += Math.max(0, value);
    else if (value !== null && typeof value === 'object')
      for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  try {
    walk(JSON.parse(raw), '');
  } catch {
    return 0;
  }
  return total;
}

/**
 * `zi-u`: each act is an operation drawn uniformly from the action space with uniformly drawn
 * arguments (IDs the conversation has shown, money up to twice the cash). Refused acts count.
 *
 * `zi-c`: the same draw under a budget: money arguments never exceed the cash left this wake, and
 * a refused act is redrawn (it does not use up the wake's acts; at most four draws per act).
 */
export function zeroIntelligence(constrained: boolean) {
  return (input: BrainInput): BrainReply => {
    const { position, messages, rng } = input;
    if (position.step === 0) return OBSERVE_SELF;
    const now = latestTime(messages);
    const self = latestSelf(messages);
    const acts = actsOfWake(input);
    const planned = drawActs(input.stepsPerWake, input.wakeRng);
    const counted = constrained ? acts.filter((act) => act.ok).length : acts.length;
    const attempts = acts.length;
    if (
      counted >= planned ||
      attempts >= (constrained ? planned * 4 : planned) ||
      attempts >= MAX_ACTS * 4
    )
      return endWake(rng, now, constrained ? 'zi-c' : 'zi-u');
    const operations = brainOperations(input.tools);
    const operation = rng.pick(operations);
    if (operation === undefined) return endWake(rng, now, 'no-operations');
    const spent = acts.reduce((sum, act) => sum + act.spent, 0);
    const args = drawArguments(operation, {
      rng,
      self,
      pools: input.pools,
      now,
      ...(constrained ? { budget: Math.max(0, (self?.cash ?? 0) - spent) } : {}),
      optionalShare: 0.25,
    });
    return { kind: 'call', ...callOf(operation, args) };
  };
}
