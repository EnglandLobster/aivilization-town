/**
 * W5 block Ⅰ's envelope handler (RFC W5 §5, §6 S11): `federation/receive.ts` dispatches the seven
 * `trade.*` kinds here. Each produces only the facts its envelope carries (CA2), as one `system`
 * commit at the envelope's `deliverAt`; a repeat is refused by the town's own watermark (CA3). The
 * handler reads the federation clause the town copied into its sidecar at founding, so a town
 * founded without the trade sidecar has no kind wired.
 */
import {
  CIV_TRADE_ENVELOPE_KINDS,
  type CivEnvelope,
  type CivEnvelopeKind,
} from '@aivilization/sim-core';
import {
  readInterTownTradeState,
  receiveInterTownTradeEnvelope,
  receiveInterTownV2Envelope,
  type EnvelopeHandlerPort,
  type EnvelopeHandlerResult,
} from '@aivilization/world';
import type { TownDefinition } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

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
    if (sidecar.version === 'inter-town-trade-state-v2') {
      if (definition === undefined) return { refused: `envelope-kind-not-wired:${kind}` };
      const result = receiveInterTownV2Envelope({
        command,
        projection: state.world,
        envelope,
        definition: definition as TownDefinition,
      });
      if (result.status === 'rejected') return { refused: result.reason };
      return { worldEvents: [...result.events] };
    }
    const result = receiveInterTownTradeEnvelope({
      command,
      projection: state.world,
      envelope,
    });
    if (result.status === 'rejected') return { refused: result.reason };
    return { worldEvents: [...result.events] };
  },
};
