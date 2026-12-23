/** How a handler of the town's institutions numbers and wraps the facts of one commit. */
import {
  createAccountingTransaction,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import { createEventEnvelope, type RefusalReason } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { mayVote } from './townArrival';

export type W3Command = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly nextSequence: number;
};

export type W3HandlerResult<TData = Readonly<Record<string, unknown>>> =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly data: TData }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

export const rejected = (
  reason: RefusalReason,
): { readonly status: 'rejected'; readonly reason: RefusalReason } => ({
  status: 'rejected',
  reason,
});

/** Builds envelopes numbered after the committed sequence, in call order. */
export function eventBuilder(command: W3Command) {
  const events: WorldEvent[] = [];
  return {
    events,
    push<TPayload>(type: string, payload: TPayload, occurredAt = command.issuedAt): void {
      events.push(
        // eslint-disable-next-line no-restricted-syntax -- envelope boundary: the payload is a frozen W3 or W2a fact the registered applier validates
        createEventEnvelope({
          id: `${command.id}:${type}:${events.length}`,
          simulationId: command.simulationId,
          commandId: command.id,
          type,
          occurredAt,
          sequence: command.nextSequence + events.length,
          payload,
        }) as unknown as WorldEvent,
      );
    },
  };
}
