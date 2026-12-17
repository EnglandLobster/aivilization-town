/**
 * Worker-side fold for `activity-v1`: world events become life-event occasions in the activity
 * state; the pure domain reducer in `@aivilization/society` owns every activity and invitation
 * transition. The fold is deterministic from committed world events and the household registry,
 * so a full replay and a snapshot restore derive the same occasions.
 */
import {
  applyActivityEvent,
  type ActivityOccasion,
  type ActivityState,
} from '@aivilization/society';
import type { HouseholdRegistryState } from '../household/householdTypes';
import type { WorldEvent, WorldProjection } from '@aivilization/world';

export { emptyActivityState } from '@aivilization/society';
export type { ActivityState } from '@aivilization/society';

const isAdultAgent = (world: WorldProjection, id: string): boolean => {
  const agent = world.agents[id];
  return agent !== undefined && agent.lifeStage !== 'child' && agent.lifeStage !== 'teen';
};

function householdAdults(
  households: HouseholdRegistryState | undefined,
  world: WorldProjection,
  residentId: string,
): string[] {
  if (households === undefined) return [];
  const ids = new Set<string>();
  for (const partnership of Object.values(households.partnerships))
    if (partnership.status === 'active' && partnership.memberIds.includes(residentId))
      for (const id of partnership.memberIds) ids.add(id);
  for (const kin of Object.values(households.kin))
    if (kin.status === 'active' && kin.memberIds.includes(residentId))
      for (const id of kin.memberIds) ids.add(id);
  return [...ids]
    .filter((id) => id !== residentId && isAdultAgent(world, id))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function addOccasion(state: ActivityState, occasion: ActivityOccasion): ActivityState {
  if (state.occasions[occasion.id] !== undefined) return state;
  return applyActivityEvent(state, { type: 'ActivityOccasionRecorded', occasion });
}

function occasionForHosts(input: {
  readonly state: ActivityState;
  readonly id: string;
  readonly kind: string;
  readonly hostIds: readonly string[];
  readonly sourceRef: string;
  readonly at: number;
  readonly label: string;
}): ActivityState {
  const hostIds = [...new Set(input.hostIds)].sort((a, b) => a.localeCompare(b, 'en'));
  if (hostIds.length === 0) return input.state;
  return addOccasion(input.state, {
    id: input.id,
    kind: input.kind,
    hostIds,
    sourceRef: input.sourceRef,
    at: input.at,
    label: input.label,
  });
}

/**
 * Folds the life occasions carried by committed world events into the activity state. Only events
 * after the town's records begin produce an occasion; old towns without the clause keep no
 * activity state and are untouched.
 */
export function foldActivityWorldEvents(
  state: ActivityState,
  worldEvents: readonly WorldEvent[] | undefined,
  world: WorldProjection,
  households: HouseholdRegistryState | undefined,
): ActivityState {
  if (worldEvents === undefined || worldEvents.length === 0) return state;
  let next = state;
  for (const event of worldEvents) {
    switch (event.type) {
      case 'ResidentBorn': {
        const p = event.payload;
        const birthId = p.birthId ?? event.id;
        const hostIds = [
          ...(p.partnerIds ?? []),
          ...(p.guardianId === undefined ? [] : [p.guardianId]),
        ].filter((id) => isAdultAgent(world, id));
        next = occasionForHosts({
          state: next,
          id: `occ:full-month:${birthId}`,
          kind: 'full-month',
          hostIds,
          sourceRef: birthId,
          at: p.at,
          label: '孩子出生满月',
        });
        break;
      }
      case 'ResidentLifeStageChanged': {
        const p = event.payload;
        if (p.stage !== 'child' && p.stage !== 'adolescent') break;
        const hostIds = householdAdults(households, world, p.residentId);
        next = occasionForHosts({
          state: next,
          id: `occ:school:${event.id}`,
          kind: 'school',
          hostIds,
          sourceRef: p.residentId,
          at: p.at,
          label: '孩子升学',
        });
        break;
      }
      case 'EducationLevelChanged': {
        const p = event.payload;
        const hostIds = householdAdults(households, world, p.agentId);
        next = occasionForHosts({
          state: next,
          id: `occ:school:${event.id}`,
          kind: 'school',
          hostIds,
          sourceRef: p.agentId,
          at: event.occurredAt,
          label: '孩子升学',
        });
        break;
      }
      case 'AgentResidenceChanged': {
        const p = event.payload;
        if (p.reason !== 'agent-choice') break;
        next = occasionForHosts({
          state: next,
          id: `occ:move:${event.id}`,
          kind: 'move',
          hostIds: [p.agentId],
          sourceRef: p.agentId,
          at: event.occurredAt,
          label: '搬了新家',
        });
        break;
      }
      case 'AgentDied': {
        const p = event.payload;
        const hostIds = householdAdults(households, world, p.agentId).filter(
          (id) => id !== p.agentId && world.agents[id] !== undefined,
        );
        next = occasionForHosts({
          state: next,
          id: `occ:funeral:${event.id}`,
          kind: 'funeral',
          hostIds,
          sourceRef: p.agentId,
          at: p.diedAt,
          label: '老人过世',
        });
        break;
      }
      default:
        break;
    }
  }
  return next;
}
