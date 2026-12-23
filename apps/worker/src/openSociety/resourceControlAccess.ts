import type { Controller } from '@aivilization/authority';
import type { OpenSocietyState } from './types';
/** Application bridge; control primitives do not know the resident registry. */
export const controllerAvailable = (s: OpenSocietyState, c: Controller) =>
  c.kind === 'resident' && Object.hasOwn(s.world.agents, c.id);
export const controllerVisibleTo = (c: Controller, actor: string) =>
  c.kind === 'resident' && c.id === actor;
