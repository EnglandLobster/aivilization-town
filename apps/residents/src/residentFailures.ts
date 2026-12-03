import type { ResidentWakeResult } from './residentWakeResult';

/**
 * Failures of one resident are that resident's, not the town's. A runner hands back a wake that
 * failed before the resident made any call, so the same opportunity is retried; this bookkeeping
 * decides when a resident's failures stop being retried and when a refusal is the provider's for
 * everyone:
 *
 * - A resident whose wakes keep failing while other residents' wakes succeed (a fault of theirs:
 *   a damaged file, a conversation the provider cannot take) would hold the clock at one instant
 *   for ever, since a handed-back opportunity keeps its time. After `maxConsecutiveHandBacks`
 *   failures in a row their opportunity is finished instead (isolated): they wake again a whole
 *   interval later and the town goes on. The provider answering others is the evidence: another
 *   resident's wake succeeded during the streak, or at the same simulated instant (the others
 *   due then may all have acted before the failing one began). While everyone fails it is an
 *   outage, handled by the runner's backoff, and nobody is isolated.
 * - A refusal of what one resident sent (HTTP 400/422, a new conversation's opening too large)
 *   closes their conversation and is retried at once with a new one; it neither pauses the town
 *   nor counts as an outage. After `maxConsecutiveRequestRejections` in a row the opportunity is
 *   finished instead.
 * - A refusal about access (`rejected`: a wrong key) is the same for everyone: the runner stops.
 *   So too when the first request of a new conversation is refused for `rejectingResidentsToStop`
 *   different residents with no wake succeeding in between (at most everyone in town): the
 *   provider then refuses the requests themselves (a setting or protocol it does not accept),
 *   whatever any one resident wrote.
 */
export type ResidentIsolationPolicy = {
  readonly maxConsecutiveHandBacks: number;
  readonly maxConsecutiveRequestRejections: number;
  readonly rejectingResidentsToStop: number;
};
export const DEFAULT_RESIDENT_ISOLATION_POLICY: ResidentIsolationPolicy = {
  maxConsecutiveHandBacks: 3,
  maxConsecutiveRequestRejections: 3,
  rejectingResidentsToStop: 3,
};
export type IsolationReason = 'repeated-failures' | 'repeated-request-rejections';

type Streak = { handBacks: number; rejections: number; othersSucceeded: boolean };
/** `at`: the simulated time of the wake, when the caller knows it. */
type When = { readonly at?: number };
type Failed = Pick<ResidentWakeResult, 'status' | 'requestRejected'>;

export function residentIsolationPolicy(
  given: Partial<ResidentIsolationPolicy> = {},
): ResidentIsolationPolicy {
  const policy = { ...DEFAULT_RESIDENT_ISOLATION_POLICY, ...given };
  for (const value of Object.values(policy))
    if (!Number.isSafeInteger(value) || value < 1) throw Error('invalid-resident-isolation-policy');
  return policy;
}

export class ResidentFailures {
  private readonly streaks = new Map<string, Streak>();
  /** Residents whose new conversation's first request was refused since the last success. */
  private readonly refusingFresh = new Set<string>();
  /** Residents whose wakes succeeded at the simulated instant `successAt`. */
  private successAt: number | undefined;
  private readonly succeededThen = new Set<string>();
  private readonly policy: ResidentIsolationPolicy;
  constructor(policy: Partial<ResidentIsolationPolicy> = {}) {
    this.policy = residentIsolationPolicy(policy);
  }
  private streak(actorId: string): Streak {
    let streak = this.streaks.get(actorId);
    if (streak === undefined) {
      streak = { handBacks: 0, rejections: 0, othersSucceeded: false };
      this.streaks.set(actorId, streak);
    }
    return streak;
  }
  /**
   * Before a failed wake is finished: whether this failure isolates the resident (their
   * opportunity is finished instead of handed back). Undefined: hand it back as usual.
   */
  isolation(actorId: string, result: Failed, when: When = {}): IsolationReason | undefined {
    if (result.status !== 'provider-error') return undefined;
    const streak = this.streak(actorId);
    if (result.requestRejected !== undefined)
      return streak.rejections + 1 >= this.policy.maxConsecutiveRequestRejections
        ? 'repeated-request-rejections'
        : undefined;
    return this.answersOthers(actorId, when) &&
      streak.handBacks + 1 >= this.policy.maxConsecutiveHandBacks
      ? 'repeated-failures'
      : undefined;
  }
  /**
   * Whether the provider is answering other residents while this one's wakes fail: another
   * resident's wake succeeded during this one's streak, or at the same simulated instant. Then a
   * failure of this resident is no outage: nobody needs to wait for the provider.
   */
  answersOthers(actorId: string, when: When = {}): boolean {
    if (this.streaks.get(actorId)?.othersSucceeded) return true;
    return (
      when.at !== undefined &&
      when.at === this.successAt &&
      [...this.succeededThen].some((other) => other !== actorId)
    );
  }
  /**
   * After the wake was finished. `population`: residents in town, the most that can be refused.
   * Returns the run's stop reason when new conversations are refused for many residents.
   */
  finished(
    actorId: string,
    result: Failed,
    outcome: {
      readonly requeued: boolean;
      readonly isolated: boolean;
      readonly population?: number;
    } & When,
  ): { readonly stop?: string } {
    const streak = this.streak(actorId);
    if (outcome.isolated) this.streaks.delete(actorId);
    else if (result.requestRejected !== undefined) streak.rejections++;
    else if (outcome.requeued) streak.handBacks++;
    else this.streaks.delete(actorId);
    if (result.status === 'completed') {
      this.refusingFresh.clear();
      if (outcome.at !== undefined) {
        if (outcome.at !== this.successAt) this.succeededThen.clear();
        this.successAt = outcome.at;
        this.succeededThen.add(actorId);
      }
      // The provider answers others: this resident's failures in a row are their own.
      for (const [other, value] of this.streaks)
        if (other !== actorId) value.othersSucceeded = true;
    }
    if (result.requestRejected?.freshConversation) {
      this.refusingFresh.add(actorId);
      const needed = Math.min(
        this.policy.rejectingResidentsToStop,
        Math.max(1, outcome.population ?? this.policy.rejectingResidentsToStop),
      );
      if (this.refusingFresh.size >= needed)
        return {
          stop: `the first request of a new conversation was refused for ${this.refusingFresh.size} residents in a row: ${result.requestRejected.error}`,
        };
    }
    return {};
  }
}
