import type { OpenAgentReplyWakePolicy } from '@aivilization/agent-runtime';

/**
 * `reply-wake-v1` decisions (resident-harness-v2, module 4). Pure: the interrupt hook, the speaker's
 * `nearby.speak` receipt and the turn bookkeeping all read the same rule, so what the speaker is told
 * ("they will hear it later") is what happens.
 *
 * The W3 150-resident soak spoke in 36 of 4,485 tool calls (0.8%): face-to-face words reached a
 * listener only at their next checkpoint, so nobody answered anyone. A reply wake lets an awake
 * listener answer at once, and real costs keep it from becoming a loop: speech takes simulated time,
 * each reply wake is short and comes out of a daily allowance, a pair's long back-and-forth and
 * speech to a crowd wait for the listener's next ordinary wake, and an hourly fuse caps the rest.
 * Not answering is always allowed.
 */

/** One listener's reply-wake ledger, kept on their attention record. */
export type ReplyWakeLedger = {
  /** Town day of `steps`, the reply-wake steps charged today. */
  readonly day: number;
  readonly steps: number;
  /** Simulated hour of `wakes`, the reply wakes reserved in it (the fuse). */
  readonly hour: number;
  readonly wakes: number;
  /** Lines heard from each speaker since the start of their current window. */
  readonly pairs: Readonly<Record<string, { readonly since: number; readonly lines: number }>>;
  /** Lines held for the next ordinary wake, by reason (cumulative counts, for brain-cost). */
  readonly held: Readonly<Partial<Record<ReplyHoldReason, number>>>;
};
export type ReplyHoldReason = 'crowd' | 'pair-cooldown' | 'fuse' | 'budget';
export type ReplyWakeDecision =
  | { readonly action: 'wake'; readonly deliverAt: number }
  | { readonly action: 'hold'; readonly reason: ReplyHoldReason };

const HOUR_MS = 3_600_000;
const align = (at: number, quantumMs: number | undefined) =>
  quantumMs === undefined ? at : Math.ceil(at / quantumMs) * quantumMs;

/** How long the words take to say: the listener can answer only after this. */
export const speechDurationMs = (policy: OpenAgentReplyWakePolicy, chars: number) =>
  Math.max(policy.minSpeechMs, Math.ceil(chars * policy.speechMsPerChar));

export const emptyReplyWakeLedger = (): ReplyWakeLedger => ({
  day: 0,
  steps: 0,
  hour: 0,
  wakes: 0,
  pairs: {},
  held: {},
});

export type ReplyWakeInput = {
  readonly policy: OpenAgentReplyWakePolicy;
  readonly ledger: ReplyWakeLedger | undefined;
  readonly speakerId: string;
  /** How many people the statement named. */
  readonly listeners: number;
  readonly chars: number;
  readonly at: number;
  readonly dayLengthMs: number | undefined;
  readonly quantumMs: number | undefined;
  /** The listener holds a seat, office, bank seat, grant or enterprise. */
  readonly duty: boolean;
  /** The speaker is on the listener's own interrupt-filter exception list. */
  readonly exception: boolean;
};

/** Whether this line wakes the listener now, and the listener's ledger after hearing it. */
export function decideReplyWake(input: ReplyWakeInput): {
  readonly decision: ReplyWakeDecision;
  readonly ledger: ReplyWakeLedger;
} {
  const { policy, at } = input;
  const current = input.ledger ?? emptyReplyWakeLedger();
  const day = input.dayLengthMs === undefined ? 0 : Math.floor(at / input.dayLengthMs);
  const hour = Math.floor(at / HOUR_MS);
  const steps = current.day === day ? current.steps : 0;
  const wakes = current.hour === hour ? current.wakes : 0;
  const pair = current.pairs[input.speakerId];
  const fresh = pair === undefined || at - pair.since >= policy.pairWindowMs;
  const lines = (fresh ? 0 : pair.lines) + 1;
  // Old windows are dropped so the ledger stays bounded by the speakers of the last window.
  const pairs = Object.fromEntries(
    Object.entries(current.pairs).filter(([, entry]) => at - entry.since < policy.pairWindowMs),
  );
  pairs[input.speakerId] = { since: fresh ? at : pair.since, lines };
  const allowance = input.duty ? policy.dailySteps.duty : policy.dailySteps.ordinary;
  const reason: ReplyHoldReason | undefined =
    input.listeners > policy.maxAddressees
      ? 'crowd'
      : lines > policy.pairLines
        ? 'pair-cooldown'
        : wakes >= policy.maxPerHour
          ? 'fuse'
          : !input.exception && steps + policy.maxSteps > allowance
            ? 'budget'
            : undefined;
  const base = { ...current, day, steps, hour, pairs };
  if (reason !== undefined)
    return {
      decision: { action: 'hold', reason },
      ledger: {
        ...base,
        wakes,
        held: { ...current.held, [reason]: (current.held[reason] ?? 0) + 1 },
      },
    };
  return {
    decision: {
      action: 'wake',
      deliverAt: align(at + speechDurationMs(policy, input.chars), input.quantumMs),
    },
    ledger: { ...base, wakes: wakes + 1 },
  };
}

/** The ledger after a reply wake ends: its calls (at least one step) charged to the day. */
export function chargeReplyWake(
  ledger: ReplyWakeLedger | undefined,
  calls: number,
  at: number,
  dayLengthMs: number | undefined,
): ReplyWakeLedger {
  const current = ledger ?? emptyReplyWakeLedger();
  const day = dayLengthMs === undefined ? 0 : Math.floor(at / dayLengthMs);
  const steps = (current.day === day ? current.steps : 0) + Math.max(1, calls);
  return { ...current, day, steps };
}

/**
 * The speaker an in-person key names after its `speaker:` prefix: `<id>` or `<id>:<statement>`. A
 * speaker id may itself hold `:` (a civilization member's `bl:ctv2-r052`), so only the trailing
 * statement id (`spk-<hex>`, never a colon) is cut, not everything after the first colon.
 */
export function speakerOfKey(rest: string): string {
  return rest.replace(/:spk-[0-9a-f]+$/u, '');
}

/** The speaker this reply-wake reason names (`interrupt:in-person:speaker:<id>:<statement>`). */
export function replyWakeSpeaker(reason: string | undefined): string | undefined {
  return reason?.startsWith('interrupt:in-person:speaker:')
    ? speakerOfKey(reason.slice('interrupt:in-person:speaker:'.length))
    : undefined;
}
