/**
 * Trade mail reaching this town (`federation/receive.ts` hands it here): each piece produces only
 * the facts it carries (CA2), as one `system` commit at its `deliverAt`; a repeat is refused by the
 * town's own watermark (CA3). A town founded without the trade sidecar has no kind wired.
 */
import {
  CIV_TRADE_ENVELOPE_KINDS,
  type CivEnvelope,
  type CivEnvelopeKind,
} from '@aivilization/sim-core';
import {
  readInterTownTradeState,
  receiveTradeEnvelope,
  type EnvelopeHandlerPort,
  type EnvelopeHandlerResult,
} from '@aivilization/world';
import type { TownDefinition } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { deliveredAcrossTowns, giverOf } from './deals';

export const TRADE_ENVELOPE_HANDLER: EnvelopeHandlerPort<OpenSocietyState, OpenSocietyEffects> = {
  kinds: [...CIV_TRADE_ENVELOPE_KINDS],
  receive(
    kind: CivEnvelopeKind,
    envelope: CivEnvelope,
    state: OpenSocietyState,
    definition?: unknown,
  ): EnvelopeHandlerResult<OpenSocietyEffects> {
    const sidecar = state === undefined ? undefined : readInterTownTradeState(state.world);
    if (sidecar === undefined) return { refused: `envelope-kind-not-wired:${kind}` };
    const command = {
      id: `civ-envelope:${envelope.envelopeId}`,
      // The receipt has no resident and no manifest in reach; its facts name the civilization town.
      simulationId: `${sidecar.civilizationId}/${sidecar.townId}`,
      issuedAt: state.world.clock.now,
      actorId: 'system',
      nextSequence: state.worldSequence + 1,
    };
    if (definition === undefined) return { refused: `envelope-kind-not-wired:${kind}` };
    const result = receiveTradeEnvelope({
      command,
      projection: state.world,
      envelope,
      definition: definition as TownDefinition,
      giverOf: (order) => giverOf(state, order),
    });
    if (result.status === 'rejected') return { refused: result.reason };
    const order = result.events
      .map((fact) =>
        fact.type === 'InterTownOrderSent'
          ? fact.payload.order
          : fact.type === 'InterTownOrderArrived'
            ? sidecar.orders[fact.payload.orderId]
            : undefined,
      )
      .find((one) => one !== undefined);
    return { worldEvents: [...result.events], ...deliveredAcrossTowns(state, order) };
  },
};
