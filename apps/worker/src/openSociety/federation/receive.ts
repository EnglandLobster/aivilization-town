/**
 * The inbound envelope dispatch (W5 Wave 0, RFC W5 §6 S11). `runtime.receiveFederationEnvelopes`
 * calls this for each delivered envelope and commits what it returns as one `system` commit.
 *
 * It checks the envelope's structure and address (a town only receives its own mail), refuses a
 * town that never joined a federation, and hands the kind to the one family that owns it
 * (`trade/receive.ts`, `migration/receive.ts` or `migration/mail.ts`). A kind its family does not list is refused by
 * name (`envelope-kind-not-wired:<kind>`). Exactly-once (CA3) rests on the receiving family's
 * watermark (`civWatermarkAdd`). This dispatcher does not change during W5.
 */
import {
  assertCivEnvelope,
  civEnvelopeFamily,
  type CivEnvelope,
  reasonOfError,
  type RefusalReason,
} from '@aivilization/sim-core';
import type {
  EnvelopeHandlerPort,
  TownDefinition,
  WorldCommandPolicies,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { TRADE_ENVELOPE_HANDLER } from '../trade/receive';
import { receiveTownMail } from '../migration/mail';
import { MIGRATION_ENVELOPE_HANDLER } from '../migration/receive';

export type EnvelopeReceipt =
  | { readonly kind: 'effects'; readonly effects: OpenSocietyEffects }
  | { readonly kind: 'refused'; readonly reason: RefusalReason };

const HANDLERS: Readonly<
  Record<'trade' | 'migration', EnvelopeHandlerPort<OpenSocietyState, OpenSocietyEffects>>
> = { trade: TRADE_ENVELOPE_HANDLER, migration: MIGRATION_ENVELOPE_HANDLER };

export function receiveFederationEnvelope(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly policies: WorldCommandPolicies;
  readonly envelope: CivEnvelope;
}): EnvelopeReceipt {
  const { envelope } = input;
  try {
    assertCivEnvelope(envelope);
  } catch (error) {
    return { kind: 'refused', reason: reasonOfError(error) };
  }
  const federation = input.definition.civ?.trade?.federation;
  if (federation === undefined) return { kind: 'refused', reason: 'feature-not-enabled' };
  if (envelope.toTown !== federation.townId)
    return { kind: 'refused', reason: 'envelope-not-addressed-here' };
  if (envelope.civilizationId !== federation.civilizationId)
    return { kind: 'refused', reason: 'envelope-foreign-civilization' };
  const family = civEnvelopeFamily(envelope.kind);
  if (family === 'people') {
    const received = receiveTownMail(input);
    return 'refused' in received
      ? { kind: 'refused', reason: received.refused }
      : { kind: 'effects', effects: received.effects };
  }
  const handler = HANDLERS[family];
  if (!handler.kinds.includes(envelope.kind))
    return { kind: 'refused', reason: `envelope-kind-not-wired:${envelope.kind}` };
  const result = handler.receive(envelope.kind, envelope, input.state, input.definition);
  return 'refused' in result
    ? { kind: 'refused', reason: result.refused }
    : { kind: 'effects', effects: result };
}
