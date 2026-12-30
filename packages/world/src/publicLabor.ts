import {
  PUBLIC_LABOR_POLICY,
  assertPublicLaborPolicy,
  initialOccupationNames,
  quoteEarnedLaborCompensation,
  calculateLaborPay,
  startPublicLabor,
  stopPublicLabor,
  progressPublicLabor,
  applyPublicLaborEvent,
  publicLaborBody,
  type OccupationCatalog,
  type PublicLaborEvent,
  type PublicLaborBody,
} from '@aivilization/society';
import {
  createEventEnvelope,
  type CommandEnvelope,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import { isStateOwnedEnterprise } from '@aivilization/enterprise';
import { applyWorldEvent, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import type { WorldCommandPolicies } from './agentActions';
import { requireOccupationCatalog } from './townCatalogs';
import { buildersHands, buildersWages } from './settlement';
import type { PublicLaborConfiguration } from './publicLaborModel';
import { publicLaborTransactions } from './publicLaborAccounting';
import { publicLaborQuotedWage, publicServiceBalance } from './publicServices';
import { assertResidentRestTimeCompatibility } from './residentRestTime';
import { assertAgentWorkPayload } from './commands';
import {
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  makeMemoryEvent,
} from './handlers/shared';
type Context = {
  projection: WorldProjection;
  simulationId: string;
  requestId: string;
  nextSequence: number;
};
/**
 * Structural and world-internal (what the activation applier checks): the town's occupation
 * catalog is not consulted, so a recorded activation replays whatever the catalog says today.
 */
export function assertPublicLaborConfiguration(w: WorldProjection, c: PublicLaborConfiguration) {
  assertPublicLaborPolicy(c.policy);
  calculateLaborPay(1, 1, c.pay);
  if (c.occupationPlaces !== undefined) {
    const places = c.occupationPlaces;
    const occupations = Object.keys(places).sort();
    const union = [...new Set(Object.values(places).flat())].sort();
    if (
      occupations.length === 0 ||
      occupations.join('\n') !== Object.keys(c.occupationWages).sort().join('\n') ||
      Object.values(places).some(
        (ids) =>
          !Array.isArray(ids) ||
          ids.length === 0 ||
          new Set(ids).size !== ids.length ||
          ids.some((id, i) => i > 0 && ids[i - 1]! >= id),
      ) ||
      union.length !== c.locationIds.length ||
      union.some((id, i) => id !== c.locationIds[i]) ||
      c.enterpriseOwnersExcluded !== true
    )
      throw Error('invalid-public-labor-configuration');
  }
  if (
    c.occupationSeats !== undefined &&
    (c.occupationPlaces === undefined ||
      Object.entries(c.occupationSeats).some(
        ([name, seats]) =>
          !Object.hasOwn(c.occupationPlaces!, name) || !Number.isSafeInteger(seats) || seats < 1,
      ))
  )
    throw Error('invalid-public-labor-configuration');
  if (
    !w.residentRest ||
    w.treasury === undefined ||
    c.sourceId !== 'initial-public-employment-v1' ||
    !c.locationIds.length ||
    new Set(c.locationIds).size !== c.locationIds.length ||
    c.locationIds.some((id) => !w.locations[id]?.activityAffinities.includes('work')) ||
    !c.occupationWages ||
    typeof c.occupationWages !== 'object' ||
    Array.isArray(c.occupationWages) ||
    Object.values(c.occupationWages).some((n) => !Number.isFinite(n) || n < 0) ||
    ![
      c.effort.energyCostPerHour,
      c.effort.satietyCostPerHour,
      c.body.decay.energyPerHour,
      c.body.decay.satietyPerHour,
      c.body.critical.energy,
      c.body.critical.health,
      ...Object.values(c.body.deprivation ?? {}),
    ].every((n) => Number.isFinite(n) && n >= 0) ||
    (c.body.deprivation?.minHealth ?? 0) > 100 ||
    (c.enterpriseOwnersExcluded !== undefined && c.enterpriseOwnersExcluded !== true)
  )
    throw Error('invalid-public-labor-configuration');
}
/** Decision time: also a wage for exactly every occupation of the town. */
export function assertPublicLaborConfigurationForTown(
  w: WorldProjection,
  c: PublicLaborConfiguration,
  occupations: OccupationCatalog,
) {
  assertPublicLaborConfiguration(w, c);
  const names = initialOccupationNames(occupations);
  if (c.occupationPlaces !== undefined) {
    if (Object.keys(c.occupationWages).some((n) => !names.includes(n)))
      throw Error('invalid-public-labor-configuration');
    return;
  }
  if (
    Object.keys(c.occupationWages).length !== names.length ||
    names.some((n) => !Object.hasOwn(c.occupationWages, n))
  )
    throw Error('invalid-public-labor-configuration');
}
export function enablePublicLaborEvent(
  input: Context & {
    policies: WorldCommandPolicies;
    /** W4.F: owners of an active enterprise are off the initial public payroll (P2-3). */
    excludeEnterpriseOwners?: boolean;
    /**
     * The definition's public posts: only these occupations are public, each at its places (a
     * firm's owner is never on the public payroll then). Absent: every occupation, anywhere.
     */
    posts?: readonly {
      readonly occupation: string;
      readonly placeIds: readonly string[];
      readonly seats?: number;
      /** The account of the town its wages come out of; absent: the treasury. */
      readonly paidFrom?: string;
    }[];
  },
): WorldEvent {
  const w = input.projection,
    p = input.policies;
  assertResidentRestTimeCompatibility(p);
  if (
    w.publicLabor ||
    !p.laborPay ||
    Object.values(w.activityTimeByAgent).some(
      (a) => a.availableAt > w.clock.now && a.settlementTiming === 'effects-at-commit',
    )
  )
    throw Error('public-labor-requires-period-pay-and-no-prepaid-activity');
  const occupations = requireOccupationCatalog(p);
  const occupationPlaces = input.posts
    ? Object.fromEntries(
        [...input.posts]
          .sort((a, b) => (a.occupation < b.occupation ? -1 : a.occupation > b.occupation ? 1 : 0))
          .map((post) => [post.occupation, [...post.placeIds].sort()] as const),
      )
    : undefined;
  const seated = (input.posts ?? []).filter((post) => post.seats !== undefined);
  const occupationSeats =
    seated.length === 0
      ? undefined
      : Object.fromEntries(
          [...seated]
            .sort((a, b) =>
              a.occupation < b.occupation ? -1 : a.occupation > b.occupation ? 1 : 0,
            )
            .map((post) => [post.occupation, post.seats!] as const),
        );
  const locationIds = occupationPlaces
    ? [...new Set(Object.values(occupationPlaces).flat())].sort()
    : Object.values(w.locations)
        .filter((l) => l.activityAffinities.includes('work'))
        .map((l) => String(l.locationId))
        .sort();
  const configuration: PublicLaborConfiguration = {
    policy: PUBLIC_LABOR_POLICY,
    sourceId: 'initial-public-employment-v1',
    pay: { ...p.laborPay },
    effort: { ...p.laborCost },
    body: {
      decay: p.calendar?.physiologicalDecay ?? { energyPerHour: 0, satietyPerHour: 0 },
      critical: { ...p.criticalThresholds },
      ...(p.sleepDeprivation ? { deprivation: p.sleepDeprivation } : {}),
    },
    locationIds,
    occupationWages: Object.fromEntries(
      (occupationPlaces ? Object.keys(occupationPlaces) : initialOccupationNames(occupations)).map(
        (name) => [name, p.wageCalculator(name)],
      ),
    ),
    ...(occupationPlaces ? { occupationPlaces } : {}),
    ...(occupationSeats ? { occupationSeats } : {}),
    ...(input.posts?.some(({ paidFrom }) => paidFrom !== undefined) === true
      ? {
          occupationFunds: Object.fromEntries(
            input.posts.flatMap(({ occupation, paidFrom }) =>
              paidFrom === undefined ? [] : [[occupation, paidFrom] as const],
            ),
          ),
        }
      : {}),
    ...(input.excludeEnterpriseOwners === true || occupationPlaces
      ? { enterpriseOwnersExcluded: true as const }
      : {}),
  };
  assertPublicLaborConfigurationForTown(w, configuration, occupations);
  return createEventEnvelope({
    id: `${input.requestId}:public-labor-enabled`,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'PublicLaborEnabled',
    payload: configuration,
  });
}
/** Physical rates are shared by every activity; a runtime change requires an explicit migration. */
export function assertPublicLaborTimePolicy(
  w: WorldProjection,
  p: Pick<WorldCommandPolicies, 'calendar' | 'sleepDeprivation'>,
) {
  const body = w.publicLabor?.configuration.body;
  if (!body) return;
  const decay = p.calendar?.physiologicalDecay ?? { energyPerHour: 0, satietyPerHour: 0 };
  const same = (a: object | undefined, b: object | undefined) =>
    a === undefined || b === undefined
      ? a === b
      : Object.keys(a).length === Object.keys(b).length &&
        Object.entries(a).every(
          ([key, value]) => Object.hasOwn(b, key) && Reflect.get(b, key) === value,
        );
  if (!same(body.decay, decay) || !same(body.deprivation, p.sleepDeprivation))
    throw Error('public-labor-physiology-policy-mismatch');
}
/**
 * A public job holder gives the job up (`world.leave_public_job`): the post is no longer theirs,
 * so they may take another (a firm's, or apply again). Refused while they are at public work.
 */
export function handleAgentLeavePublicJobCommand(input: {
  readonly projection: WorldProjection;
  readonly command: CommandEnvelope<'AgentLeavePublicJob', unknown>;
  readonly nextSequence: number;
}): WorldEvent[] {
  const w = input.projection;
  const a = resolveCommandAgent(w, input.command);
  const reject = (reason: RefusalReason) => rejectCommand(input, 'AgentLeavePublicJob', reason);
  const p = input.command.payload;
  if (p === null || typeof p !== 'object' || Array.isArray(p))
    return reject('invalid-leave-public-job-payload');
  const { applicationFor } = p as { readonly applicationFor?: unknown };
  if (applicationFor !== undefined) {
    const one = w.jobApplications.find(
      ({ agentId, occupationName, status }) =>
        agentId === a.agentId && occupationName === applicationFor && status === 'pending',
    );
    return one === undefined
      ? reject(refusal('no-application-waiting'))
      : [
          createEventEnvelope({
            id: `${input.command.id}:application-withdrawn`,
            simulationId: input.command.simulationId,
            sequence: input.nextSequence,
            occurredAt: w.clock.now,
            type: 'JobApplicationWithdrawn',
            payload: { agentId: a.agentId, applicationId: one.applicationId },
          }),
        ];
  }
  const job = publicPostOf(w, a.agentId);
  if (job === undefined) return reject(refusal('no-public-job-to-leave'));
  if (w.publicLabor?.process.activeByActor[a.agentId])
    return reject(refusal('stop-public-work-first'));
  return [
    createEventEnvelope({
      id: `${input.command.id}:public-job-left`,
      simulationId: input.command.simulationId,
      sequence: input.nextSequence,
      occurredAt: w.clock.now,
      type: 'PublicJobLeft',
      payload: { agentId: a.agentId, occupationName: job },
    }),
    makeMemoryEvent(input, 1, {
      summary: `Gave up my public job as ${job}.`,
      status: 'succeeded',
      tags: ['public-job', 'left', job],
    }),
  ];
}
export function hasPrivateEmployment(w: WorldProjection, actorId: string): boolean {
  return Object.values(w.enterprises).some((e) => e.employeeAgentIds.some((id) => id === actorId));
}
/** Whether an occupation is one the town pays for, not only a trade of that name. */
const isTownPost = (w: WorldProjection, occupation: string): boolean =>
  w.publicLabor !== undefined
    ? Object.hasOwn(w.publicLabor.configuration.occupationWages, occupation)
    : (w.publicEmployment?.revisions.at(-1)?.terms.occupations ?? []).some(
        (one) => one.occupationName === occupation,
      );

/**
 * The post on the town's payroll a resident holds. A job of the same name at a firm is that firm's,
 * and so is the title of whoever runs one.
 */
export function publicPostOf(w: WorldProjection, id: string): string | undefined {
  const job = w.agents[id]?.job;
  if (job == null || !isTownPost(w, job) || hasPrivateEmployment(w, id)) return undefined;
  const isTheirTrade = Object.values(w.enterprises).some(
    (e) => e.status !== 'closed' && e.ownerAgentId === id && e.occupationName === job,
  );
  return isTheirTrade ? undefined : job;
}

/** Whether a firm of somebody's own is in the way of a post; work by the day is no such post. */
export const firmInTheWay = (w: WorldProjection, id: string, occupation: string): boolean =>
  !isDayWork(w, occupation) && runsOwnFirm(w, id);

/** Why somebody may not run a firm of their own: they hold a post of the town's. */
export function runsFirmRefusal(
  w: WorldProjection,
  id: string,
  askedBy?: string,
): RefusalReason | undefined {
  if (w.publicLabor?.configuration.enterpriseOwnersExcluded !== true) return undefined;
  const job = publicPostOf(w, id);
  return job === undefined || isDayWork(w, job)
    ? undefined
    : refusal('public-post-or-firm', { personId: id === askedBy ? null : id, job });
}

/** Whether somebody runs a firm where that keeps them off the town's payroll. The town's own do not. */
export function runsOwnFirm(w: WorldProjection, actorId: string): boolean {
  if (w.publicLabor?.configuration.enterpriseOwnersExcluded !== true) return false;
  return Object.values(w.enterprises).some(
    (e) =>
      e.status === 'active' && String(e.ownerAgentId) === actorId && !isStateOwnedEnterprise(e),
  );
}
export function publicLaborAvailability(w: WorldProjection, id: string, through: number) {
  const state = w.publicLabor,
    s = state?.process.sessions[id],
    a = s && w.agents[s.actorId];
  if (
    !state ||
    !s ||
    !a ||
    a.job !== s.terms.occupation ||
    hasPrivateEmployment(w, s.actorId) ||
    firmInTheWay(w, s.actorId, s.terms.occupation)
  )
    return 'employment-ended' as const;
  const at = { ...w, clock: { ...w.clock, now: through } };
  if (a.locationId !== s.locationId || w.transitByAgent?.[s.actorId])
    return 'permission-ended' as const;
  return undefined;
}
export function publicLaborCommit(
  input: Context & {
    actorId: string;
    at: number;
    events: readonly PublicLaborEvent[];
    body?: PublicLaborBody;
    physiologyEventEmitted?: true;
  },
): WorldEvent {
  const id = `${input.requestId}:public-labor`;
  if (!input.projection.publicLabor) throw Error('public-labor-not-enabled');
  return createEventEnvelope({
    id,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.at,
    type: 'PublicLaborCommitted',
    payload: {
      policyVersion: input.projection.publicLabor.process.policy.version,
      actorId: input.actorId,
      events: input.events,
      ...(input.body ? { body: input.body } : {}),
      ...(input.physiologyEventEmitted ? { physiologyEventEmitted: true as const } : {}),
      transactions: publicLaborTransactions(
        input.projection.publicLabor.process,
        input.events,
        id,
        input.projection.publicLabor.configuration.occupationFunds,
      ),
    },
  });
}
export function handlePublicLabor(input: {
  projection: WorldProjection;
  command: CommandEnvelope<'AgentWork' | 'AgentStopWork', unknown>;
  policies: WorldCommandPolicies;
  nextSequence: number;
}): WorldEvent[] {
  const w = input.projection,
    state = w.publicLabor,
    a = resolveCommandAgent(w, input.command);
  const reject = (reason: RefusalReason) => rejectCommand(input, input.command.type, reason);
  if (!state) return reject('public-labor-not-enabled');
  const parsed = parsePayload(() => {
    let events: readonly PublicLaborEvent[];
    if (input.command.type === 'AgentWork') {
      const p = assertAgentWorkPayload(input.command.payload),
        c = state.configuration;
      if (p.recipeId !== undefined) throw Error('public-work-makes-no-firm-goods');
      if (
        p.enterpriseId !== undefined ||
        hasPrivateEmployment(w, a.agentId) ||
        a.job !== p.occupationName ||
        !Object.hasOwn(c.occupationWages, p.occupationName)
      )
        throw Error(refusal('current-public-employment-required'));
      if (firmInTheWay(w, a.agentId, p.occupationName))
        throw Error(refusal('public-labor-enterprise-owner'));
      const workplaceIds = c.occupationPlaces?.[p.occupationName] ?? c.locationIds;
      if (!a.locationId || !workplaceIds.includes(a.locationId) || w.transitByAgent?.[a.agentId])
        throw Error(
          c.occupationPlaces
            ? `actual-public-workplace-required:${workplaceIds.join(',')}`
            : 'actual-public-workplace-required',
        );
      if ((w.activityTimeByAgent[a.agentId]?.availableAt ?? 0) > w.clock.now)
        throw Error('public-worker-busy');
      if (
        a.physiology.energy <= c.body.critical.energy ||
        a.physiology.health <= c.body.critical.health
      )
        throw Error(refusal('public-worker-physically-unavailable'));
      const quotedWage = publicLaborQuotedWage(w, p.occupationName)!;
      const isFunded = c.occupationFunds?.[p.occupationName] !== undefined;
      if (isFunded && buildersHands(w) === 0) throw Error(refusal('no-building-site-hires'));
      const d = startPublicLabor({
        state: state.process,
        id: `public-work-${input.nextSequence}`,
        actorId: a.agentId,
        locationId: a.locationId,
        at: w.clock.now,
        durationMs: p.laborSeconds * 1000,
        availableTreasuryCents: Math.floor(isFunded ? buildersWages(w) : (w.treasury ?? 0)),
        terms: {
          ...quoteEarnedLaborCompensation({
            quotedWage,
            laborSeconds: p.laborSeconds,
            pay: c.pay,
            ...(input.policies.tax ? { tax: input.policies.tax } : {}),
          }),
          sourceKind: c.policy.source,
          sourceId: c.sourceId,
          occupation: p.occupationName,
          quotedWage,
          referenceSeconds: c.pay.referenceSeconds,
          ...c.effort,
        },
      });
      if (!d.accepted)
        throw Error(
          d.reason !== 'public-wage-full-funding-required'
            ? d.reason
            : refusal(isFunded ? 'no-building-site-hires' : 'treasury-short-of-wages'),
        );
      events = d.events;
    } else {
      const p = input.command.payload as { id?: unknown; expectedRevision?: unknown };
      if (
        !p ||
        typeof p.id !== 'string' ||
        typeof p.expectedRevision !== 'number' ||
        Object.keys(p).some((k) => !['id', 'expectedRevision'].includes(k))
      )
        throw Error('invalid-public-labor-stop-payload');
      const d = stopPublicLabor({
        state: state.process,
        id: p.id,
        actorId: a.agentId,
        expectedRevision: p.expectedRevision,
        at: w.clock.now,
      });
      if (!d.accepted) throw Error(d.reason);
      events = d.events;
    }
    return publicLaborCommit({
      projection: w,
      actorId: a.agentId,
      at: w.clock.now,
      events,
      simulationId: input.command.simulationId,
      requestId: input.command.id,
      nextSequence: input.nextSequence,
    });
  });
  if (parsed.status === 'invalid') return reject(parsed.reason);
  return [
    parsed.payload,
    makeMemoryEvent(input, 1, {
      summary:
        input.command.type === 'AgentWork'
          ? 'Started actual initial public labor. The treasury reserved the promised wage; payment follows actual time, without manufactured products or service.'
          : 'Stopped future public labor; earned pay remains mine and unearned funding returned to the treasury.',
      status: 'succeeded',
      tags: ['actual-public-labor'],
    }),
  ];
}
export function settlePublicLaborInterval(
  input: Context & { actorId: string; from: number; until: number },
): WorldEvent[] {
  const w = input.projection,
    state = w.publicLabor,
    id = state?.process.activeByActor[input.actorId],
    s = id && state?.process.sessions[id];
  if (!state || !s) return [];
  const actor = w.agents[input.actorId];
  if (!actor) throw Error('public-worker-missing');
  const reason = publicLaborAvailability(w, s.id, input.until),
    body = publicLaborBody({
      session: s,
      policy: state.configuration.body,
      previous: actor.physiology,
      from: input.from,
      until: input.until,
      available: !reason,
    });
  let process = state.process;
  const events: PublicLaborEvent[] = [];
  const d = progressPublicLabor(process, s.id, input.from + body.workedMs);
  if (!d.accepted) throw Error(d.reason);
  for (const event of d.events) {
    process = applyPublicLaborEvent(process, event);
    events.push(event);
  }
  const current = process.sessions[s.id]!;
  if (current.status === 'active' && (reason || body.physicallyEnded)) {
    const end = stopPublicLabor({
      state: process,
      id: s.id,
      actorId: 'system',
      at: current.settledAt,
      expectedRevision: current.revision,
      reason: reason ?? 'physical-unavailable',
    });
    if (!end.accepted) throw Error(end.reason);
    events.push(...end.events);
  }
  if (!events.length) {
    throw Error('public-labor-interval-produced-no-progress');
  }
  const emitsHealth = body.after.health !== body.before.health;
  const committed = publicLaborCommit({
    ...input,
    actorId: 'system',
    at: input.until,
    events,
    body,
    ...(emitsHealth ? { physiologyEventEmitted: true as const } : {}),
  });
  if (!emitsHealth) return [committed];
  return [
    committed,
    createEventEnvelope({
      id: `${input.requestId}:public-labor:physiology`,
      simulationId: input.simulationId,
      sequence: input.nextSequence + 1,
      occurredAt: input.until,
      type: 'PhysiologyChanged',
      payload: {
        agentId: actor.agentId,
        previous: {
          energy: body.after.energy,
          satiety: body.after.satiety,
          health: body.before.health,
        },
        next: { ...body.after },
        reason: 'public-labor-fatigue',
      },
    }),
  ];
}

export function stopUnavailablePublicLabor(input: Context & { at: number }): WorldEvent[] {
  let w = input.projection;
  const events: WorldEvent[] = [];
  for (const actorId of Object.keys(w.publicLabor?.process.activeByActor ?? {}).sort()) {
    const process = w.publicLabor!.process,
      id = process.activeByActor[actorId]!,
      s = process.sessions[id]!;
    const reason = publicLaborAvailability(w, id, input.at);
    if (!reason) continue;
    const d = stopPublicLabor({
      state: process,
      id,
      actorId: 'system',
      at: s.settledAt,
      expectedRevision: s.revision,
      reason,
    });
    if (!d.accepted) throw Error(d.reason);
    const event = publicLaborCommit({
      ...input,
      projection: w,
      actorId: 'system',
      events: d.events,
      requestId: `${input.requestId}-${events.length}`,
      nextSequence: input.nextSequence + events.length,
    });
    w = applyWorldEvent(w, event);
    events.push(event);
  }
  return events;
}

/**
 * The vacant seats of a public post that names its establishment: its seats less the residents
 * who hold that public job now.
 * Undefined: the post names no seats (recruitment is not capped by them).
 */
export function publicPostVacancies(w: WorldProjection, occupation: string): number | undefined {
  const configuration = w.publicLabor?.configuration;
  const seated = configuration?.occupationSeats?.[occupation];
  if (seated === undefined) return undefined;
  // Builders take on as many as their sites need, and nobody when none goes up.
  const seats =
    configuration?.occupationFunds?.[occupation] === undefined
      ? seated
      : Math.min(seated, buildersHands(w));
  const holders = Object.keys(w.agents).filter((id) => publicPostOf(w, id) === occupation).length;
  return Math.max(0, seats - holders);
}

/** Whether a post is work by the day on the building sites, paid by the builders. */
export const isDayWork = (w: WorldProjection, occupation: string): boolean =>
  w.publicLabor?.configuration.occupationFunds?.[occupation] !== undefined;

/** Where a public occupation is worked: its own places, or any public workplace. */
export function publicPostPlaces(
  labor: NonNullable<WorldProjection['publicLabor']>['configuration'],
  occupation: string,
): readonly string[] {
  return labor.occupationPlaces?.[occupation] ?? labor.locationIds;
}
