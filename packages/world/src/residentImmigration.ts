import { asAgentId, asLocationId, createEventEnvelope } from '@aivilization/sim-core';
import {
  assertResidentImmigrationPolicy,
  decideResidentArrivals,
  residentImmigrationPolicyWithLimits,
  recognizeInitialQualification,
  type DwellingVacancy,
  type EducationLevel,
  type PhysiologicalState,
  type QualificationOrigin,
  type ResidentArrivalDecision,
  type ResidentImmigrationPolicy,
} from '@aivilization/society';
import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { tradeFactsEqual } from '@aivilization/commerce';
import { admitsAnyResident } from '@aivilization/premises';
import type { WorldEvent } from './events';
import type { ResidentImmigrationLimitsRevision } from './publicOffices';
import { resolveAgentResidenceLocationId, type WorldProjection } from './projection';

/** World side of resident-immigration-v1 (rule and limits: `decideResidentArrivals`). */
export type ResidentImmigrationState = {
  readonly policy: ResidentImmigrationPolicy;
  /** The latest evaluated boundary; the enabling time until the first evaluation. */
  readonly evaluatedAt: number;
  /** Residences of the latest evaluation's arrivals that have not yet arrived, in order. */
  readonly pending: readonly string[];
  /** The latest evaluation, for anyone who wants to read the public rule's facts. */
  readonly last?: Omit<ResidentArrivalDecision, 'placements'> & { readonly at: number };
  /** public-offices-v1 `set-immigration`: limits set by a public decision; absent: the founding ones. */
  readonly limits?: ResidentImmigrationLimitsRevision;
};
export type ResidentArrivalsEvaluatedPayload = {
  readonly policyVersion: ResidentImmigrationPolicy['version'];
  readonly at: number;
  readonly decision: ResidentArrivalDecision;
};
export type ResidentArrivedPayload = {
  readonly policyVersion: ResidentImmigrationPolicy['version'];
  readonly agentId: string;
  readonly initialState: {
    /** A newcomer arrives at the home they occupy. */
    readonly locationId: string;
    readonly residenceLocationId: string;
    readonly physiology: PhysiologicalState;
    readonly educationScore: number;
    readonly educationLevel?: EducationLevel;
    readonly qualificationOrigin?: QualificationOrigin;
    readonly balance: number;
    readonly residentialTier: number;
    readonly job: null;
    readonly inventory: Readonly<Record<string, number>>;
  };
  /** Starting cash from outside the town: new money in circulation. Absent for no cash. */
  readonly inflow?: AccountingTransaction;
};
type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

export function enableResidentImmigrationEvent(
  input: Context & { readonly policy: ResidentImmigrationPolicy },
): WorldEvent {
  if (input.projection.residentImmigration) throw Error('resident-immigration-already-enabled');
  assertResidentImmigrationPolicy(input.policy);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'ResidentImmigrationEnabled' as const,
    payload: { policy: structuredClone(input.policy) },
  });
}

/** The next boundary at which arrivals are evaluated; undefined when immigration is off. */
export function nextResidentImmigrationBoundary(w: WorldProjection): number | undefined {
  const s = w.residentImmigration;
  return s && s.evaluatedAt + s.policy.intervalMs;
}

/**
 * Dwellings a newcomer can occupy now: residential places a person may take without anyone's
 * consent or payment. Those are places with no building and, under premises-open-residence-v1,
 * usable residence buildings whose controller has opened residence to anyone; a building that
 * names its residents is not one (nobody can name a person who is not yet in town). Each counts
 * capacity minus the larger of its registered residents and the bodies present or travelling
 * there. One pass over residents, transits, buildings and places.
 */
export function residentDwellingVacancies(w: WorldProjection): DwellingVacancy[] {
  const registered = new Map<string, number>();
  const present = new Map<string, number>();
  const bump = (m: Map<string, number>, id: string | null) => {
    if (id !== null) m.set(id, (m.get(id) ?? 0) + 1);
  };
  for (const agent of Object.values(w.agents)) {
    bump(registered, resolveAgentResidenceLocationId(w, agent));
    bump(present, agent.locationId);
  }
  for (const transit of Object.values(w.transitByAgent ?? {})) bump(present, transit.toLocationId);
  const buildings = new Map(
    Object.values(w.premises?.buildings ?? {}).map((b) => [b.locationId, b] as const),
  );
  return Object.values(w.locations)
    .filter((l) => {
      const b = buildings.get(l.locationId);
      return l.kind === 'residence' && l.capacity !== null && (!b || admitsAnyResident(b));
    })
    .map((l) => ({
      locationId: l.locationId,
      vacant: Math.max(
        0,
        l.capacity! - Math.max(registered.get(l.locationId) ?? 0, present.get(l.locationId) ?? 0),
      ),
    }))
    .sort((a, b) => (a.locationId < b.locationId ? -1 : a.locationId > b.locationId ? 1 : 0));
}

function evaluate(w: WorldProjection): ResidentArrivalDecision {
  const s = w.residentImmigration!;
  return decideResidentArrivals(residentImmigrationPolicyWithLimits(s.policy, s.limits?.terms), {
    population: Object.keys(w.agents).length,
    dwellings: residentDwellingVacancies(w),
  });
}

/** The evaluation at the boundary the clock stands on; its arrivals follow as ResidentArrived. */
export function residentArrivalsEvaluatedEvent(input: Context): WorldEvent {
  const w = input.projection;
  if (!w.residentImmigration || w.residentImmigration.pending.length)
    throw Error('resident-immigration-not-ready');
  if (w.clock.now !== nextResidentImmigrationBoundary(w))
    throw Error('resident-immigration-not-at-boundary');
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentArrivalsEvaluated' as const,
    payload: {
      policyVersion: w.residentImmigration.policy.version,
      at: w.clock.now,
      decision: evaluate(w),
    } satisfies ResidentArrivalsEvaluatedPayload,
  });
}

function inflowTransaction(eventId: string, agentId: string, balance: number) {
  return createMoneyTransfer({
    transactionId: `${eventId}:inflow`,
    reason: 'resident-immigration',
    from: economicAccount('external', 'outside-town'),
    to: economicAccount('agent', agentId),
    amount: balance,
  });
}
function qualification(w: WorldProjection, educationScore: number) {
  // A newcomer's schooling comes from the same world generation as the initial residents'.
  return w.educationAuthority
    ? recognizeInitialQualification({
        educationScore,
        at: w.clock.now,
        mode: 'scenario',
        policy: w.educationAuthority.institution,
      })
    : undefined;
}

/** The next pending arrival, with the body and belongings world generation gave them. */
export function residentArrivedEvent(
  input: Context & {
    readonly agentId: string;
    readonly seed: {
      readonly physiology: PhysiologicalState;
      readonly educationScore: number;
      readonly balance: number;
      readonly residentialTier: number;
    };
  },
): WorldEvent {
  const w = input.projection;
  const residence = w.residentImmigration?.pending[0];
  if (residence === undefined) throw Error('no-pending-resident-arrival');
  const origin = qualification(w, input.seed.educationScore);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentArrived' as const,
    payload: {
      policyVersion: w.residentImmigration!.policy.version,
      agentId: input.agentId,
      initialState: {
        locationId: residence,
        residenceLocationId: residence,
        physiology: { ...input.seed.physiology },
        educationScore: input.seed.educationScore,
        ...(origin ? { educationLevel: origin.level, qualificationOrigin: origin } : {}),
        balance: input.seed.balance,
        residentialTier: input.seed.residentialTier,
        job: null,
        inventory: {},
      },
      ...(input.seed.balance > 0
        ? { inflow: inflowTransaction(input.requestId, input.agentId, input.seed.balance) }
        : {}),
    } satisfies ResidentArrivedPayload,
  });
}

/** Key order does not matter: journaled payloads come back with sorted keys. */
const same = tradeFactsEqual;

export function applyResidentImmigrationProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type === 'ResidentImmigrationEnabled') {
    assertResidentImmigrationPolicy(e.payload.policy);
    if (w.residentImmigration || e.occurredAt !== w.clock.now)
      throw Error('invalid-resident-immigration-activation');
    return {
      ...w,
      residentImmigration: {
        policy: structuredClone(e.payload.policy),
        evaluatedAt: w.clock.now,
        pending: [],
      },
    };
  }
  if (e.type === 'ResidentArrivalsEvaluated') {
    const s = w.residentImmigration,
      p = e.payload;
    if (
      !s ||
      s.pending.length ||
      p.policyVersion !== s.policy.version ||
      p.at !== w.clock.now ||
      e.occurredAt !== w.clock.now ||
      p.at !== s.evaluatedAt + s.policy.intervalMs ||
      !same(p.decision, evaluate(w))
    )
      throw Error('invalid-resident-arrival-evaluation');
    const { placements, ...last } = p.decision;
    return {
      ...w,
      residentImmigration: {
        ...s,
        evaluatedAt: p.at,
        pending: [...placements],
        last: { ...last, at: p.at },
      },
    };
  }
  if (e.type !== 'ResidentArrived') return undefined;
  const s = w.residentImmigration,
    p = e.payload,
    initial = p.initialState,
    residence = s?.pending[0];
  const origin = qualification(w, initial.educationScore);
  const inflow =
    initial.balance > 0 ? inflowTransaction(e.id, p.agentId, initial.balance) : undefined;
  if (
    !s ||
    residence === undefined ||
    p.policyVersion !== s.policy.version ||
    e.occurredAt !== w.clock.now ||
    w.agents[p.agentId] !== undefined ||
    initial.residenceLocationId !== residence ||
    initial.locationId !== residence ||
    w.locations[residence]?.kind !== 'residence' ||
    !Number.isSafeInteger(initial.residentialTier) ||
    initial.residentialTier < 1 ||
    !Number.isFinite(initial.balance) ||
    initial.balance < 0 ||
    initial.job !== null ||
    Object.keys(initial.inventory).length ||
    !same(initial.qualificationOrigin, origin) ||
    initial.educationLevel !== origin?.level ||
    !same(p.inflow, inflow)
  )
    throw Error('invalid-resident-arrival');
  const agentId = asAgentId(p.agentId);
  return {
    ...w,
    residentImmigration: { ...s, pending: s.pending.slice(1) },
    agents: {
      ...w.agents,
      [agentId]: {
        agentId,
        locationId: asLocationId(initial.locationId),
        residenceLocationId: asLocationId(initial.residenceLocationId),
        physiology: { ...initial.physiology },
        educationScore: initial.educationScore,
        ...(origin ? { educationLevel: origin.level, qualificationOrigin: origin } : {}),
        balance: initial.balance,
        residentialTier: initial.residentialTier,
        job: null,
        inventory: {},
      },
    },
    moneySupply: w.moneySupply + (inflow ? calculateCirculatingMoneyDelta(inflow) : 0),
  };
}
