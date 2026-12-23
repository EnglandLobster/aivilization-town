import { roundCents } from '@aivilization/economy';
import type { ResidentDepartureActivitySource } from './residentDepartureActivitySource';
import {
  ELAPSED_STUDY_POLICY,
  startElapsedStudy,
  stopElapsedStudy,
  progressElapsedStudy,
  elapsedStudyEffects,
  validateEducationSystemPolicy,
  deriveEducationLevel,
  evaluateStudyCost,
  applyStudyEfficiency,
  evaluateAutomaticPromotion,
  quoteStudyTuition,
  publicFundsSplit,
  spendableCents,
  PUBLIC_SERVICES_POLICY,
  postForService,
  type ElapsedStudyEvent,
  type ElapsedStudySession,
  type StudyTerms,
  type ResidentMoodPolicy,
} from '@aivilization/society';
import {
  createEventEnvelope,
  differenceIndex,
  type CommandEnvelope,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import type { WorldCommandPolicies } from './agentActions';
import { applyWorldEvent, type WorldAgentState, type WorldProjection } from './projection';
import { agentMoodEfficiency } from './mood';
import type { WorldEvent } from './events';
import { assertAgentStudyPayload } from './commands';
import {
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './handlers/shared';
import { assertResidentRestTimeCompatibility } from './residentRestTime';
import { mayEnterWorldPremises, worldPremisesUseUntil, premisesAtLocation } from './premisesAccess';
import {
  RESIDENT_STUDY_SOURCE,
  type ResidentStudyConfiguration,
  type ResidentStudyPayload,
} from './residentStudyModel';
import { studyAccountingTransactions } from './residentStudyAccounting';
import { facilityChargeEvent, serviceStationUse, townFacilitiesOn } from './townFacilities';
import { premisesServiceFacilityCapacity } from '@aivilization/premises';
import { publicServiceBalance, onDutyStaff, servicePostLocations } from './publicServices';

/** Where a course can be followed: the seeded school, or under town-facilities-v1 any teaching station. */
export function residentStudyPlace(w: WorldProjection, locationId: string) {
  return w.premises?.townFacilities
    ? premisesServiceFacilityCapacity(w.premises, locationId, 'teachingStations') > 0
    : !!w.residentStudy?.configuration.locationIds.includes(locationId);
}

export function assertResidentStudyConfiguration(
  w: WorldProjection,
  c: ResidentStudyConfiguration,
) {
  validateEducationSystemPolicy(c.education);
  if (
    !w.residentRest ||
    !c.education.enabled ||
    c.education.scorePerStudyHour === undefined ||
    !c.locationIds.length ||
    new Set(c.locationIds).size !== c.locationIds.length ||
    c.locationIds.some(
      (id) => w.locations[id]?.kind !== 'education' || premisesAtLocation(w, id),
    ) ||
    Object.keys(c.source).length !== Object.keys(RESIDENT_STUDY_SOURCE).length ||
    Object.entries(RESIDENT_STUDY_SOURCE).some(
      ([k, v]) => c.source[k as keyof typeof RESIDENT_STUDY_SOURCE] !== v,
    )
  )
    throw Error('invalid-elapsed-study-configuration');
}
export function enableResidentStudyEvent(input: {
  projection: WorldProjection;
  policies: WorldCommandPolicies;
  requestId: string;
  simulationId: string;
  nextSequence: number;
}): WorldEvent {
  const w = input.projection,
    education = input.policies.educationSystem;
  assertResidentRestTimeCompatibility(input.policies);
  if (
    w.residentStudy ||
    !education?.enabled ||
    Object.values(w.activityTimeByAgent).some(
      (a) => a.availableAt > w.clock.now && a.settlementTiming === 'effects-at-commit',
    )
  )
    throw Error('study-activation-requires-education-system-and-no-prepaid-activity');
  const configuration: ResidentStudyConfiguration = {
    policy: ELAPSED_STUDY_POLICY,
    source: RESIDENT_STUDY_SOURCE,
    education: structuredClone(education),
    locationIds: Object.values(w.locations)
      .filter((l) => l.kind === 'education' && !premisesAtLocation(w, String(l.locationId)))
      .map((l) => String(l.locationId))
      .sort(),
  };
  assertResidentStudyConfiguration(w, configuration);
  return createEventEnvelope({
    id: `${input.requestId}:study-enabled`,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentStudyEnabled',
    payload: configuration,
  });
}

/** resident-mood-v1: the owner's study efficiency, 1 when the policy is off. */
function moodStudyMultiplier(
  w: WorldProjection,
  actorId: string,
  mood: ResidentMoodPolicy | undefined,
): number {
  return mood === undefined
    ? 1
    : agentMoodEfficiency({ projection: w, agentId: actorId, policy: mood }).multiplier;
}

const isPupil = ({ lifeStage }: WorldAgentState): boolean =>
  lifeStage === 'child' || lifeStage === 'teen';

/** Quote the explicitly retained initial educational institution. Never accepts a resident-supplied rate. */
export function quoteResidentStudy(
  w: WorldProjection,
  actorId: string,
  durationSeconds: number,
  mood?: ResidentMoodPolicy,
): { accepted: true; terms: StudyTerms } | { accepted: false; reason: RefusalReason } {
  const state = w.residentStudy,
    a = w.agents[actorId];
  if (!state || !a) return { accepted: false, reason: 'resident-study-not-enabled' };
  const policy = state.configuration.education,
    level = a.educationLevel ?? deriveEducationLevel(a.educationScore, policy);
  if (w.publicServices) return quoteFundedStudy(w, actorId, durationSeconds, level, mood);
  const cost = evaluateStudyCost({
    level,
    pupil: isPupil(a),
    durationSeconds,
    balance: a.balance,
    inventory: a.inventory,
    treasuryBalance: w.treasury ?? null,
    policy,
  });
  if (cost.status === 'rejected') return { accepted: false, reason: cost.detail };
  const rate =
    applyStudyEfficiency({
      educationRatePerSecond: policy.scorePerStudyHour! / 3600,
      employed: a.job !== null,
      policy,
    }) * moodStudyMultiplier(w, actorId, mood);
  const residentCents = roundCents(cost.selfPayCost),
    treasuryCents = roundCents(cost.treasuryCoveredCost);
  if (residentCents > a.balance || treasuryCents > (w.treasury ?? 0))
    return { accepted: false, reason: 'study-fixed-unit-funding-unavailable' };
  // The source follows the recorded allocation, which replay checks: a treasury share that
  // rounds to zero cents (a treasury holding only rounding dust) is a personal course.
  const publicFunding = treasuryCents > 0;
  return {
    accepted: true,
    terms: {
      modelVersion: policy.policyVersion,
      sourceKind: publicFunding ? 'scenario-public-course' : 'external-course',
      sourceId: state.configuration.source.sourceId,
      fundingAuthorityId: publicFunding
        ? `initial-study-grant:${policy.policyVersion}`
        : `personal-study:${actorId}`,
      allocation: {
        residentCents,
        treasuryCents,
        inventoryNanoUnits: {},
        educationNanoPoints: Math.round(rate * durationSeconds * 1e9),
      },
    },
  };
}
/** The public course and the source a quote records, from its rounded allocation. */
function courseTerms(
  w: WorldProjection,
  actorId: string,
  durationSeconds: number,
  allocation: StudyTerms['allocation'],
  funder: string,
  provider?: 'public-staffed',
  mood?: ResidentMoodPolicy,
): StudyTerms {
  const state = w.residentStudy!,
    a = w.agents[actorId]!,
    policy = state.configuration.education;
  const rate =
    applyStudyEfficiency({
      educationRatePerSecond: policy.scorePerStudyHour! / 3600,
      employed: a.job !== null,
      policy,
    }) * moodStudyMultiplier(w, actorId, mood);
  const publicFunding =
    provider !== undefined || allocation.treasuryCents + (allocation.budgetCents ?? 0) > 0;
  return {
    modelVersion: policy.policyVersion,
    sourceKind: publicFunding ? 'scenario-public-course' : 'external-course',
    sourceId: state.configuration.source.sourceId,
    fundingAuthorityId: publicFunding ? funder : `personal-study:${actorId}`,
    ...(provider ? { provider } : {}),
    allocation: { ...allocation, educationNanoPoints: Math.round(rate * durationSeconds * 1e9) },
  };
}
type StudySessionRecord = ElapsedStudySession;
const isStaffed = (session: StudySessionRecord): boolean =>
  session.status === 'active' && session.terms.provider === 'public-staffed';
/** Active town-run (staffed) courses per place, kept current by difference (W5.F). */
const staffedByPlace = differenceIndex<StudySessionRecord, Map<string, number>>({
  create: () => new Map(),
  add: (index, _id, session) => {
    if (isStaffed(session) && session.locationId)
      index.set(session.locationId, (index.get(session.locationId) ?? 0) + 1);
  },
  remove: (index, _id, session) => {
    if (!isStaffed(session) || !session.locationId) return;
    const next = (index.get(session.locationId) ?? 0) - 1;
    if (next === 0) index.delete(session.locationId);
    else index.set(session.locationId, next);
  },
});
const staffedSessionsByPlace = (
  sessions: Readonly<Record<string, StudySessionRecord>>,
): ReadonlyMap<string, number> => staffedByPlace(sessions, 'study-staffed');

/**
 * public-services-v1: the public share of a compulsory course is what public money can pay now,
 * the education budget account first, then the treasury; the resident pays the rest. Refused only
 * when the resident cannot pay their share. With public-service-provision-v1 and on-duty staff at
 * the student's education place, the town runs the course itself: compulsory is free and the rest
 * pays full tuition straight to the education account; capacity is perStaff times on-duty teachers.
 */
function quoteFundedStudy(
  w: WorldProjection,
  actorId: string,
  durationSeconds: number,
  level: ReturnType<typeof deriveEducationLevel>,
  mood?: ResidentMoodPolicy,
): { accepted: true; terms: StudyTerms } | { accepted: false; reason: RefusalReason } {
  const policy = w.residentStudy!.configuration.education,
    a = w.agents[actorId]!,
    provision = w.publicServices?.provision;
  const quote = quoteStudyTuition({
    level,
    pupil: isPupil(a),
    durationSeconds,
    treasuryBalance: null,
    policy,
  });
  if (!quote) return { accepted: false, reason: 'study-tuition-undefined' };
  const tuitionCents = roundCents(quote.tuition);
  if (provision && a.locationId && servicePostLocations(w, 'education').includes(a.locationId)) {
    const active = staffedSessionsByPlace(w.residentStudy!.process.sessions).get(a.locationId) ?? 0;
    const cap =
      postForService(provision.policy, 'education').perStaff *
      onDutyStaff(w, 'education', a.locationId, w.clock.now);
    if (active < cap) {
      const residentCents = tuitionCents - quote.publicShare;
      if (residentCents > spendableCents(a.balance))
        return { accepted: false, reason: 'study-resident-share-unaffordable' };
      return {
        accepted: true,
        terms: courseTerms(
          w,
          actorId,
          durationSeconds,
          {
            residentCents,
            treasuryCents: 0,
            budgetCents: 0,
            inventoryNanoUnits: {},
            educationNanoPoints: 0,
          },
          'public-service-provision-v1:education',
          'public-staffed',
          mood,
        ),
      };
    }
  }
  const split = publicFundsSplit({
    amountCents: quote.publicShare,
    accountCents: spendableCents(publicServiceBalance(w, PUBLIC_SERVICES_POLICY.accounts.tuition)),
    treasuryCents: spendableCents(w.treasury),
  });
  const residentCents = tuitionCents - split.accountCents - split.treasuryCents;
  if (residentCents > spendableCents(a.balance))
    return { accepted: false, reason: 'study-resident-share-unaffordable' };
  return {
    accepted: true,
    terms: courseTerms(
      w,
      actorId,
      durationSeconds,
      {
        residentCents,
        treasuryCents: split.treasuryCents,
        budgetCents: split.accountCents,
        inventoryNanoUnits: {},
        educationNanoPoints: 0,
      },
      `${PUBLIC_SERVICES_POLICY.version}:${PUBLIC_SERVICES_POLICY.accounts.tuition}`,
      undefined,
      mood,
    ),
  };
}
type Context = {
  departure?: ResidentDepartureActivitySource;
  projection: WorldProjection;
  simulationId: string;
  requestId: string;
  nextSequence: number;
  actorId: string;
};
export function residentStudyCommit(input: Context, event: ElapsedStudyEvent): WorldEvent {
  const w = input.projection,
    state = w.residentStudy;
  if (!state) throw Error('resident-study-not-enabled');
  const a = w.agents[event.session.actorId];
  if (!a) throw Error('study-actor-missing');
  const effects = elapsedStudyEffects(state.process, event),
    educationAfter = a.educationScore + effects.applied.educationNanoPoints / 1e9;
  if (!Number.isFinite(educationAfter)) throw Error('study-education-overflow');
  const payload: ResidentStudyPayload = {
    ...(input.departure ? { departure: input.departure } : {}),
    policyVersion: ELAPSED_STUDY_POLICY.version,
    actorId: input.actorId,
    event,
    transactions: studyAccountingTransactions(state.process, event, input.requestId),
    educationBefore: a.educationScore,
    educationAfter,
  };
  return createEventEnvelope({
    id: `${input.requestId}:study`,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentStudyCommitted',
    payload,
  });
}
type CommandContext = {
  command: CommandEnvelope<'AgentStudy' | 'AgentStopStudy', unknown>;
  projection: WorldProjection;
  /** resident-mood-v1: private efficiency multiplies the learning rate at the session's start. */
  mood?: ResidentMoodPolicy;
  nextSequence: number;
};
export function handleElapsedStudy(input: CommandContext): WorldEvent[] {
  const w = input.projection,
    state = w.residentStudy,
    a = resolveCommandAgent(w, input.command);
  const reject = (reason: RefusalReason) => rejectCommand(input, input.command.type, reason);
  if (!state) return reject('resident-study-not-enabled');
  let decision: ReturnType<typeof startElapsedStudy>;
  // town-facilities-v1: the posted price of a teaching station is paid before the course starts.
  let paid: WorldEvent | undefined;
  if (input.command.type === 'AgentStudy') {
    const parsed = parsePayload(() => assertAgentStudyPayload(input.command.payload));
    if (parsed.status === 'invalid') return reject(parsed.reason);
    const duration = parsed.payload.durationSeconds;
    if (townFacilitiesOn(w)) {
      const station = serviceStationUse(w, a.agentId, 'teachingStations', duration);
      if (!station.accepted) return reject(station.reason);
      if (station.charge) {
        const charge = facilityChargeEvent(input, 0, station.charge);
        if (!charge.accepted) return reject(charge.reason);
        paid = charge.event;
      }
    } else if (
      !a.locationId ||
      !state.configuration.locationIds.includes(a.locationId) ||
      w.transitByAgent?.[a.agentId] ||
      !mayEnterWorldPremises(w, a.agentId, a.locationId)
    )
      return reject(refusal('study-place-required'));
    if (a.physiology.health <= 0) return reject('study-physical-unavailable');
    if (worldPremisesUseUntil(w, a.agentId, a.locationId!, 'entry') < w.clock.now + duration * 1000)
      return reject('study-entry-window-exceeded');
    const quote = quoteResidentStudy(
      paid ? applyWorldEvent(w, paid) : w,
      a.agentId,
      duration,
      input.mood,
    );
    if (!quote.accepted) return reject(quote.reason);
    decision = startElapsedStudy({
      state: state.process,
      actorId: a.agentId,
      id: `${input.command.id}:study`,
      locationId: a.locationId!,
      at: w.clock.now,
      durationMs: duration * 1000,
      terms: quote.terms,
    });
  } else {
    const p = input.command.payload;
    if (
      !p ||
      typeof p !== 'object' ||
      Array.isArray(p) ||
      Object.keys(p).sort().join(',') !== 'expectedRevision,id' ||
      !('id' in p) ||
      typeof p.id !== 'string' ||
      !('expectedRevision' in p) ||
      typeof p.expectedRevision !== 'number'
    )
      return reject('invalid-study-interruption-payload');
    decision = stopElapsedStudy({
      state: state.process,
      id: p.id,
      expectedRevision: p.expectedRevision,
      at: w.clock.now,
      actorId: a.agentId,
    });
  }
  if (!decision.accepted) return reject(decision.reason);
  const event = decision.events[0]!,
    offset = paid ? 1 : 0;
  return [
    ...(paid ? [paid] : []),
    residentStudyCommit(
      {
        ...input,
        projection: paid ? applyWorldEvent(w, paid) : w,
        nextSequence: input.nextSequence + offset,
        actorId: a.agentId,
        simulationId: input.command.simulationId,
        requestId: input.command.id,
      },
      event,
    ),
    makeMemoryEvent(input, 1 + offset, {
      summary:
        event.session.status === 'active'
          ? `Started actual study until ${event.session.until}; course source is scenario/external, not a resident teacher. Knowledge and tuition accrue only with elapsed time.`
          : `Personally stopped studying after ${event.session.elapsedMs / 1000} seconds; unused tuition returns to its original payer.`,
      status: 'succeeded',
      tags: ['actual-study'],
    }),
  ];
}
export function progressResidentStudyEvents(input: Context & { settledAt: number }): WorldEvent[] {
  const state = input.projection.residentStudy;
  if (!state) return [];
  // One actor per call keeps the application caller's evolving money/education snapshot explicit.
  const id = state.process.activeByActor[input.actorId];
  if (!id) return [];
  const decision = progressElapsedStudy(state.process, id, input.settledAt);
  if (!decision.accepted) throw Error(decision.reason);
  const events = decision.events.map((event, index) =>
    residentStudyCommit(
      {
        ...input,
        actorId: 'system',
        requestId: `${input.requestId}-${index}`,
        nextSequence: input.nextSequence + index,
      },
      event,
    ),
  );
  const after = events.reduce(applyWorldEvent, input.projection);
  const current = after.residentStudy!.process.sessions[id]!;
  const body = after.agents[current.actorId]!;
  const reason =
    body.physiology.health <= 0
      ? ('physical-unavailable' as const)
      : !mayEnterWorldPremises(after, current.actorId, current.locationId)
        ? ('permission-ended' as const)
        : undefined;
  if (current.status === 'active' && reason) {
    const stopped = stopElapsedStudy({
      state: after.residentStudy!.process,
      id,
      actorId: 'system',
      expectedRevision: current.revision,
      at: current.settledAt,
      reason,
    });
    if (!stopped.accepted) throw Error(stopped.reason);
    events.push(
      residentStudyCommit(
        {
          ...input,
          projection: after,
          actorId: 'system',
          requestId: `${input.requestId}-end`,
          nextSequence: input.nextSequence + events.length,
        },
        stopped.events[0]!,
      ),
    );
  }
  return events;
}

/** The retained initial school grants formal levels only at its declared cadence, after earned learning. */
export function residentStudyPromotionEvents(input: Context & { settledAt: number }): WorldEvent[] {
  const state = input.projection.residentStudy;
  if (!state || input.settledAt % state.configuration.source.formalPromotionCadenceMs !== 0)
    return [];
  const agent = input.projection.agents[input.actorId];
  if (!agent) return [];
  const policy = state.configuration.education;
  const level = agent.educationLevel ?? deriveEducationLevel(agent.educationScore, policy);
  const nextLevel = evaluateAutomaticPromotion({ level, score: agent.educationScore, policy });
  if (nextLevel === null) return [];
  return [
    createEventEnvelope({
      id: `${input.requestId}:formal-level`,
      simulationId: input.simulationId,
      sequence: input.nextSequence,
      occurredAt: input.settledAt,
      type: 'EducationLevelChanged',
      payload: {
        agentId: agent.agentId,
        previousLevel: level,
        nextLevel,
        reason: 'compulsory-automatic-promotion',
      },
    }),
  ];
}
