import {
  PUBLIC_LABOR_POLICY,
  PUBLIC_LABOR_PAID_AS_EARNED_POLICY,
  PUBLIC_LABOR_SERVICE_POSTS_POLICY,
  paidAsEarned,
  servicePosts,
  postForOccupation,
  spendableCents,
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
import { applyWorldEvent, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import type { WorldCommandPolicies } from './agentActions';
import { requireOccupationCatalog } from './townCatalogs';
import type { PublicLaborConfiguration, PublicLaborServicePost } from './publicLaborModel';
import { publicLaborTransactions } from './publicLaborAccounting';
import { publicLaborQuotedWage, publicServiceBalance } from './publicServices';
import { assertResidentRestTimeCompatibility } from './residentRestTime';
import { mayEnterWorldPremises, premisesAtLocation, worldPremisesUseUntil } from './premisesAccess';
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
  // public-services-v1 pays public wages as earned; every other town keeps the prefunded policy.
  if (paidAsEarned(c.policy) !== !!w.publicServices)
    throw Error('invalid-public-labor-configuration');
  calculateLaborPay(1, 1, c.pay);
  const posts = servicePosts(c.policy),
    provision = w.publicServices?.provision;
  if (posts) {
    if (!provision || !c.posts || c.posts.length !== provision.policy.posts.length)
      throw Error('invalid-public-labor-configuration');
    for (const [i, post] of c.posts.entries()) {
      const expected = provision.policy.posts[i]!;
      if (
        post.service !== expected.service ||
        post.occupations.length !== expected.occupations.length ||
        post.occupations.some((o, j) => o !== expected.occupations[j])
      )
        throw Error('invalid-public-labor-configuration');
      const expectedLocations = Object.values(w.locations)
        .filter(
          (l) => l.kind === expected.placeKind && !premisesAtLocation(w, String(l.locationId)),
        )
        .map((l) => String(l.locationId))
        .sort();
      if (
        !post.locationIds.length ||
        new Set(post.locationIds).size !== post.locationIds.length ||
        post.locationIds.length !== expectedLocations.length ||
        post.locationIds.some((id, j) => id !== expectedLocations[j])
      )
        throw Error('invalid-public-labor-configuration');
    }
    const union = [...new Set(c.posts.flatMap((post) => post.locationIds))].sort();
    if (union.length !== c.locationIds.length || union.some((id, i) => id !== c.locationIds[i]))
      throw Error('invalid-public-labor-configuration');
  } else if (c.posts !== undefined) {
    throw Error('invalid-public-labor-configuration');
  }
  if (c.occupationPlaces !== undefined) {
    const places = c.occupationPlaces;
    const occupations = Object.keys(places).sort();
    const union = [...new Set(Object.values(places).flat())].sort();
    if (
      posts ||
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
    (!posts &&
      c.locationIds.some(
        (id) => !w.locations[id]?.activityAffinities.includes('work') || premisesAtLocation(w, id),
      )) ||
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
  const provision = w.publicServices?.provision;
  const posts: PublicLaborServicePost[] | undefined = provision?.policy.posts.map((post) => {
    const locationIds = Object.values(w.locations)
      .filter((l) => l.kind === post.placeKind && !premisesAtLocation(w, String(l.locationId)))
      .map((l) => String(l.locationId))
      .sort();
    if (!locationIds.length) throw Error(`public-service-post-without-place:${post.service}`);
    return { service: post.service, occupations: [...post.occupations], locationIds };
  });
  const occupationPlaces = input.posts
    ? Object.fromEntries(
        [...input.posts]
          .sort((a, b) => (a.occupation < b.occupation ? -1 : a.occupation > b.occupation ? 1 : 0))
          .map((post) => [post.occupation, [...post.placeIds].sort()] as const),
      )
    : undefined;
  if (posts && occupationPlaces) throw Error('public-posts-and-service-posts-are-exclusive');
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
  const locationIds = posts
    ? [...new Set(posts.flatMap((post) => post.locationIds))].sort()
    : occupationPlaces
      ? [...new Set(Object.values(occupationPlaces).flat())].sort()
      : Object.values(w.locations)
          .filter(
            (l) => l.activityAffinities.includes('work') && !premisesAtLocation(w, l.locationId),
          )
          .map((l) => String(l.locationId))
          .sort();
  const configuration: PublicLaborConfiguration = {
    policy: provision
      ? PUBLIC_LABOR_SERVICE_POSTS_POLICY
      : w.publicServices
        ? PUBLIC_LABOR_PAID_AS_EARNED_POLICY
        : PUBLIC_LABOR_POLICY,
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
    ...(posts ? { posts } : {}),
    ...(occupationPlaces ? { occupationPlaces } : {}),
    ...(occupationSeats ? { occupationSeats } : {}),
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
  if (p === null || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length > 0)
    return reject('invalid-leave-public-job-payload');
  const job = a.job;
  const publicJob =
    job !== null &&
    !hasPrivateEmployment(w, a.agentId) &&
    (Object.hasOwn(w.publicLabor?.configuration.occupationWages ?? {}, job) ||
      (w.publicEmployment?.revisions.at(-1)?.terms.occupations ?? []).some(
        (o) => o.occupationName === job,
      )) &&
    !Object.values(w.enterprises).some(
      (e) => e.status !== 'closed' && e.ownerAgentId === a.agentId && e.occupationName === job,
    );
  if (!publicJob || job === null) return reject(refusal('no-public-job-to-leave'));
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
/**
 * W4.F (P2-3): the actor owns an active private enterprise and the town's configuration keeps
 * owners off the initial public payroll. Always false in a town founded without the flag.
 */
export function ownsActiveEnterpriseOffPayroll(w: WorldProjection, actorId: string): boolean {
  if (w.publicLabor?.configuration.enterpriseOwnersExcluded !== true) return false;
  return Object.values(w.enterprises).some(
    (e) => e.status === 'active' && String(e.ownerAgentId) === actorId,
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
    ownsActiveEnterpriseOffPayroll(w, s.actorId)
  )
    return 'employment-ended' as const;
  const at = { ...w, clock: { ...w.clock, now: through } };
  if (
    a.locationId !== s.locationId ||
    w.transitByAgent?.[s.actorId] ||
    !mayEnterWorldPremises(at, s.actorId, s.locationId) ||
    worldPremisesUseUntil(at, s.actorId, s.locationId, 'entry', s.settledAt) <
      Math.min(through, s.until)
  )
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
      transactions: publicLaborTransactions(input.projection.publicLabor.process, input.events, id),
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
        c = state.configuration,
        usesPosts = servicePosts(state.process.policy),
        post = usesPosts
          ? postForOccupation(w.publicServices!.provision!.policy, p.occupationName)
          : undefined,
        servicePost =
          post === undefined
            ? undefined
            : c.posts?.find((candidate) => candidate.service === post.service);
      // v4: only a post that supplies a real service can do public work; the refusal names the
      // posts and places so the resident can move to one.
      if (usesPosts && !post)
        throw Error(
          `public-labor-requires-service-post:${(c.posts ?? [])
            .map(
              (candidate) =>
                `${candidate.service}: ${candidate.occupations.join(', ')} at ${candidate.locationIds.join(', ')}`,
            )
            .join('; ')}`,
        );
      if (p.recipeId !== undefined) throw Error('public-work-makes-no-firm-goods');
      if (
        p.enterpriseId !== undefined ||
        hasPrivateEmployment(w, a.agentId) ||
        a.job !== p.occupationName ||
        !Object.hasOwn(c.occupationWages, p.occupationName)
      )
        throw Error(refusal('current-public-employment-required'));
      if (ownsActiveEnterpriseOffPayroll(w, a.agentId))
        throw Error(refusal('public-labor-enterprise-owner'));
      const workplaceIds = servicePost
        ? servicePost.locationIds
        : (c.occupationPlaces?.[p.occupationName] ?? c.locationIds);
      if (
        !a.locationId ||
        !workplaceIds.includes(a.locationId) ||
        w.transitByAgent?.[a.agentId] ||
        !mayEnterWorldPremises(w, a.agentId, a.locationId)
      )
        throw Error(
          servicePost
            ? `actual-public-workplace-required:${servicePost.locationIds.join(',')}`
            : c.occupationPlaces
              ? `actual-public-workplace-required:${workplaceIds.join(',')}`
              : 'actual-public-workplace-required',
        );
      if ((w.activityTimeByAgent[a.agentId]?.availableAt ?? 0) > w.clock.now)
        throw Error('public-worker-busy');
      if (
        a.physiology.energy <= c.body.critical.energy ||
        a.physiology.health <= c.body.critical.health
      )
        throw Error('public-worker-physically-unavailable');
      if (
        worldPremisesUseUntil(w, a.agentId, a.locationId, 'entry') <
        w.clock.now + p.laborSeconds * 1000
      )
        throw Error('public-labor-entry-window-exceeded');
      const quotedWage = publicLaborQuotedWage(w, p.occupationName)!;
      const d = startPublicLabor({
        state: state.process,
        id: `public-work-${input.nextSequence}`,
        actorId: a.agentId,
        locationId: a.locationId,
        at: w.clock.now,
        durationMs: p.laborSeconds * 1000,
        // v4 never refuses for lack of money: the service account pays as the work happens.
        availableTreasuryCents: usesPosts
          ? 0
          : paidAsEarned(state.process.policy)
            ? spendableCents(w.treasury)
            : Math.floor(w.treasury ?? 0),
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
          ...(post ? { service: post.service } : {}),
        },
      });
      if (!d.accepted) throw Error(d.reason);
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
  const committedService =
    parsed.payload.type === 'PublicLaborCommitted'
      ? parsed.payload.payload.events.at(-1)?.session.terms.service
      : undefined;
  return [
    parsed.payload,
    makeMemoryEvent(input, 1, {
      summary: servicePosts(state.process.policy)
        ? input.command.type === 'AgentWork'
          ? `Started public work at the ${committedService ?? 'public service'}. The service account pays the wage as the work happens; when it is empty the unpaid time lapses (never owed) and you may keep working or stop.`
          : 'Stopped public work; what was paid is mine.'
        : paidAsEarned(state.process.policy)
          ? input.command.type === 'AgentWork'
            ? 'Started public work. The treasury pays the wage as the work happens; if public money runs out the work ends there and the unpaid part lapses.'
            : 'Stopped public work; what was paid is mine.'
          : input.command.type === 'AgentWork'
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
  // v4: the service account pays first, the treasury only if the provision terms allow a backstop;
  // v3: what the treasury can pay; v2 paid from the reserve.
  const usesPosts = servicePosts(process.policy),
    provision = w.publicServices?.provision,
    available = usesPosts
      ? {
          accountCents: spendableCents(publicServiceBalance(w, s.terms.service ?? '')),
          treasuryCents: provision?.policy.treasuryBackstop ? spendableCents(w.treasury) : 0,
        }
      : paidAsEarned(process.policy)
        ? spendableCents(w.treasury)
        : undefined;
  if (usesPosts && (!provision || !s.terms.service))
    throw Error('public-service-provision-required');
  const d = progressPublicLabor(process, s.id, input.from + body.workedMs, available);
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
  // v4 progress is never silent: a lapsed interval is still progress.
  if (!events.length) {
    if (usesPosts) return [];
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
 * who hold that public job now (a firm's owner or hand in a trade of the same name is not one).
 * Undefined: the post names no seats (recruitment is not capped by them).
 */
export function publicPostVacancies(w: WorldProjection, occupation: string): number | undefined {
  const seats = w.publicLabor?.configuration.occupationSeats?.[occupation];
  if (seats === undefined) return undefined;
  // A firm's people (its hands and its owner) hold a trade, never a public seat.
  const employed = new Set(
    Object.values(w.enterprises)
      .filter((e) => e.status !== 'closed')
      .flatMap((e) => [String(e.ownerAgentId), ...e.employeeAgentIds.map(String)]),
  );
  const holders = Object.values(w.agents).filter(
    (a) => a.job === occupation && !employed.has(String(a.agentId)),
  ).length;
  return Math.max(0, seats - holders);
}

/** Where a public occupation is worked: its posts, its own places, or any public workplace. */
export function publicPostPlaces(
  labor: NonNullable<WorldProjection['publicLabor']>['configuration'],
  occupation: string,
): readonly string[] {
  return (
    labor.posts
      ?.filter((post) => post.occupations.includes(occupation))
      .flatMap((post) => post.locationIds) ??
    labor.occupationPlaces?.[occupation] ??
    labor.locationIds
  );
}

/** Whether a public post worked at this place still has a seat to fill. */
export function publicPostOpenAt(w: WorldProjection, placeId: string): boolean {
  const labor = w.publicLabor?.configuration;
  return (
    labor !== undefined &&
    Object.keys(labor.occupationWages).some(
      (occupation) =>
        (publicPostVacancies(w, occupation) ?? 0) > 0 &&
        publicPostPlaces(labor, occupation).includes(placeId),
    )
  );
}
