import type { OpenAgentDriver } from '@aivilization/agent-runtime';
import type { WakeBudget } from './wakeBudget';

/**
 * What a resident driver reports of one wake: the open-agent result, plus a refusal of this
 * resident's request (`requestRejected`), which is not the runner's to stop on. `rejected` keeps
 * its contract: a refusal about access (a wrong key, no credit, a missing model) that no resident
 * can get past, on which the runner stops.
 */
export type RequestRejection = {
  /** The provider's answer. */
  readonly error: string;
  /**
   * The refused request was the first of a new conversation: nothing of an earlier conversation
   * was in it, so a new conversation cannot mend it. Many residents refused so means the
   * provider refuses the requests themselves (a setting or protocol it does not accept).
   */
  readonly freshConversation: boolean;
};
export type ResidentWakeResult = Awaited<ReturnType<OpenAgentDriver['run']>> & {
  /**
   * With `provider-error`: the provider refused what this resident sent (HTTP 400/422 and the
   * like, or a new conversation's opening larger than the model's context). The driver has
   * closed the conversation; the next wake opens a new one.
   */
  readonly requestRejected?: RequestRejection;
  /**
   * With `provider-error`: why the wake was aborted or refused (the driver or provider error
   * reason, e.g. `wake budget used up`), kept separate from the model's own last words.
   */
  readonly abortReason?: string;
  /** The last non-empty assistant text of the wake, kept separate from the error reason. */
  readonly lastModelText?: string;
  /**
   * With `completed`: the town's clock could not wait for the rest, and the resident goes on with it
   * at the next instant. `unheard`: nothing of this wake was done or kept.
   */
  readonly goesOn?: 'heard' | 'unheard';
  /** The repeat guardrail stopped this wake (`end: 'loop-stopped'`); carried to the next brief. */
  readonly loopStopped?: {
    readonly tool: string;
    readonly attempts: number;
    readonly error?: string;
  };
};
/**
 * An open-agent driver whose result may carry `requestRejected`. `budget` is the wake's time and
 * gateway admission (its `signal` is the run's `signal`), and its hold on the town's clock: a driver
 * tells it when it asks the model, passes it with the request, and does nothing in the town with an
 * answer that is not `isInTime()`.
 */
export type ResidentDriver = Omit<OpenAgentDriver, 'run'> & {
  run(
    input: Parameters<OpenAgentDriver['run']>[0] & { readonly budget?: WakeBudget },
  ): Promise<ResidentWakeResult>;
};
