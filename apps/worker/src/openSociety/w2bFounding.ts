import { type TownDefinition, type WorldProjection } from '@aivilization/world';
import { openingContactsState } from './contacts/contactsState';
import { withOpeningTies } from './contacts/relations';
import { foundingAgreementsState } from './gen2/openingObligations';
import type { OpenSocietyManifest } from './types';
import type { OpenSocietyW2bState } from './w2bStateAppliers';

type OpeningRelation = { readonly a: string; readonly b: string; readonly employerId: string };

/** The information-side state of a town that enabled a W2b information feature, else undefined. */
export function initialW2bState(manifest: OpenSocietyManifest): OpenSocietyW2bState | undefined {
  const w2b = manifest.townDefinition?.w2b;
  if (w2b === undefined) return undefined;
  const info = w2b.information;
  const hasState =
    info?.['contact-book-v1'] !== undefined ||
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
  // Family in another town: a letter reaches them.
  const { people = [], parentsOf = {} } = manifest.townDefinition?.civ?.migration?.relatives ?? {};
  for (const { id, parentIds = [] } of people)
    for (const own of residents)
      if (
        parentIds.includes(own) ||
        parentsOf[own]?.some((one) => [id, ...parentIds].includes(one))
      )
        relations.push({
          ownerId: own,
          contactId: id,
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
