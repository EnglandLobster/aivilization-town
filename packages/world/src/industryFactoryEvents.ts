/**
 * `factory-lines-v1` world facts (Industry S3): a batch session on a firm's production line
 * starts, completes or is interrupted. The start fact carries the frozen line/model snapshot and
 * its evaluated physical result so replay can re-check the consumption and output; completion
 * moves the evaluated outputs into the firm's stock; interruption does so for the batches done by then
 * and gives the materials of the others back (tool wear stays spent).
 */
import type { FactorySessionRecord } from './industryFactoryModel';
import type { FACTORY_BATCH_VERSION } from './industryFactoryModel';

export type FactoryBatchStartedPayload = {
  readonly version: typeof FACTORY_BATCH_VERSION;
  readonly session: FactorySessionRecord;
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

export const FACTORY_EVENT_TYPES = [
  'FactoryBatchStarted',
  'FactoryBatchCompleted',
  'FactoryBatchInterrupted',
] as const;
export type FactoryEventType = (typeof FACTORY_EVENT_TYPES)[number];

export type FactoryEventPayloadByType = {
  readonly FactoryBatchStarted: FactoryBatchStartedPayload;
  readonly FactoryBatchCompleted: FactoryBatchCompletedPayload;
  readonly FactoryBatchInterrupted: FactoryBatchInterruptedPayload;
};
