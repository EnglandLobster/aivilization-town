/**
 * `gathering-v1` world sidecar: scheduled activities, attendance, game results and the town's
 * small-stake rule.
 *
 * The pure decisions live in `@aivilization/society` (`leisure.ts`). This module owns the committed
 * projection slice and the command handlers that turn those decisions into world events. Every
 * event carries the whole record after the change, so replay needs nothing but the events; money
 * and obligations are settled by the application layer through ordinary agreements/transfers.
 */
import {
  assertGathering,
  gatheringAttendeeIds,
  gatheringJoinRefusal,
  gatheringPlayRefusal,
  leisureStakeRefusal,
  settleCardsGame,
  GATHERING_VERSION,
  LEISURE_RULES_VERSION,
  type Gathering,
  type GatheringGameResult,
  type GatheringLinkedRecord,
  type GatheringTerms,
  type LeisureRuleTerms,
} from '@aivilization/society';
import { createEventEnvelope, refusal } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { readTownRule } from './townRules';
import { endResidentParticipation, reserveResidentParticipation } from './residentParticipation';

const LEISURE_STATE_VERSION = 'leisure-world-v1' as const;

export type LeisureWorldState = {
  readonly version: typeof LEISURE_STATE_VERSION;
  readonly gatherings: Readonly<Record<string, Gathering>>;
  /** Recorded card practice per resident, in hours. */
  readonly gameHours: Readonly<Record<string, number>>;
};

type WithLeisure = WorldProjection & { readonly leisure?: LeisureWorldState };

export function createInitialLeisureState(_terms: GatheringTerms, _at = 0): LeisureWorldState {
  void _terms;
  void _at;
  return {
    version: LEISURE_STATE_VERSION,
    gatherings: {},
    gameHours: {},
  };
}

export function readLeisureState(projection: WorldProjection): LeisureWorldState | undefined {
  return (projection as WithLeisure).leisure;
}

export function writeLeisureState(
  projection: WorldProjection,
  leisure: LeisureWorldState,
): WorldProjection {
  return { ...projection, leisure };
}

/** The small-stake rule read from the generic town-rule entry, or undefined when no rule exists. */
export function leisureRulesOf(projection: WorldProjection): LeisureRuleTerms | undefined {
  const value = readTownRule(projection, 'leisure.stakes');
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Readonly<Record<string, unknown>>;
  const mode = record['mode'];
  const maxStakeCents = record['maxStakeCents'];
  if (
    (mode !== 'allowed' && mode !== 'banned' && mode !== 'capped') ||
    typeof maxStakeCents !== 'number' ||
    !Number.isSafeInteger(maxStakeCents) ||
    maxStakeCents < 0
  )
    return undefined;
  return { version: LEISURE_RULES_VERSION, mode, maxStakeCents };
}

export function applyLeisureEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (
    event.type !== 'GatheringOpened' &&
    event.type !== 'GatheringCancelled' &&
    event.type !== 'GatheringJoined' &&
    event.type !== 'GatheringLeft' &&
    event.type !== 'GatheringPlayed' &&
    event.type !== 'GatheringLinked'
  )
    return undefined;
  const payloadGathering = event.payload.gathering;
  assertGathering(payloadGathering);
  const current =
    readLeisureState(projection) ??
    ({
      version: LEISURE_STATE_VERSION,
      gatherings: {},
      gameHours: {},
    } satisfies LeisureWorldState);
  let gameHours = current.gameHours;
  if (event.type === 'GatheringPlayed') {
    const result = payloadGathering.result;
    const earned = payloadGathering.game?.practiceHoursPerGame ?? 0;
    if (result !== undefined && earned > 0) {
      const nextHours: Record<string, number> = { ...gameHours };
      for (const player of result.players)
        nextHours[player.residentId] = (nextHours[player.residentId] ?? 0) + earned;
      gameHours = nextHours;
    }
  }
  return writeLeisureState(projection, {
    ...current,
    gatherings: {
      ...current.gatherings,
      [payloadGathering.gatheringId]: structuredClone(payloadGathering),
    },
    gameHours,
  });
}

export type LeisureCommand<T> = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId?: string;
  readonly payload: T;
};

export type LeisureCommandResult<T = unknown> =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly value: T }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): LeisureCommandResult<never> => ({
  status: 'rejected',
  reason,
});

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= 120 &&
  !/[\n\r]/u.test(value);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function envelope<TType extends WorldEvent['type']>(
  command: { readonly id: string; readonly simulationId: string; readonly issuedAt: number },
  type: TType,
  payload: Extract<WorldEvent, { readonly type: TType }>['payload'],
  sequence: number,
): Extract<WorldEvent, { readonly type: TType }> {
  // eslint-disable-next-line no-restricted-syntax -- validated event boundary: envelope type and payload share one key.
  return createEventEnvelope({
    id: `${command.id}:${type}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence,
  }) as unknown as Extract<WorldEvent, { readonly type: TType }>;
}

/** Open (schedule) a gathering at a place the host stands in now. */
export function handleOpenGatheringCommand(input: {
  readonly command: LeisureCommand<{
    readonly gatheringId?: string;
    readonly title: string;
    readonly placeId: string;
    readonly startsAt?: number;
    readonly durationMs?: number;
    readonly visibility?: string;
    readonly inviteeIds?: readonly string[];
    readonly game?: { readonly stakeCents: number };
  }>;
  readonly projection: WorldProjection;
  readonly terms: GatheringTerms;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering }> {
  const { command, projection, terms } = input;
  void terms;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const agent = projection.agents[actorId];
  if (agent === undefined || agent.locationId === null)
    return rejected(refusal('gathering:not-at-place'));
  const p = command.payload;
  if (!isRecord(p)) return rejected('gathering:payload');
  if (!isText(p.title)) return rejected('gathering:title');
  if (!isName(p.placeId)) return rejected('gathering:place');
  if (agent.locationId !== p.placeId) return rejected(refusal('gathering:not-here'));
  const location = projection.locations[p.placeId];
  if (location === undefined) return rejected('gathering:unknown-place');
  if (location.kind === 'residence') return rejected(refusal('gathering:not-public-place'));
  const startsAt = p.startsAt ?? command.issuedAt;
  if (!isTime(startsAt) || startsAt < command.issuedAt) return rejected('gathering:starts-at');
  const durationMs = p.durationMs ?? terms.defaultDurationMs;
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs < terms.minDurationMs ||
    durationMs > terms.maxDurationMs
  )
    return rejected('gathering:duration');
  const endsAt = startsAt + durationMs;
  if (!Number.isSafeInteger(endsAt)) return rejected('gathering:duration');
  const visibility = p.visibility ?? 'public';
  if (visibility !== 'public' && visibility !== 'invited') return rejected('gathering:visibility');
  const inviteeIds = p.inviteeIds ?? [];
  if (
    !Array.isArray(inviteeIds) ||
    inviteeIds.length > terms.maxInvitees ||
    inviteeIds.some((id) => !isName(id) || id === actorId)
  )
    return rejected('gathering:invitees');
  if (new Set(inviteeIds).size !== inviteeIds.length) return rejected('gathering:invitees');
  if (visibility === 'invited' && inviteeIds.length === 0) return rejected('gathering:invitees');
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return rejected('gathering:not-enabled');
  let game: Gathering['game'];
  let maxParticipants = terms.maxParticipants;
  if (p.game !== undefined) {
    if (!isRecord(p.game) || typeof p.game.stakeCents !== 'number')
      return rejected('gathering:game');
    const stakeCents = p.game.stakeCents;
    if (!Number.isSafeInteger(stakeCents) || stakeCents < 0) return rejected('gathering:stake');
    const ruleRefusal = leisureStakeRefusal(leisureRulesOf(projection), stakeCents);
    if (ruleRefusal !== undefined) return rejected(ruleRefusal);
    game = {
      version: terms.game.version,
      stakeCents,
      minPlayers: terms.game.minPlayers,
      maxPlayers: terms.game.maxPlayers,
      skillEdge: terms.game.skillEdge,
      practiceHoursPerGame: terms.game.practiceHoursPerGame,
    };
    maxParticipants = terms.game.maxPlayers;
  }
  const gatheringId = isName(p.gatheringId) ? p.gatheringId : `g-${command.id}`;
  if (leisure.gatherings[gatheringId] !== undefined)
    return rejected(`gathering:duplicate:${gatheringId}`);
  const gathering: Gathering = {
    version: GATHERING_VERSION,
    gatheringId,
    hostId: actorId,
    title: p.title,
    placeId: p.placeId,
    startsAt,
    endsAt,
    visibility,
    ...(visibility === 'invited' && Array.isArray(inviteeIds)
      ? { inviteeIds: inviteeIds.map(String) }
      : {}),
    maxParticipants,
    attendees: [],
    status: 'scheduled',
    openedAt: command.issuedAt,
    linkedRecords: {},
    ...(game === undefined ? {} : { game }),
  };
  const event = envelope(command, 'GatheringOpened', { gathering }, input.nextSequence);
  return { status: 'accepted', events: [event], value: { gathering } };
}

/** Join a gathering at its place, reserving the attendee's body time until it ends. */
export function handleJoinGatheringCommand(input: {
  readonly command: LeisureCommand<{ readonly gatheringId: string }>;
  readonly projection: WorldProjection;
  readonly terms: GatheringTerms;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering }> {
  const { command, projection, terms } = input;
  void terms;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const agent = projection.agents[actorId];
  if (agent === undefined || agent.locationId === null)
    return rejected(refusal('gathering:not-at-place'));
  const gatheringId = command.payload?.gatheringId;
  if (!isName(gatheringId)) return rejected('gathering:id');
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return rejected('gathering:not-enabled');
  const gathering = leisure.gatherings[gatheringId];
  if (gathering === undefined) return rejected(`gathering:unknown:${gatheringId}`);
  if (agent.locationId !== gathering.placeId) return rejected(refusal('gathering:not-here'));
  if (projection.transitByAgent?.[actorId] !== undefined) return rejected('gathering:in-transit');
  const refused = gatheringJoinRefusal(
    gathering,
    actorId,
    command.issuedAt,
    terms,
    leisureRulesOf(projection),
  );
  if (refused !== undefined) return rejected(refused);
  const active = gathering.attendees.filter((a) => a.leftAt === undefined);
  if (active.length >= gathering.maxParticipants) return rejected(refusal('gathering:full'));
  if ((projection.activityTimeByAgent[actorId]?.availableAt ?? 0) > command.issuedAt)
    return rejected('gathering:busy');
  const participation = reserveResidentParticipation({
    projection,
    actorId,
    locationId: gathering.placeId,
    until: gathering.endsAt,
    simulationId: command.simulationId,
    requestId: `${command.id}:join`,
    nextSequence: input.nextSequence,
  });
  const next: Gathering = {
    ...gathering,
    attendees: [...gathering.attendees, { residentId: actorId, joinedAt: command.issuedAt }],
  };
  const joined = envelope(command, 'GatheringJoined', { gathering: next }, input.nextSequence + 1);
  return { status: 'accepted', events: [participation, joined], value: { gathering: next } };
}

/** Leave a gathering early, releasing only the time reservation this attendance created. */
export function handleLeaveGatheringCommand(input: {
  readonly command: LeisureCommand<{ readonly gatheringId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering }> {
  const { command, projection } = input;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const gatheringId = command.payload?.gatheringId;
  if (!isName(gatheringId)) return rejected('gathering:id');
  const leisure = readLeisureState(projection);
  const gathering = leisure?.gatherings[gatheringId];
  if (gathering === undefined) return rejected(`gathering:unknown:${gatheringId}`);
  const attendee = gathering.attendees.find(
    (entry) => entry.residentId === actorId && entry.leftAt === undefined,
  );
  if (attendee === undefined) return rejected(refusal('gathering:not-attending'));
  const events: WorldEvent[] = [];
  const activity = projection.activityTimeByAgent[actorId];
  if (
    activity !== undefined &&
    activity.commandType === 'ResidentParticipate' &&
    activity.startedAt === attendee.joinedAt &&
    activity.availableAt === gathering.endsAt &&
    command.issuedAt >= activity.startedAt &&
    command.issuedAt < activity.availableAt
  ) {
    events.push(
      endResidentParticipation({
        projection,
        actorId,
        startedAt: activity.startedAt,
        expectedUntil: gathering.endsAt,
        simulationId: command.simulationId,
        requestId: `${command.id}:leave`,
        nextSequence: input.nextSequence,
      }),
    );
  }
  const next: Gathering = {
    ...gathering,
    attendees: gathering.attendees.map((entry) =>
      entry.residentId === actorId && entry.leftAt === undefined
        ? { ...entry, leftAt: command.issuedAt }
        : entry,
    ),
  };
  events.push(
    envelope(command, 'GatheringLeft', { gathering: next }, input.nextSequence + events.length),
  );
  return { status: 'accepted', events, value: { gathering: next } };
}

/** Link a record that paid for the gathering; only the host may link, and never money itself. */
export function handleLinkGatheringCommand(input: {
  readonly command: LeisureCommand<{
    readonly gatheringId: string;
    readonly kind: string;
    readonly recordId: string;
  }>;
  readonly projection: WorldProjection;
  readonly terms: GatheringTerms;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering }> {
  const { command, projection } = input;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const p = command.payload;
  if (!isRecord(p)) return rejected('gathering:payload');
  const gatheringId = p.gatheringId;
  if (!isName(gatheringId)) return rejected('gathering:id');
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return rejected('gathering:not-enabled');
  const gathering = leisure.gatherings[gatheringId];
  if (gathering === undefined) return rejected(`gathering:unknown:${gatheringId}`);
  if (gathering.hostId !== actorId) return rejected('gathering:organizer-required');
  if (gathering.status !== 'scheduled') return rejected(refusal('gathering:closed'));
  const kind = p.kind;
  if (kind !== 'agreement' && kind !== 'service-order' && kind !== 'transfer' && kind !== 'other')
    return rejected('gathering:link');
  if (!isName(p.recordId)) return rejected('gathering:link');
  const links = gathering.linkedRecords ?? {};
  if (links[p.recordId] !== undefined) return rejected('gathering:already-linked');
  const link: GatheringLinkedRecord = {
    kind: kind,
    recordId: p.recordId,
    linkedBy: actorId,
    at: command.issuedAt,
  };
  const next: Gathering = {
    ...gathering,
    openedAt: gathering.openedAt ?? gathering.startsAt,
    linkedRecords: { ...links, [link.recordId]: link },
  };
  const event = envelope(command, 'GatheringLinked', { gathering: next }, input.nextSequence);
  return { status: 'accepted', events: [event], value: { gathering: next } };
}

/** Cancel a scheduled gathering as its host and release the body time joined attendees reserved. */
export function handleCancelGatheringCommand(input: {
  readonly command: LeisureCommand<{ readonly gatheringId: string }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering }> {
  const { command, projection } = input;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const gatheringId = command.payload?.gatheringId;
  if (!isName(gatheringId)) return rejected('gathering:id');
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return rejected('gathering:not-enabled');
  const gathering = leisure.gatherings[gatheringId];
  if (gathering === undefined) return rejected(`gathering:unknown:${gatheringId}`);
  if (gathering.hostId !== actorId) return rejected('gathering:organizer-required');
  if (gathering.status === 'cancelled') return rejected(refusal('gathering:cancelled'));
  if (gathering.status !== 'scheduled') return rejected(refusal('gathering:closed'));
  const events: WorldEvent[] = [];
  for (const attendee of gathering.attendees) {
    if (attendee.leftAt !== undefined) continue;
    const activity = projection.activityTimeByAgent[attendee.residentId];
    if (
      activity !== undefined &&
      activity.commandType === 'ResidentParticipate' &&
      activity.startedAt === attendee.joinedAt &&
      activity.availableAt === gathering.endsAt &&
      command.issuedAt >= activity.startedAt &&
      command.issuedAt < activity.availableAt
    ) {
      events.push(
        endResidentParticipation({
          projection,
          actorId: attendee.residentId,
          startedAt: activity.startedAt,
          expectedUntil: gathering.endsAt,
          simulationId: command.simulationId,
          requestId: `${command.id}:cancel:${attendee.residentId}`,
          nextSequence: input.nextSequence + events.length,
        }),
      );
    }
  }
  const next: Gathering = {
    ...gathering,
    status: 'cancelled',
    cancelledBy: actorId,
    cancelledAt: command.issuedAt,
  };
  events.push(
    envelope(
      command,
      'GatheringCancelled',
      { gathering: next },
      input.nextSequence + events.length,
    ),
  );
  return { status: 'accepted', events, value: { gathering: next } };
}

/** Settle a card table: deterministic random + practice result, zero-sum deltas. */
export function handlePlayGatheringCommand(input: {
  readonly command: LeisureCommand<{ readonly gatheringId: string }>;
  readonly projection: WorldProjection;
  readonly terms: GatheringTerms;
  readonly seed: string;
  readonly nextSequence: number;
}): LeisureCommandResult<{ readonly gathering: Gathering; readonly result: GatheringGameResult }> {
  const { command, projection, terms } = input;
  void terms;
  const actorId = command.actorId;
  if (!isName(actorId)) return rejected('gathering:actor');
  const gatheringId = command.payload?.gatheringId;
  if (!isName(gatheringId)) return rejected('gathering:id');
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return rejected('gathering:not-enabled');
  const gathering = leisure.gatherings[gatheringId];
  if (gathering === undefined) return rejected(`gathering:unknown:${gatheringId}`);
  const presentIds = Object.values(projection.agents)
    .filter(
      (agent) =>
        agent.locationId === gathering.placeId &&
        projection.transitByAgent?.[agent.agentId] === undefined,
    )
    .map((agent) => agent.agentId);
  const decision = gatheringPlayRefusal(
    gathering,
    actorId,
    command.issuedAt,
    presentIds,
    leisureRulesOf(projection),
  );
  if ('refusal' in decision) return rejected(decision.refusal);
  const game = gathering.game!;
  if (!(game.minPlayers <= decision.players.length && decision.players.length <= game.maxPlayers))
    return rejected('gathering:not-enough-players');
  const result = settleCardsGame({
    gatheringId,
    seed: input.seed,
    players: decision.players.map((residentId) => ({
      residentId,
      skillHours: leisure.gameHours[residentId] ?? 0,
    })),
    stakeCents: game.stakeCents,
    skillEdge: game.skillEdge,
    practiceHoursPerGame: game.practiceHoursPerGame,
    at: command.issuedAt,
  });
  const next: Gathering = {
    ...gathering,
    status: 'settled',
    result,
  };
  const events: WorldEvent[] = [
    envelope(command, 'GatheringPlayed', { gathering: next }, input.nextSequence),
  ];
  return { status: 'accepted', events, value: { gathering: next, result } };
}

/** The gatherings a resident can read: public ones, invited ones for invitees/host, plus own. */
export function visibleGatheringsFor(
  projection: WorldProjection,
  residentId: string,
): readonly Gathering[] {
  const leisure = readLeisureState(projection);
  if (leisure === undefined) return [];
  return Object.values(leisure.gatherings)
    .filter(
      (gathering) =>
        gathering.visibility === 'public' ||
        gathering.hostId === residentId ||
        gathering.inviteeIds?.includes(residentId) === true ||
        gatheringAttendeeIds(gathering).includes(residentId),
    )
    .sort(
      (left, right) =>
        left.startsAt - right.startsAt || left.gatheringId.localeCompare(right.gatheringId, 'en'),
    );
}
