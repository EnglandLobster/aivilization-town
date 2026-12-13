/**
 * The `life-course-v2` world applier (Track P).
 *
 * A birth is the one population fact the projection must write: it adds a body with no money and
 * no goods (the family pays, the estate moves nothing), carrying the born-at anchor and the life
 * stage so later reads do not guess. A stage change and a retirement update only the fields the
 * projection already owns (`lifeStage`, `retiredAtMs`, `job`). Pregnancies, brain thresholds and
 * statutory guardianships are facts of aggregates this projection does not hold: replay validates
 * them and leaves the state untouched, exactly as the W1 applier treats fact-only families. The
 * worker's life-course ledger is their owner.
 */
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import type { LifeStage } from '@aivilization/society';
import type { WorldEvent } from '../events';
import { withAgentLaborCapacity } from '../mood';
import type { WorldAgentState, WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';
import { registerWorldEventApplier } from '../applierRegistry';
import { TOWN_PARTY } from '../agreementSettlement';

const DEFAULT_NEWBORN_PHYSIOLOGY = { energy: 100, satiety: 100, health: 100 } as const;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const projectStage = (stage: LifeStage): NonNullable<WorldAgentState['lifeStage']> => {
  if (stage === 'infant' || stage === 'child') return 'child';
  if (stage === 'adolescent') return 'teen';
  if (stage === 'adult') return 'adult';
  return 'elderly';
};

function requireAgent(projection: WorldProjection, residentId: string): WorldAgentState {
  const agent = projection.agents[residentId];
  if (agent === undefined) throw Error(`life-course-unknown-resident:${residentId}`);
  return agent;
}

function applyBirth(projection: WorldProjection, event: WorldEvent): WorldProjection {
  if (event.type !== 'ResidentBorn') return projection;
  const payload = event.payload;
  if (payload.change !== 'born') throw Error('life-course-birth-change');
  if (payload.at !== event.occurredAt) throw Error('life-course-birth-instant');
  const newborn = payload.newResident;
  if (newborn === undefined) throw Error('life-course-birth-missing-new-resident');
  if (newborn.residentId !== payload.residentId) throw Error('life-course-birth-resident-mismatch');
  if (!isName(newborn.displayName) || !isName(newborn.householdId))
    throw Error('life-course-birth-registration');
  if (payload.partnerIds?.length !== 2 || payload.partnerIds[0] === payload.partnerIds[1])
    throw Error('life-course-birth-partners');
  for (const partnerId of payload.partnerIds) requireAgent(projection, partnerId);
  if (projection.agents[payload.residentId] !== undefined)
    throw Error(`life-course-birth-resident-exists:${payload.residentId}`);
  for (const [field, value] of [
    ['locationId', newborn.locationId],
    ['residenceLocationId', newborn.residenceLocationId],
  ] as const)
    if (value !== undefined && value !== null && projection.locations[value] === undefined)
      throw Error(`life-course-birth-${field}:${value}`);
  if (
    newborn.inventory !== undefined &&
    Object.values(newborn.inventory).some((quantity) => quantity !== 0)
  )
    throw Error('life-course-birth-inventory-must-be-empty');
  const physiology = { ...(newborn.physiology ?? DEFAULT_NEWBORN_PHYSIOLOGY) };
  if (
    !Object.values(physiology).every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 100,
    )
  )
    throw Error('life-course-birth-physiology');
  const agent: WorldAgentState = {
    agentId: asAgentId(newborn.residentId),
    locationId: newborn.locationId == null ? null : asLocationId(newborn.locationId),
    ...(newborn.residenceLocationId === undefined
      ? {}
      : {
          residenceLocationId:
            newborn.residenceLocationId === null ? null : asLocationId(newborn.residenceLocationId),
        }),
    physiology,
    educationScore: 0,
    balance: 0,
    residentialTier: 1,
    job: null,
    inventory: {},
    lifeStage: projectStage(payload.stage ?? 'infant'),
    registeredAtMs: payload.at,
    // A resident-education-authority town requires every body to carry the qualification record it
    // was registered under; a newborn starts at level 0 under the town's current institution.
    ...(projection.educationAuthority === undefined
      ? {}
      : {
          educationLevel: 0 as const,
          qualificationOrigin: {
            source: 'registration-initial-qualification' as const,
            level: 0 as const,
            recordedAt: payload.at,
            institutionPolicyVersion: projection.educationAuthority.institution.policyVersion,
          },
        }),
    registration: {
      registrationId: `birth:${event.id}`,
      policyVersion: 'life-course-v2',
      creatorId: newborn.householdId,
      source: 'system',
      displayName: newborn.displayName,
      registeredAt: payload.at,
      provenance: 'post-bootstrap-command',
    },
  };
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, newborn.residentId, agent),
  };
}

export function applyLifeCourseProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'ResidentBorn':
      return applyBirth(projection, event);
    case 'ResidentLifeStageChanged': {
      const payload = event.payload;
      if (payload.change !== 'stage-changed' || payload.stage === undefined)
        throw Error('life-course-stage-change-invalid');
      if (payload.at !== event.occurredAt) throw Error('life-course-stage-instant');
      const agent = requireAgent(projection, payload.residentId);
      return {
        ...projection,
        agents: cowSet('agents', projection.agents, payload.residentId, {
          ...agent,
          lifeStage: projectStage(payload.stage),
        }),
      };
    }
    case 'ResidentReachedBrainThreshold': {
      const payload = event.payload;
      if (payload.change !== 'brain-threshold' || payload.profile !== 'light')
        throw Error('life-course-brain-threshold-invalid');
      requireAgent(projection, payload.residentId);
      return projection;
    }
    case 'ResidentRetired': {
      const payload = event.payload;
      if (payload.change !== 'retired' || !isName(payload.pensionScheduleId))
        throw Error('life-course-retirement-invalid');
      const agent = requireAgent(projection, payload.residentId);
      if (agent.retiredAtMs !== undefined)
        throw Error(`life-course-retirement-duplicate:${payload.residentId}`);
      return {
        ...projection,
        agents: cowSet('agents', projection.agents, payload.residentId, {
          ...agent,
          job: null,
          retiredAtMs: payload.at,
          lifeStage: 'elderly',
        }),
      };
    }
    case 'GuardianshipEstablished': {
      const payload = event.payload;
      if (payload.change !== 'guardianship-established') throw Error('life-course-guardianship');
      const guardianId = payload.guardianId;
      const wardId = payload.wardId ?? payload.residentId;
      if (!isName(guardianId) || !isName(wardId) || guardianId === wardId)
        throw Error('life-course-guardianship-party');
      if (
        payload.succeeds !== undefined &&
        (!isName(payload.succeeds) || payload.succeeds === guardianId)
      )
        throw Error('life-course-guardianship-succession');
      // The town (`public`) takes over a ward with no family: it has no body to require.
      if (guardianId !== TOWN_PARTY) requireAgent(projection, guardianId);
      requireAgent(projection, wardId);
      return projection;
    }
    case 'GuardianshipCustodyRecorded': {
      const payload = event.payload;
      if (payload.at !== event.occurredAt) throw Error('life-course-custody-instant');
      if (!Number.isFinite(payload.amount) || payload.amount < 0)
        throw Error('life-course-custody-amount');
      if (!isName(payload.sourceEventId)) throw Error('life-course-custody-source');
      if (payload.source !== 'statutory') throw Error('life-course-custody-source-kind');
      requireAgent(projection, payload.guardianId);
      requireAgent(projection, payload.wardId);
      return projection;
    }
    case 'ResidentLaborCapacityChanged': {
      const payload = event.payload;
      if (payload.at !== event.occurredAt) throw Error('life-course-labor-capacity-instant');
      if (!Number.isFinite(payload.multiplier) || payload.multiplier <= 0 || payload.multiplier > 1)
        throw Error('life-course-labor-capacity-multiplier');
      const agent = requireAgent(projection, payload.residentId);
      return {
        ...projection,
        agents: cowSet(
          'agents',
          projection.agents,
          payload.residentId,
          withAgentLaborCapacity(agent, payload.multiplier),
        ),
      };
    }
    case 'PregnancyStarted': {
      const payload = event.payload;
      if (payload.at !== event.occurredAt) throw Error('life-course-pregnancy-instant');
      if (payload.partnerIds.length !== 2 || payload.partnerIds[0] === payload.partnerIds[1])
        throw Error('life-course-pregnancy-partners');
      if (!Number.isFinite(payload.dueAt) || payload.dueAt <= payload.at)
        throw Error('life-course-pregnancy-window');
      if (!Number.isFinite(payload.dailyCost) || payload.dailyCost < 0)
        throw Error('life-course-pregnancy-cost');
      for (const partnerId of payload.partnerIds) requireAgent(projection, partnerId);
      return projection;
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyLifeCourseProjectionEvent);
