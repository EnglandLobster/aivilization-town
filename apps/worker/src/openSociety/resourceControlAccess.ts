import type { ConstructionProject } from '@aivilization/premises';
import { enterpriseController } from '@aivilization/enterprise';
import type { Controller, ResourcePrincipal } from '@aivilization/authority';
import { collectiveOperable } from '@aivilization/collaboration';
import type { OpenSocietyState } from './types';
/** Application bridge; control primitives know neither the resident registry nor collective membership. */
export function controllerAvailable(s: OpenSocietyState, c: Controller) {
  return c.kind === 'resident'
    ? Object.hasOwn(s.world.agents, c.id)
    : !!s.collectives?.charters[c.id] && collectiveOperable(s.collectives.charters[c.id]!);
}
export function controllerVisibleTo(s: OpenSocietyState, c: Controller, actor: string) {
  if (c.kind === 'resident') return c.id === actor;
  const charter = s.collectives?.charters[c.id];
  return charter?.status === 'active' && charter.members.includes(actor);
}
