/**
 * Dining world handler (W1 Track B): adapts Track A's `ProcessSessionPort` and the town
 * definition's meal attributes to the pure `@aivilization/commerce` dining decision, then wraps
 * the served fact in the W1 event envelope. It reserves nothing itself and decides no price.
 */
import {
  decideDiningService,
  type DiningServiceTerms,
  type DiningServiceServedFact,
} from '@aivilization/commerce';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { ProcessSessionPort } from '../ports';
import type { W1EventOf } from '../w1Events';

export type DiningServiceCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly terms: DiningServiceTerms;
};

export type DiningServiceHandlerResult =
  | {
      readonly accepted: true;
      readonly fact: DiningServiceServedFact;
      readonly event: W1EventOf<'DiningServiceServed'>;
    }
  | { readonly accepted: false; readonly reason: string };

/** A served meal is produced and eaten on the spot; no output enters an inventory. */
export function handleDiningServiceCommand(input: {
  readonly command: DiningServiceCommand;
  readonly port: ProcessSessionPort;
  readonly nextSequence: number;
}): DiningServiceHandlerResult {
  if (input.command.terms.customerId !== input.command.actorId)
    return { accepted: false, reason: 'dining:customer-identity-mismatch' };
  const decision = decideDiningService(input.command.terms, input.port);
  if (!decision.accepted) return decision;
  const fact = decision.fact;
  const event = createEventEnvelope({
    id: `${input.command.id}:dining`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'DiningServiceServed',
    occurredAt: input.command.issuedAt,
    sequence: input.nextSequence,
    payload: {
      orderId: fact.orderId,
      sellerId: fact.sellerId,
      customerId: fact.customerId,
      chefId: fact.chefId,
      processId: fact.processId,
      commodity: fact.commodity,
      quantity: fact.quantity,
      unitPrice: fact.unitPrice,
      total: fact.total,
      at: fact.consumedAt,
      from: input.command.terms.from,
      to: input.command.terms.to,
      seatStationId: fact.seatStationId,
      seatSlot: fact.seatSlot,
      kitchenStationId: fact.kitchenStationId,
      kitchenSlot: fact.stoveSlot,
      experience: fact.experience,
    },
  });
  return { accepted: true, fact, event };
}
