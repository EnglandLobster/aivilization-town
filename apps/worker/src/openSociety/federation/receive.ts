/**
 * The inbound envelope dispatch (W5 Wave 0, RFC W5 §6 S11). `runtime.receiveFederationEnvelopes`
 * calls this for each delivered envelope and commits what it returns as one `system` commit.
 *
 * It checks the envelope's structure and address (a town only receives its own mail), refuses a
 * town that never joined a federation, and hands the kind to the one family that owns it
 * (`trade/receive.ts` or `migration/receive.ts`). A kind its family does not list is refused by
 * name (`envelope-kind-not-wired:<kind>`). Exactly-once (CA3) rests on the receiving family's
 * watermark (`civWatermarkAdd`). This dispatcher does not change during W5.
 */
import { assertCivEnvelope, civEnvelopeFamily, type CivEnvelope } from '@aivilization/sim-core';
import type { EnvelopeHandlerPort, TownDefinition } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { TRADE_ENVELOPE_HANDLER } from '../trade/receive';
import { MIGRATION_ENVELOPE_HANDLER } from '../migration/receive';
import { enabledW5FeaturesOf } from '../manifestFeatures';

export type EnvelopeReceipt =
  | { readonly kind: 'effects'; readonly effects: OpenSocietyEffects }
  | { readonly kind: 'refused'; readonly reason: string };

const HANDLERS: Readonly<
  Record<'trade' | 'migration', EnvelopeHandlerPort<OpenSocietyState, OpenSocietyEffects>>
> = { trade: TRADE_ENVELOPE_HANDLER, migration: MIGRATION_ENVELOPE_HANDLER };

export function receiveFederationEnvelope(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly envelope: CivEnvelope;
}): EnvelopeReceipt {
  const { envelope } = input;
  try {
    assertCivEnvelope(envelope);
  } catch (error) {
    return { kind: 'refused', reason: error instanceof Error ? error.message : 'invalid-envelope' };
  }
  if (!enabledW5FeaturesOf(input.manifest).includes('civilization-federation-v1'))
    return { kind: 'refused', reason: 'feature-not-enabled' };
  const federation = input.definition.civ?.trade?.federation;
  if (federation === undefined || envelope.toTown !== federation.townId)
    return { kind: 'refused', reason: 'envelope-not-addressed-here' };
  if (envelope.civilizationId !== federation.civilizationId)
    return { kind: 'refused', reason: 'envelope-foreign-civilization' };
  const handler = HANDLERS[civEnvelopeFamily(envelope.kind)];
  if (!handler.kinds.includes(envelope.kind))
    return { kind: 'refused', reason: `envelope-kind-not-wired:${envelope.kind}` };
  const result = handler.receive(envelope.kind, envelope, input.state, input.definition);
  return 'refused' in result
    ? { kind: 'refused', reason: result.refused }
    : { kind: 'effects', effects: result };
}
