import { prepareResidentDepartureActivities } from './residentDepartureActivity';
import { decideLeaveEnterprise } from '@aivilization/enterprise';
import {
  asAgentId,
  createEventEnvelope,
  RefusedError,
  reasonOfError,
  type RefusalReason,
} from '@aivilization/sim-core';
import { applyWorldEvent, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import {
  prepareResidentExitCapture,
  type ResidentPopulationDeparture,
} from './residentExitCapture';
import { stopUnavailableResidentLabor } from './residentLabor';
import { stopUnavailableProductiveWork } from './productiveEmploymentLifecycle';
import { publicLaborCommit } from './publicLabor';
import { stopPublicLabor } from '@aivilization/society';

/** Every firm they work for loses them, as when they give notice. */
export function jobsLeftByGoing(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
}): readonly WorldEvent[] {
  const { projection, simulationId, requestId, nextSequence } = input;
  const id = asAgentId(input.residentId);
  let w = projection;
  return Object.values(projection.enterprises)
    .filter((e) => e.employeeAgentIds.includes(id))
    .sort((a, b) => (a.enterpriseId < b.enterpriseId ? -1 : 1))
    .map((enterprise, index) => {
      const decision = decideLeaveEnterprise({ enterprise, agentId: id });
      if (decision.status === 'rejected') throw new RefusedError(decision.reason);
      const left = createEventEnvelope({
        id: `${requestId}:employment:${index}`,
        simulationId,
        sequence: nextSequence + index,
        occurredAt: w.clock.now,
        type: 'EnterpriseEmployeeLeft' as const,
        payload: {
          enterpriseId: enterprise.enterpriseId,
          agentId: id,
          occupationName: w.agents[id]!.job ?? enterprise.occupationName,
          previousJob: w.agents[id]!.job,
        },
      });
      w = applyWorldEvent(w, left);
      return left;
    });
}

/** Candidate atomic batch only. The caller owns the actual population decision and must
 * append every event in one journal transaction. This is not natural-population activation. */
export function prepareResidentEmploymentDeparture(input: {
  readonly projection: WorldProjection;
  readonly departure: ResidentPopulationDeparture;
}):
  | { readonly accepted: true; readonly events: readonly WorldEvent[] }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  try {
    const d = input.departure,
      id = d.payload.agentId;
    let w = input.projection;
    const at = d.type === 'AgentDied' ? d.payload.diedAt : d.payload.emigratedAt;
    if (at !== w.clock.now || d.occurredAt !== at || d.payload.exitPreservation)
      throw Error('employment-departure-current-unprepared-source-required');
    const laborId = w.residentLabor?.process.activeByActor[id];
    if (laborId && w.residentLabor!.process.sessions[laborId]!.settledAt !== at)
      throw Error('employment-departure-needs-settled-labor-boundary');
    const initialCapture = prepareResidentExitCapture(w, d);
    if (!initialCapture.accepted) return initialCapture;
    const events: WorldEvent[] = [];
    const append = (batch: readonly WorldEvent[]) => {
      for (const event of batch) {
        w = applyWorldEvent(w, event);
        events.push(event);
      }
    };
    append(
      jobsLeftByGoing({
        projection: w,
        simulationId: d.simulationId,
        requestId: d.id,
        nextSequence: d.sequence,
        residentId: id,
      }),
    );
    const context = () => ({
      projection: w,
      onlyActorId: String(id),
      at,
      simulationId: d.simulationId,
      requestId: `${d.id}:stop:${events.length}`,
      nextSequence: d.sequence + events.length,
    });
    append(stopUnavailableProductiveWork(context()));
    append(stopUnavailableResidentLabor(context()));
    const publicWorkId = w.publicLabor?.process.activeByActor[id];
    if (publicWorkId) {
      const s = w.publicLabor!.process.sessions[publicWorkId]!;
      const stopped = stopPublicLabor({
        state: w.publicLabor!.process,
        id: publicWorkId,
        actorId: 'system',
        expectedRevision: s.revision,
        at,
        reason: 'physical-unavailable',
      });
      if (!stopped.accepted) throw new RefusedError(stopped.reason);
      append([
        publicLaborCommit({
          projection: w,
          actorId: 'system',
          at,
          events: stopped.events,
          simulationId: d.simulationId,
          requestId: `${d.id}:public-labor:${events.length}`,
          nextSequence: d.sequence + events.length,
        }),
      ]);
    }
    append(
      prepareResidentDepartureActivities({
        projection: w,
        departure: d,
        nextSequence: d.sequence + events.length,
      }),
    );
    // Unsupported body participation must be integrated explicitly, never erased by capture. A
    // death ends the journey and the activity time with the body (departure removes both); its
    // sessions are checked one by one here and above.
    const died = d.type === 'AgentDied';
    if (
      (!died && w.transitByAgent?.[id]) ||
      w.residentRest?.activeByActor[id] ||
      w.residentStudy?.process.activeByActor[id] ||
      w.residentLabor?.process.activeByActor[id] ||
      w.publicLabor?.process.activeByActor[id] ||
      (!died && (w.activityTimeByAgent[id]?.availableAt ?? 0) > at) ||
      Object.values(w.materials?.productions ?? {}).some((j) => j.session?.actorId === id) ||
      Object.values(w.premises?.projects ?? {}).some((j) => j.session?.actorId === id)
    )
      throw Error('employment-departure-other-active-participation-unresolved');
    const terminal = { ...d, sequence: d.sequence + events.length };
    const capture = prepareResidentExitCapture(w, terminal);
    if (!capture.accepted) return capture;
    const preserved: ResidentPopulationDeparture =
      terminal.type === 'AgentDied'
        ? { ...terminal, payload: { ...terminal.payload, exitPreservation: capture.capture } }
        : { ...terminal, payload: { ...terminal.payload, exitPreservation: capture.capture } };
    append([preserved]);
    return { accepted: true, events };
  } catch (error) {
    return {
      accepted: false,
      reason: reasonOfError(error),
    };
  }
}
