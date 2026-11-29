import { projectResidentVitality, RESIDENT_DEATH_HEALTH_TOLERANCE } from '@aivilization/society';
import type { WorldCommandPolicies } from '@aivilization/world';
import { residentIdentity } from './residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/**
 * resident-vitality-v1 in the resident's context: the public body rules, the rates of what the
 * body is doing now and, when health is falling, when it reaches 0 at those rates. Facts only; no
 * advice. Also the deaths among the people the resident's background says they know (at most 6).
 */
export function residentVitalityContext(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  policies: WorldCommandPolicies,
) {
  const w = state.world,
    policy = w.residentVitality?.policy,
    agent = w.agents[actorId];
  if (!policy || !agent) return undefined;
  const decay = policies.calendar?.physiologicalDecay ?? { energyPerHour: 0, satietyPerHour: 0 };
  const deprivation = policies.sleepDeprivation;
  const illness = policies.stochasticIllness;
  const restId = w.residentRest?.activeByActor[actorId];
  const rest = restId ? w.residentRest.sessions[restId] : undefined;
  const laborId = w.residentLabor?.process.activeByActor[actorId];
  const labor = laborId ? w.residentLabor.process.sessions[laborId] : undefined;
  const publicId = w.publicLabor?.process.activeByActor[actorId];
  const publicWork = publicId ? w.publicLabor.process.sessions[publicId]!.terms : undefined;
  const effort = labor ?? publicWork;
  const energyPerHour =
    (rest ? rest.energyPerSecond * 3600 : 0) -
    decay.energyPerHour -
    (effort?.energyCostPerHour ?? 0);
  const satietyPerHour = -decay.satietyPerHour - (effort?.satietyCostPerHour ?? 0);
  const rules = {
    hungerHealthPerHourAtSatiety0: policy.hungerHealthPerHour,
    exhaustionBelowEnergy: deprivation?.energyThreshold ?? 0,
    exhaustionHealthPerHour: (deprivation?.healthDecayPerSecond ?? 0) * 3600,
    illnessChancePercentPerHour: illness?.illnessProbabilityPercentPerHour ?? 0,
    illnessHealthLoss: illness?.healthDamage ?? 0,
    paidWorkProductionConstructionNeedHealthAtLeast: policy.workMinimumHealth,
    deathAtHealth: 0,
    atDeath:
      'open dealings close by rule, debts are paid from what you leave, the rest passes to the public (cash to the treasury, goods to a public stock, your stocks and buildings to public control)',
  };
  const projection = projectResidentVitality(agent.physiology, w.clock.now, {
    satietyPerHour,
    energyPerHour,
    exhaustionEnergyThreshold: rules.exhaustionBelowEnergy,
    exhaustionHealthPerHour: rules.exhaustionHealthPerHour,
    hungerHealthPerHour: policy.hungerHealthPerHour,
  });
  const known = (residentIdentity(state, manifest, actorId)?.acquaintances ?? [])
    .flatMap((id) => {
      const died = state.residents[id]?.deceased;
      return died
        ? [
            {
              id,
              name: residentIdentity(state, manifest, id)?.displayName ?? id,
              ...died,
            },
          ]
        : [];
    })
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  return {
    policyVersion: policy.version,
    rules,
    body: { ...agent.physiology },
    ratesNow: {
      satietyPerHour,
      energyPerHour,
      healthLossPerHour: projection.healthLossPerHour,
      counted: 'passive time, sleep and paid work in progress',
    },
    ...(projection.healthZeroAt === undefined ? {} : { healthReaches0At: projection.healthZeroAt }),
    ...(projection.satietyZeroAt === undefined
      ? {}
      : { satietyReaches0At: projection.satietyZeroAt }),
    ...(projection.exhaustionAt === undefined
      ? {}
      : { energyFallsBelowExhaustionAt: projection.exhaustionAt }),
    ...(agent.physiology.health > RESIDENT_DEATH_HEALTH_TOLERANCE &&
    agent.physiology.health < policy.workMinimumHealth
      ? { unableToWork: true }
      : {}),
    ...(known.length ? { knownPeopleWhoDied: known.slice(0, 6) } : {}),
    note: 'Physical rules of this town. Times are simulated milliseconds at the current rates; illness is a chance per hour and is not in them. Nobody hands out free food.',
  };
}
