/**
 * What a W2b town's founding writes besides its manifest (W2b integration).
 *
 * World side: the regenerating stock's opening ledger from the definition's natural-stock binding,
 * as the projection's optional W2b sidecar, so the first harvest or settlement reads a real stock.
 * Worker side: the information-side state (`state.w2b`) with the opening contact book: everyone's
 * founding household as `family`, the definition's opening relations (colleagues of the same
 * employer, newcomers excluded) as `opening-relation`, and whoever works for, owes or rents from
 * whom at the opening. A town without these clauses gets neither,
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
import { withOpeningTies } from './contacts/relations';
import { foundingAgreementsState } from './gen2/openingObligations';
import type { OpenSocietyManifest } from './types';
import type { OpenSocietyW2bState } from './w2bStateAppliers';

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
  const w2b = manifest.townDefinition?.w2b;
  if (w2b === undefined) return undefined;
  const info = w2b.information;
  const hasState =
    w2b.insurance !== undefined ||
    info?.['scoped-visibility-v1'] !== undefined ||
    info?.['contact-book-v1'] !== undefined ||
    info?.['introductions-v1'] !== undefined ||
    info?.['place-notices-v1'] !== undefined ||
    info?.['encounter-recall-v1'] !== undefined;
  if (!hasState) return undefined;
  if (info?.['contact-book-v1'] === undefined) return { families: {} };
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
  const contacts = withOpeningTies(
    openingContactsState(relations),
    manifest.initialWorld,
    foundingAgreementsState(manifest.townDefinition),
  );
  return { families: { contacts } };
}
