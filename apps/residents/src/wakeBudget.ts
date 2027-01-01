import type { GatewayPriority, ModelAdmission } from '@aivilization/llm';

/**
 * How long one resident may keep the town's clock, in seconds of the model's work.
 *
 * What a resident is shown, decides and does is of one instant: while they are awake the clock
 * stands still. A town cannot stand still for its slowest model, so a wake is bounded:
 * - `goesOnMs`: a step that ends after it is the wake's last. They go on at the next instant, with
 *   what is around them then before their eyes. Nothing is lost by it.
 * - `townWaitsMs`: the town waits no longer for a request that is out. If the clock has gone on when
 *   the answer comes, the answer is about an instant that is gone: nothing of it is done, and they
 *   are asked again at the instant the town has come to.
 *
 * Chosen by replaying the 11,519 wakes of the month-1 run (SOCIETY_STATUS §29): half of them end at
 * the instant they began, and on a day whose models answer, one to three answers in a hundred come
 * too late.
 */
export type WakePace = { readonly goesOnMs: number; readonly townWaitsMs: number };
export const WAKE_PACE: WakePace = { goesOnMs: 20_000, townWaitsMs: 45_000 };
/**
 * Whoever was too late three times in a row is waited for four times as long the next time, so that
 * the slowest still gets to act, and a town whose every model is slow goes on, slowly.
 */
export const paceAfter = (pace: WakePace, tooLateInARow: number): WakePace =>
  tooLateInARow % 4 === 3 ? { ...pace, townWaitsMs: 4 * pace.townWaitsMs } : pace;
/** Waiting for a free slot is the pool's doing, not the resident's; for that too there is an end. */
const LONGEST_WAIT_SHARE = 2;

/** The time models take: the wall clock, or a check's own, in which nobody waits for real. */
export type ModelTime = {
  readonly now: () => number;
  /** Does it `ms` later, unless what it returns is called first. */
  readonly after: (ms: number, act: () => void) => () => void;
};
const WALL_CLOCK: ModelTime = {
  now: Date.now,
  after: (ms, act) => {
    const timer = setTimeout(act, ms);
    // A budget never keeps the process alive on its own.
    timer.unref?.();
    return () => clearTimeout(timer);
  },
};

/** Why a wake was opened, as the model gateway ranks its first request. */
export type WakeClass = Extract<GatewayPriority, 'continuation' | 'reply' | 'scheduled'>;

/** The town's clock, as one wake holds on to it. */
export type TownClock = {
  /** Whether the clock still stands where this wake began. */
  readonly standsStill: () => boolean;
  /** The town waits for this resident no longer (`false`), or again while they act (`true`). */
  readonly waits: (waits: boolean) => void;
};

/**
 * One wake's time, counted from when it first holds a model slot (`model-gateway-v1`): time its
 * requests spend waiting for a slot does not count, at the first request or any later one, so a
 * busy pool never cuts a wake short. It is also the wake's admission at the gateway: its first
 * request ranks by `wakeClass`, every later one as a `continuation`.
 *
 * `signal` aborts when `timeoutMs` is used up (a request that hangs) or `parent` aborts. How long
 * the town's clock waits for it is `WakePace`.
 */
export class WakeBudget implements ModelAdmission {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly startedAt: number;
  /** Time spent waiting for a slot. */
  private waited = 0;
  private waitsSince: number | undefined;
  private waits = 0;
  /** Time with a slot that was not the wake's to spend. */
  private givenBack = 0;
  private away = 0;
  private requests = 0;
  /** Each calls off what was to happen. */
  private timeout = () => {};
  private release = () => {};
  private readonly time: ModelTime;
  private readonly pace: WakePace;

  constructor(
    private readonly input: {
      readonly timeoutMs: number;
      readonly wakeClass: WakeClass;
      readonly clock?: TownClock;
      readonly pace?: WakePace;
      readonly parent?: AbortSignal;
      readonly time?: ModelTime;
    },
  ) {
    this.time = input.time ?? WALL_CLOCK;
    this.pace = input.pace ?? WAKE_PACE;
    this.startedAt = this.time.now();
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
      if (this.waits++ === 0) {
        this.waitsSince = this.time.now();
        this.timeout();
      }
      return;
    }
    this.requests++;
    if (--this.waits === 0 && this.waitsSince !== undefined) {
      this.waited += this.time.now() - this.waitsSince;
      this.waitsSince = undefined;
      this.arm();
    }
  }
  /**
   * A request nobody here can hurry: the wake cannot time out while it is away, since that would
   * lose an answer that is being waited for elsewhere, and what it took is not counted. The town's
   * clock is another matter: it does not wait longer for it than for any other.
   */
  setsOut(): () => void {
    const before = this.usedMs();
    this.away++;
    this.timeout();
    return () => {
      this.away--;
      this.givenBack += Math.max(0, this.usedMs() - before);
      this.arm();
    };
  }
  /** Milliseconds of `timeoutMs` used so far. */
  usedMs(): number {
    return this.workedMs() - this.givenBack;
  }

  /** The resident is asked for their next step. The town waits, for as long as it does. */
  asks(): void {
    this.watch();
  }
  /** The town waits no longer for the request that is out. */
  townGoesOn(): void {
    this.input.clock?.waits(false);
  }
  /**
   * The answer is there: whether it is still of the instant they were shown. If so the clock stands
   * until its calls are done, however late it came.
   */
  isInTime(): boolean {
    this.release();
    if (this.input.clock?.standsStill() === false) return false;
    this.input.clock?.waits(true);
    return true;
  }
  /** Whether what is left goes on at the next instant. */
  isLong(): boolean {
    return this.input.clock !== undefined && this.workedMs() >= this.pace.goesOnMs;
  }

  /** Stops the timers once the wake has ended. */
  close(): void {
    this.timeout();
    this.release();
  }

  /** Time since the wake began that no request spent waiting for a slot. */
  private workedMs(): number {
    const waiting = this.waitsSince === undefined ? 0 : this.time.now() - this.waitsSince;
    return this.time.now() - this.startedAt - this.waited - waiting;
  }
  private watch() {
    this.release();
    if (this.input.clock === undefined) return;
    const left = Math.min(
      this.pace.townWaitsMs - this.workedMs(),
      this.pace.townWaitsMs * LONGEST_WAIT_SHARE - (this.time.now() - this.startedAt),
    );
    if (left <= 0) {
      this.townGoesOn();
      return;
    }
    this.release = this.time.after(left, () => this.watch());
  }
  private arm() {
    this.timeout();
    if (this.controller.signal.aborted || this.away > 0 || this.waits > 0) return;
    const left = this.input.timeoutMs - this.usedMs();
    if (left <= 0) {
      this.controller.abort(new DOMException('wake budget used up', 'TimeoutError'));
      return;
    }
    this.timeout = this.time.after(left, () => this.arm());
  }
}
