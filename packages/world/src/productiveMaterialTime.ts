import { advanceProductivePhysiology, PRODUCTIVE_PHYSIOLOGY_VERSION } from '@aivilization/society';
import {
  settleResidentMaterialEvent,
  materialWorkstationAvailable,
  materialSessionReserved,
} from './residentMaterials';
import { mayStoreWorldPremises } from './premisesAccess';
import type { WorldProjection } from './projection';
import type { WorldCommandPolicies } from './agentActions';
import type { WorldEvent } from './events';
import type { MaterialProduction } from '@aivilization/materials';
import { createEventEnvelope, registerTableIndex, RefusedError } from '@aivilization/sim-core';

/**
 * Jobs by the actor holding their session, in table order, per productions table. A committed
 * table is never changed, and a commit draft that writes one in place evicts its index
 * (`registerTableIndex`), so an index stays valid; every resident is asked at every cadence.
 */
const jobsBySessionActor = registerTableIndex(
  new WeakMap<object, ReadonlyMap<string, readonly MaterialProduction[]>>(),
);
function sessionJobs(
  productions: Readonly<Record<string, MaterialProduction>>,
  actorId: string,
): readonly MaterialProduction[] {
  let index = jobsBySessionActor.get(productions);
  if (index === undefined) {
    const built = new Map<string, MaterialProduction[]>();
    for (const job of Object.values(productions)) {
      const holder = job.session?.actorId;
      if (holder === undefined) continue;
      const jobs = built.get(holder);
      if (jobs) jobs.push(job);
      else built.set(holder, [job]);
    }
    jobsBySessionActor.set(productions, (index = built));
  }
  return index.get(actorId) ?? [];
}

/** Material/body application composition. The same actual interval drives output and later payroll. */
export function settleProductiveMaterialInterval(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly from: number;
  readonly until: number;
  readonly policies: Pick<WorldCommandPolicies, 'calendar' | 'sleepDeprivation'>;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent[] {
  const w = input.projection,
    s = w.materials;
  if (!w.productiveEmployment || !s) return [];
  const jobs = sessionJobs(s.productions, input.actorId);
  if (jobs.length > 1) throw Error('multiple-material-body-reservations');
  const job = jobs[0],
    session = job?.session;
  if (!job || !session) return [];
  const actor = w.agents[input.actorId],
    stock = s.stocks[job.stockId];
  if (!actor || !stock || session.settledAt !== input.from || session.until < input.until)
    throw Error('productive-material-time-mismatch');
  const at = { ...w, clock: { ...w.clock, now: input.until } };
  const eligible =
    actor.locationId === stock.locationId &&
    !w.transitByAgent?.[input.actorId] &&
    materialSessionReserved(w, job) &&
    materialWorkstationAvailable(at, job.id, input.actorId, stock.locationId);
  const physicalInput = {
    previous: actor.physiology,
    elapsedMs: input.until - input.from,
    workLimitMs: eligible
      ? Math.min(input.until - input.from, job.quantity * job.recipe.workMs - job.progressMs)
      : 0,
    decay: input.policies.calendar?.physiologicalDecay ?? { energyPerHour: 0, satietyPerHour: 0 },
    effort: {
      energyCostPerHour: (job.recipe.energyCost * 3600000) / job.recipe.workMs,
      satietyCostPerHour: (job.recipe.satietyCost * 3600000) / job.recipe.workMs,
    },
    ...(input.policies.sleepDeprivation ? { deprivation: input.policies.sleepDeprivation } : {}),
  };
  const physical = advanceProductivePhysiology(physicalInput);
  const exhausted =
    physical.workedMs < input.until - input.from ||
    advanceProductivePhysiology({
      ...physicalInput,
      previous: physical.next,
      elapsedMs: 1,
      workLimitMs: 1,
    }).workedMs === 0;
  const d = settleResidentMaterialEvent({
    projection: at,
    actorId: 'system',
    productionId: job.id,
    simulationId: input.simulationId,
    // Receipt IDs have a stricter domain alphabet than command IDs. The durable world
    // sequence is unique within this simulation and cannot be chosen by a resident.
    requestId: `productive-body-${input.nextSequence}`,
    nextSequence: input.nextSequence,
    authorization: {
      authorize: () => undefined,
      controlAvailable: () => false,
      hasExternalObligation: () => false,
      mayStoreAt: (a, l) => mayStoreWorldPremises(at, a, l),
    },
    elapsedBody: {
      policyVersion: PRODUCTIVE_PHYSIOLOGY_VERSION,
      productionId: job.id,
      actorId: input.actorId,
      from: input.from,
      until: input.until,
      workedMs: physical.workedMs,
      ...(exhausted ? { endedAt: input.from + physical.workedMs } : {}),
      lowEnergyMs: physical.lowEnergyMs,
      previous: actor.physiology,
      next: physical.next,
    },
  });
  if (!d.accepted) throw new RefusedError(d.reason);
  const emitsHealth = physical.next.health !== actor.physiology.health;
  if (!emitsHealth) return [...d.events];
  const out: WorldEvent[] = [];
  for (const event of d.events) {
    if (event.type === 'ResidentMaterialsCommitted' && event.payload.elapsedBody) {
      const body = event.payload.elapsedBody;
      out.push({
        ...event,
        payload: { ...event.payload, physiologyEventEmitted: true as const },
      });
      out.push(
        createEventEnvelope({
          id: `${event.id}:physiology`,
          simulationId: input.simulationId,
          sequence: event.sequence + 1,
          occurredAt: input.until,
          type: 'PhysiologyChanged',
          payload: {
            agentId: actor.agentId,
            previous: {
              energy: body.next.energy,
              satiety: body.next.satiety,
              health: body.previous.health,
            },
            next: { ...body.next },
            reason: 'productive-labor-fatigue',
          },
        }),
      );
    } else {
      out.push(event);
    }
  }
  return out;
}
