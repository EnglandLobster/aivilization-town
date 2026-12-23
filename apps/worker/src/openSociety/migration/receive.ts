/**
 * W5 block Ⅱ's envelope handler (RFC W5 §5, §6 S11): `federation/receive.ts` dispatches
 * `gazette.issue` and `migration.journey` here. It produces only the facts an envelope carries
 * (CA2): a received gazette exactly as published, or the arrival. Every decision reads this town's own
 * state: its founding slice names its lines and stations.
 */
import { reasonOfError, refusalCodeOf } from '@aivilization/sim-core';
import type { CivEnvelope, CivEnvelopeKind } from '@aivilization/sim-core';
import {
  journeyReceiptEvent,
  readCivMigration,
  townGazetteReceivedEvent,
  type EnvelopeHandlerPort,
  type EnvelopeHandlerResult,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { arrivalEffects } from './handoff';

export const MIGRATION_ENVELOPE_HANDLER: EnvelopeHandlerPort<OpenSocietyState, OpenSocietyEffects> =
  {
    kinds: ['gazette.issue', 'migration.journey'],
    receive(
      kind: CivEnvelopeKind,
      envelope: CivEnvelope,
      state: OpenSocietyState,
    ): EnvelopeHandlerResult<OpenSocietyEffects> {
      const slice = readCivMigration(state.world);
      const federation = slice?.federation;
      if (slice === undefined || federation === undefined)
        return { refused: 'feature-not-enabled' };
      const context = {
        projection: state.world,
        federation,
        simulationId: `${federation.civilizationId}/${federation.townId}`,
        requestId: `civ-envelope:${envelope.envelopeId}`,
        nextSequence: state.worldSequence + 1,
      };
      try {
        if (kind === 'gazette.issue') {
          if (slice.enabled?.gazette !== true) return { refused: 'feature-not-enabled' };
          return { worldEvents: [townGazetteReceivedEvent({ ...context, envelope })] };
        }
        if (kind === 'migration.journey') {
          if (slice.enabled?.migration !== true) return { refused: 'feature-not-enabled' };
          return arrivalEffects({
            state,
            ...journeyReceiptEvent({ ...context, envelope }),
            context,
          });
        }
      } catch (error) {
        return { refused: refusalCodeOf(reasonOfError(error)) };
      }
      return { refused: `envelope-kind-not-wired:${kind}` };
    },
  };
