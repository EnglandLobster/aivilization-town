/**
 * Test support: the same founded town with generation 2's agreements clause added to its
 * definition, so a generation-1 integration script keeps exercising its two-party acts through
 * the one way they run on the main line (an agreement the other side accepts).
 */
import { GEN2_CLAUSES } from '@aivilization/content/countyTown2024G2';
import { townDefinitionReference } from '@aivilization/world';
import type { OpenSocietyManifest } from '../types';
import type { OpenSocietyRuntime } from '../runtime';

export function withAgreementsClause(manifest: OpenSocietyManifest): OpenSocietyManifest {
  const definition = manifest.townDefinition;
  if (definition === undefined) throw new Error('needs-a-definition');
  const townDefinition = {
    ...definition,
    gen2: { version: 'gen2-v1' as const, agreements: GEN2_CLAUSES.agreements! },
  };
  return {
    ...manifest,
    townDefinition,
    provenance: { ...manifest.provenance, townDefinition: townDefinitionReference(townDefinition) },
    enabledG2Features: ['agreements-v1'],
  };
}

/** The counterparty accepts the newest open agreement offered to them, in a turn of their own. */
export function acceptNewestOffer(runtime: OpenSocietyRuntime, actorId: string, requestId: string) {
  const agreements = runtime.state.agreements!;
  const offer = [...agreements.openAgreements]
    .reverse()
    .map((id) => agreements.agreements[id]!)
    .find((a) => a.counterpartyId === actorId);
  if (offer === undefined) throw new Error(`no-offer-for:${actorId}`);
  runtime.beginTurn(actorId);
  const result = runtime.invoke(actorId, {
    name: 'agreements.respond',
    arguments: { ref: offer.id, answer: 'accept' },
    requestId,
  });
  runtime.finishTurn(actorId, { summary: 'test' });
  return result;
}
