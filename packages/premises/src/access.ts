import { personallyControls } from '@aivilization/authority';
import type { PremisesBuilding } from './model';
export function mayEnterPremises(b: PremisesBuilding, actorId: string) {
  return (
    b.status === 'operational' &&
    b.condition > 0 &&
    (b.access.entry === 'public' ||
      personallyControls(b, actorId) ||
      b.access.visitors.includes(actorId) ||
      b.access.operators.includes(actorId) ||
      b.access.residents.includes(actorId) ||
      admitsAnyResident(b))
  );
}
export function mayOperatePremises(b: PremisesBuilding, actorId: string) {
  return (
    b.status === 'operational' &&
    b.condition > 0 &&
    (personallyControls(b, actorId) || b.access.operators.includes(actorId))
  );
}
export function mayResideInPremises(b: PremisesBuilding, actorId: string) {
  return (
    b.status === 'operational' &&
    b.condition > 0 &&
    b.blueprint.primaryUse === 'residence' &&
    (b.access.residence === 'open' ||
      personallyControls(b, actorId) ||
      b.access.residents.includes(actorId))
  );
}
/**
 * A usable home whose controller has opened residence to anyone (premises-open-residence-v1): a
 * free slot here needs nobody's consent and no payment, so a newcomer can take it.
 */
export function admitsAnyResident(b: PremisesBuilding) {
  return (
    b.access.residence === 'open' &&
    b.status === 'operational' &&
    b.condition > 0 &&
    b.blueprint.primaryUse === 'residence'
  );
}
