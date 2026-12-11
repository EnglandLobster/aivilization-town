/**
 * W5 block Ⅱ's envelope handler (RFC W5 §5, §6 S11): `federation/receive.ts` dispatches
 * gazette.issue and migration.journey here. Block Ⅱ owns this file: it lists the kinds it handles and
 * produces only the facts an envelope carries (CA2). Wave 0 handles none, so each kind of this
 * family is refused by name (`envelope-kind-not-wired`) and nothing is committed.
 */
import type { CivEnvelope, CivEnvelopeKind } from '@aivilization/sim-core';
import type { EnvelopeHandlerPort, EnvelopeHandlerResult } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

export const MIGRATION_ENVELOPE_HANDLER: EnvelopeHandlerPort<OpenSocietyState, OpenSocietyEffects> =
  {
    kinds: [],
    receive(
      kind: CivEnvelopeKind,
      envelope: CivEnvelope,
      state: OpenSocietyState,
    ): EnvelopeHandlerResult<OpenSocietyEffects> {
      void envelope;
      void state;
      return { refused: `envelope-kind-not-wired:${kind}` };
    },
  };
