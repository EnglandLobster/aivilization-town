/**
 * `factory-lines-v1` world facts (Industry S3): a batch session on a firm's production line
 * starts, completes or is interrupted. The start fact carries the frozen line/model snapshot and
 * its evaluated physical result so replay can re-check the consumption and output; a recipe's batches
 * enter the firm's stock as they are done (a cook's first bowl does not wait for the last);
 * completion moves in what is left; interruption does so for the batches done by then and gives the
 * materials of the others back (tool wear stays spent).
 */
import type { FactorySessionRecord, WorkStand } from './industryFactoryModel';
import type { FACTORY_BATCH_VERSION } from './industryFactoryModel';

export type FactoryBatchStartedPayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly session: FactorySessionRecord;
};

export type FactoryBatchesDonePayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly sessionId: string;
  readonly at: number;
  /** Done since the work began, those handed over before included. */
  readonly batches: number;
};

export type FactoryBatchCompletedPayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly sessionId: string;
  readonly completedAt: number;
};

export type FactoryBatchInterruptedPayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly sessionId: string;
  readonly interruptedAt: number;
  /** Batches that were done: made like any other. */
  readonly batches: number;
  /** The materials of the others, back in the firm's stock. */
  readonly returned: Readonly<Record<string, number>>;
  readonly reason?: string;
};

/** Somebody at work makes nothing from now on, and why; it is said again when the reason changes. */
export type FactoryWorkStoodPayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly laborSessionId: string;
  readonly at: number;
  readonly stand: WorkStand;
};

export type FactoryEventPayloadByType = {
  readonly FactoryWorkStood: FactoryWorkStoodPayload;
  readonly FactoryBatchStarted: FactoryBatchStartedPayload;
  readonly FactoryBatchesDone: FactoryBatchesDonePayload;
  readonly FactoryBatchCompleted: FactoryBatchCompletedPayload;
  readonly FactoryBatchInterrupted: FactoryBatchInterruptedPayload;
};
