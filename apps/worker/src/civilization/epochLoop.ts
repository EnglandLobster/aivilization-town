/**
 * The coordinator's epoch loop contract (W5 Wave 0, RFC W5 D1–D4, §4 纪元循环, §6 S12). Block Ⅰ
 * implements the loop; this file freezes what the coordinator may do with a town.
 *
 * The coordinator holds no town state and writes no town rule (D1), and has no resident identity
 * (CA4). Per epoch and per town it may only: advance the clock to an instant (never past an
 * undelivered envelope, else `civ:delivery-overrun`), deliver envelopes at their `deliverAt`, and
 * read the committed outbox after a cursor. Deterministic mode runs towns in ascending id order;
 * provider mode may run them concurrently within the shared provider pool.
 */
import type { CivEnvelope } from '@aivilization/sim-core';

export type CivTownHandle = {
  readonly townId: string;
  /** Advance this town's clock to exactly `at` (free mode stops there, never beyond). */
  runUntil(at: number): Promise<void>;
  /** Receive envelopes at the current instant, each its own `system` commit. */
  receive(envelopes: readonly CivEnvelope[]): readonly { readonly ok: boolean }[];
  /** Envelopes committed after journal sequence `since`, with the sequence that sent each. */
  committedOutbox(since: number): readonly {
    readonly sequence: number;
    readonly envelope: CivEnvelope;
  }[];
};

export type CivEpochResult = {
  readonly epoch: number;
  readonly endsAt: number;
  readonly delivered: number;
  readonly sent: number;
};
