import { QUERY_TOPICS } from '@aivilization/worker';
import type { ChatMessage } from '@aivilization/llm';
import { BRAIN_ACTS, drawCall } from './actionSpace';
import {
  callsSince,
  latestSelf,
  succeeded,
  type ValuePools,
  type WakePosition,
} from './perception';
import type { BrainRng } from './random';

/** One reply: a tool call, or text that ends the wake. */
export type BrainReply =
  | { readonly kind: 'call'; readonly name: string; readonly arguments: string }
  | { readonly kind: 'text'; readonly content: string };
export const reply = (name: string, args: Readonly<Record<string, unknown>>): BrainReply => ({
  kind: 'call',
  name,
  arguments: JSON.stringify(args),
});

export type BrainInput = {
  readonly messages: readonly ChatMessage[];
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

/** Money an accepted call named (what ZI-C keeps inside its budget for the rest of the wake). */
const moneyIn = (args: Readonly<Record<string, unknown>>): number =>
  Object.entries(args).reduce(
    (sum, [key, value]) =>
      key.endsWith('_yuan') && typeof value === 'number' ? sum + Math.max(0, value) : sum,
    0,
  );

/**
 * `zi-u`: opens a wake by reading one table, then each act is drawn uniformly from the action space
 * with uniformly drawn arguments (IDs the tables have shown, money up to twice the cash). Refused
 * acts count.
 *
 * `zi-c`: the same draw under a budget: an amount never exceeds the cash left this wake, and a
 * refused act is redrawn (it does not use up the wake's acts; at most four draws per act).
 */
export function zeroIntelligence(constrained: boolean) {
  return ({ messages, position, pools, rng, wakeRng, stepsPerWake }: BrainInput): BrainReply => {
    if (position.step === 0) return reply('query_table', { topic: rng.pick(QUERY_TOPICS) });
    const acts = callsSince(messages, position.wakeAt).filter(({ name }) => name !== 'query_table');
    const accepted = acts.filter(({ answer }) => succeeded(answer));
    const planned = drawActs(stepsPerWake, wakeRng);
    const name = constrained ? 'zi-c' : 'zi-u';
    if (
      (constrained ? accepted : acts).length >= planned ||
      acts.length >= Math.min(MAX_ACTS, planned * 4)
    )
      return rng.chance(0.5)
        ? reply('wait_until', { summary: name, until_time: `${rng.int(1, 6)} 小时后` })
        : { kind: 'text', content: name };
    const cash = latestSelf(messages)?.cashYuan ?? 0;
    const spent = accepted.reduce((sum, act) => sum + moneyIn(act.args), 0);
    return {
      kind: 'call',
      ...drawCall(rng.pick(BRAIN_ACTS)!, {
        rng,
        pools,
        mostYuan: constrained ? Math.max(0.01, cash - spent) : cash * 2,
        optionalShare: 0.25,
      }),
    };
  };
}
