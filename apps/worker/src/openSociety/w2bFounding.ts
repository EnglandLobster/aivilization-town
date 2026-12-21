/**
 * What a W2b town's founding writes besides its manifest (W2b integration).
 *
 * World side: the regenerating stock's opening ledger from the definition's natural-stock binding,
 * as the projection's optional W2b sidecar, so the first harvest or settlement reads a real stock.
 * Worker side: the information-side state (`state.w2b`) with the opening contact book: everyone's
 * founding household as `family`, and the definition's opening relations (colleagues of the same
 * employer, newcomers excluded) as `opening-relation`. A town without these clauses gets neither,
 * so its bytes do not move.
 */
import { EMPTY_METERED_ACCESS_LEDGER, openNaturalStockLedger } from '@aivilization/premises';
import {
  readW2bProjection,
  writeW2bProjection,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { openingContactsState } from './contacts/contactsState';
import type { OpenSocietyManifest } from './types';
import type { OpenSocietyW2bState } from './w2bStateAppliers';
import { enabledW2bFeaturesOf } from './manifestFeatures';

export function foundW2bWorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const natural = definition.w2b?.naturalStock;
  if (definition.w2b?.regeneratingStock === undefined || natural === undefined) return world;
  const sidecar = readW2bProjection(world) ?? {};
  return writeW2bProjection(world, {
    ...sidecar,
    commons: {
      stock: openNaturalStockLedger(natural),
      access: EMPTY_METERED_ACCESS_LEDGER,
      surveys: {},
    },
  });
}

type OpeningRelation = { readonly a: string; readonly b: string; readonly employerId: string };

/** The information-side state of a town that enabled a W2b information feature, else undefined. */
export function initialW2bState(manifest: OpenSocietyManifest): OpenSocietyW2bState | undefined {
  const enabled = enabledW2bFeaturesOf(manifest);
  const stateKeys = [
    'scoped-visibility-v1',
    'contact-book-v1',
    'introductions-v1',
    'place-notices-v1',
    'encounter-recall-v1',
    'outside-insurance-v1',
  ];
  if (!enabled.some((key) => stateKeys.includes(key))) return undefined;
  if (!enabled.includes('contact-book-v1')) return { families: {} };
  const at = manifest.initialWorld.clock.now;
  const residents = new Set(manifest.residents.map((resident) => resident.id));
  const relations: Parameters<typeof openingContactsState>[0][number][] = [];
  for (const resident of manifest.residents)
    for (const other of resident.acquaintances ?? [])
      if (other !== resident.id && residents.has(other))
        relations.push({
          ownerId: resident.id,
          contactId: other,
          source: 'family',
          sourceFactId: 'opening:household',
          at,
        });
  const clause = manifest.townDefinition?.w2b?.information?.['contact-book-v1'] as
    | { readonly openingRelations?: readonly OpeningRelation[] }
    | undefined;
  for (const relation of clause?.openingRelations ?? []) {
    if (!residents.has(relation.a) || !residents.has(relation.b)) continue;
    for (const [ownerId, contactId] of [
      [relation.a, relation.b],
      [relation.b, relation.a],
    ] as const)
      relations.push({
        ownerId,
        contactId,
        source: 'opening-relation',
        sourceFactId: `opening:employer:${relation.employerId}`,
        at,
      });
  }
  return { families: { contacts: openingContactsState(relations) } };
}
