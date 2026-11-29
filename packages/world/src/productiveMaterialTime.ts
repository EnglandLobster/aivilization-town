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

/**
 * Jobs by the actor holding their session, in table order, per productions table. Tables are never
 * changed in place, so a table's index stays valid; every resident is asked at every cadence.
 */
const jobsBySessionActor = new WeakMap<
  object,
  ReadonlyMap<string, readonly MaterialProduction[]>
>();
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
  // Receipt IDs have a stricter domain alphabet than command IDs and no resident can choose this
  // one. The sequence alone is not unique: an open-society advance may record its per-cadence
  // events as fewer events, so a later advance reuses sequences and the settlement was refused.
  // Only then the interval end is added: sequences differ within one advance and an interval end
  // is later than any earlier advance's, so the pair is unique. Receipts that never collided keep
  // the ID they always had.
  const bySequence = `productive-body-${input.nextSequence}`;
  const d = settleResidentMaterialEvent({
    projection: at,
    actorId: 'system',
    productionId: job.id,
    simulationId: input.simulationId,
    requestId: s.receipts[bySequence]
      ? `productive-body-${input.until}-${input.nextSequence}`
      : bySequence,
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
  if (!d.accepted) throw Error(d.reason);
  return [...d.events];
}
