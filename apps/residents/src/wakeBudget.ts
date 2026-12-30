import type { GatewayPriority, ModelAdmission } from '@aivilization/llm';

/**
 * Share of a wake's time budget after which the driver is asked to close the wake with a handoff.
 * At 80% of the default 180 s, 36 s remain for the step in progress and the closing completion:
 * in the 2026-12-01 run a completion took 3.7 s at the median and 24 s at p99 (38 s at most), and
 * a closing completion at most 12 s. The budget's end stays the hard abort.
 */
export const RESIDENT_WAKE_SOFT_DEADLINE_SHARE = 0.8;

/** Why a wake was opened, as the model gateway ranks its first request. */
export type WakeClass = Extract<GatewayPriority, 'reply' | 'scheduled'>;

/**
 * One wake's time budget, counted from when it first holds a model slot (`model-gateway-v1`):
 * time its requests spend waiting for a slot does not count, at the first request or any later
 * one, so a busy pool never cuts a wake short. It is also the wake's admission at the gateway:
 * its first request ranks by `wakeClass`, every later one as a `continuation`.
 *
 * `signal` aborts when the budget is used up or `parent` aborts; `softPassed()` turns true at
 * `RESIDENT_WAKE_SOFT_DEADLINE_SHARE` of it. A driver that never asks the gateway (OpenCode) is
 * simply never paused: its budget is wall-clock time from the start.
 */
export class WakeBudget implements ModelAdmission {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly startedAt: number;
  private pausedTotal = 0;
  private pausedSince: number | undefined;
  private pauses = 0;
  private away = 0;
  private requests = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly now: () => number;

  constructor(
    private readonly input: {
      readonly timeoutMs: number;
      readonly wakeClass: WakeClass;
      readonly parent?: AbortSignal;
      readonly now?: () => number;
    },
  ) {
    this.now = input.now ?? Date.now;
    this.startedAt = this.now();
    this.signal =
      input.parent === undefined
        ? this.controller.signal
        : AbortSignal.any([input.parent, this.controller.signal]);
    this.arm();
  }

  get priority(): GatewayPriority {
    return this.requests === 0 ? this.input.wakeClass : 'continuation';
  }
  waiting(waiting: boolean): void {
    if (waiting) {
      if (this.pauses++ === 0) {
        this.pausedSince = this.now();
        clearTimeout(this.timer);
      }
      return;
    }
    this.requests++;
    if (--this.pauses === 0 && this.pausedSince !== undefined) {
      this.pausedTotal += this.now() - this.pausedSince;
      this.pausedSince = undefined;
      this.arm();
    }
  }
  /** Time spent on a request that was lost: the wake has it again. */
  giveBack(ms: number): void {
    this.pausedTotal += ms;
    if (this.pausedSince !== undefined) return;
    clearTimeout(this.timer);
    this.arm();
  }
  /**
   * A request nobody here can hurry: the budget cannot end while it is away, since that would lose
   * an answer that is being waited for elsewhere. Answered, its time counts, but at most to the soft
   * deadline: the answer is acted on, and the wake then closes. Lost, none of it counts.
   */
  setsOut(): (answered: boolean) => void {
    const before = this.usedMs();
    this.away++;
    clearTimeout(this.timer);
    return (answered) => {
      this.away--;
      const most = answered ? Math.max(before, this.softMs()) : before;
      this.giveBack(Math.max(0, this.usedMs() - most));
    };
  }
  /** Milliseconds of the budget used so far. */
  usedMs(): number {
    const paused = this.pausedSince === undefined ? 0 : this.now() - this.pausedSince;
    return this.now() - this.startedAt - this.pausedTotal - paused;
  }
  softPassed(): boolean {
    return this.usedMs() >= this.softMs();
  }
  /** The wall-clock instant the soft deadline falls at if nothing more waits for a slot. */
  softDeadlineAt(): number {
    return this.now() + this.softMs() - this.usedMs();
  }
  /** Stops the timer once the wake has ended. */
  close(): void {
    clearTimeout(this.timer);
  }
  private softMs(): number {
    return Math.floor(this.input.timeoutMs * RESIDENT_WAKE_SOFT_DEADLINE_SHARE);
  }
  private arm() {
    if (this.controller.signal.aborted || this.away > 0) return;
    const left = this.input.timeoutMs - this.usedMs();
    if (left <= 0) {
      this.controller.abort(new DOMException('wake budget used up', 'TimeoutError'));
      return;
    }
    this.timer = setTimeout(() => this.arm(), left);
    // A budget never keeps the process alive on its own.
    this.timer.unref?.();
  }
}
