/**
 * Generation-2 leisure feature operations (`gathering-v1`).
 *
 * Every operation reads committed state, asks the owning domain's pure decision or world handler,
 * and returns one commit. Card-game results settle through ordinary agreements-v1 records and
 * balanced `ResidentAgreementSettled` transfers; a player who cannot pay at once gets an ordinary
 * money obligation due now, which the clock settles when able and marks defaulted after its grace.
 */
import {
  EMPTY_AGREEMENTS_STATE,
  applyAgreementEvents,
  type Agreement,
  type AgreementEvent,
  type Obligation,
} from '@aivilization/agreements';
import type { Gathering } from '@aivilization/society';
import { agreementSettlementEvent, applyWorldEvent } from '@aivilization/world';
import { yuanText } from './units/humanUnits';
import {
  handleCancelGatheringCommand,
  handleJoinGatheringCommand,
  handleLeaveGatheringCommand,
  handleLinkGatheringCommand,
  handleOpenGatheringCommand,
  handlePlayGatheringCommand,
  leisureRulesOf,
  readLeisureState,
  visibleGatheringsFor,
} from '@aivilization/world';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { nextAgreementId } from './agreements/agreementIds';
import type { OpenSocietyEffects } from './types';

export const LEISURE_FEATURE_OPERATION_KEYS = {
  'activity.open': 'gathering-v1',
  'activity.join': 'gathering-v1',
  'activity.attend': 'gathering-v1',
  'activity.leave': 'gathering-v1',
  'activity.play': 'gathering-v1',
  'activity.link': 'gathering-v1',
  'activity.cancel': 'gathering-v1',
  'activity.read': 'gathering-v1',
} as const;
export type LeisureFeatureOperation = keyof typeof LEISURE_FEATURE_OPERATION_KEYS;

export function isLeisureFeatureOperation(name: string): name is LeisureFeatureOperation {
  return Object.hasOwn(LEISURE_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({
  kind: 'commit',
  capability,
  effects,
  data,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

function command<T>(context: FeatureOperationContext, payload: T) {
  return {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId: context.actorId,
    payload,
  };
}

function activityOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.gen2?.activities;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isRecord(p)) return refuse('gathering:payload');
  const rawTitle = p['title'];
  if (typeof rawTitle !== 'string' || rawTitle.trim() === '') return refuse('gathering:title');
  const title = rawTitle.trim();
  const rawPlace = p['placeId'];
  const placeId = isName(rawPlace)
    ? rawPlace
    : (context.state.world.agents[context.actorId]?.locationId ?? undefined);
  if (placeId === undefined) return refuse('gathering:place');
  const startsAt = p['startsAt'] ?? context.state.world.clock.now;
  if (!isTime(startsAt)) return refuse('gathering:starts-at');
  const rawDurationMs = p['durationMs'];
  let durationMs: number | undefined;
  if (rawDurationMs !== undefined) {
    if (!isWhole(rawDurationMs)) return refuse('gathering:duration');
    durationMs = rawDurationMs;
  }
  const visibility = p['visibility'];
  if (visibility !== undefined && typeof visibility !== 'string')
    return refuse('gathering:visibility');
  const inviteeIds = p['inviteeIds'];
  if (
    inviteeIds !== undefined &&
    (!Array.isArray(inviteeIds) || inviteeIds.some((id) => !isName(id)))
  )
    return refuse('gathering:invitees');
  const rawEndsAt = p['endsAt'];
  if (durationMs === undefined && rawEndsAt !== undefined) {
    if (!isTime(rawEndsAt) || rawEndsAt <= startsAt) return refuse('gathering:duration');
    durationMs = rawEndsAt - startsAt;
  }
  const gatheringId = p['gatheringId'] ?? p['activityId'];
  if (gatheringId !== undefined && !isName(gatheringId)) return refuse('gathering:id');
  const game = p['game'];
  if (game !== undefined && !isRecord(game)) return refuse('gathering:game');
  const handled = handleOpenGatheringCommand({
    command: command(context, {
      ...(gatheringId === undefined ? {} : { gatheringId }),
      title,
      placeId,
      startsAt,
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(visibility === undefined ? {} : { visibility }),
      ...(inviteeIds === undefined ? {} : { inviteeIds: inviteeIds as string[] }),
      ...(game === undefined ? {} : { game: game as { stakeCents: number } }),
    }),
    projection: context.state.world,
    terms,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  // An immediate activity starts with its host already attending: the host is here and idle,
  // and opening an event is taking part in it, not standing outside an empty shell.
  const opened = handled.value.gathering;
  const now = context.state.world.clock.now;
  let events = handled.events;
  let gathering = opened;
  if (opened.startsAt <= now) {
    const afterOpen = handled.events.reduce(
      (projection, event) => applyWorldEvent(projection, event),
      context.state.world,
    );
    const joined = handleJoinGatheringCommand({
      command: command(context, { gatheringId: opened.gatheringId }),
      projection: afterOpen,
      terms,
      nextSequence: context.state.worldSequence + events.length + 1,
    });
    if (joined.status === 'accepted') {
      events = [...events, ...joined.events];
      gathering = joined.value.gathering;
    }
  }
  return commit(
    'feature.activity-open',
    { worldEvents: sequenced(context, events) },
    { gathering },
  );
}

function gatheringIdOf(context: FeatureOperationContext): string | undefined {
  const raw = context.payload['gatheringId'] ?? context.payload['activityId'];
  return isName(raw) ? raw : undefined;
}

function activityJoin(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.gen2?.activities;
  if (terms === undefined) return refuse('feature-not-defined');
  const gatheringId = gatheringIdOf(context);
  if (gatheringId === undefined) return refuse('gathering:id');
  const handled = handleJoinGatheringCommand({
    command: command(context, { gatheringId }),
    projection: context.state.world,
    terms,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return commit(
    'feature.activity-join',
    { worldEvents: sequenced(context, handled.events) },
    { gathering: handled.value.gathering },
  );
}

function activityLeave(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.gen2?.activities === undefined) return refuse('feature-not-defined');
  const gatheringId = gatheringIdOf(context);
  if (gatheringId === undefined) return refuse('gathering:id');
  const handled = handleLeaveGatheringCommand({
    command: command(context, { gatheringId }),
    projection: context.state.world,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return commit(
    'feature.activity-leave',
    { worldEvents: sequenced(context, handled.events) },
    { gathering: handled.value.gathering },
  );
}

function acceptedAgreement(input: {
  readonly id: string;
  readonly loserId: string;
  readonly winnerId: string;
  readonly amountCents: number;
  readonly due?: number;
  readonly at: number;
  readonly text: string;
  readonly expiresAt: number;
}): Agreement {
  return {
    id: input.id,
    proposerId: input.loserId,
    counterpartyIds: [input.winnerId],
    text: input.text,
    legs: [
      {
        kind: 'pay',
        from: input.loserId,
        to: input.winnerId,
        amountCents: input.amountCents,
        ...(input.due === undefined ? {} : { due: input.due }),
      },
    ],
    status: 'accepted',
    proposedAt: input.at,
    decidedAt: input.at,
    expiresAt: input.expiresAt,
  };
}

function activityPlay(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.gen2?.activities;
  if (terms === undefined) return refuse('feature-not-defined');
  const gatheringId = gatheringIdOf(context);
  if (gatheringId === undefined) return refuse('gathering:id');
  const handled = handlePlayGatheringCommand({
    command: command(context, { gatheringId }),
    projection: context.state.world,
    terms,
    seed: `${context.manifest.seed}:${context.manifest.simulationId}`,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  const agreementsState = context.state.agreements ?? EMPTY_AGREEMENTS_STATE;
  if (context.state.agreements === undefined) return refuse('agreements-not-enabled');
  const agreementTerms = context.definition.gen2?.agreements;
  const dayLengthMs =
    (context.manifest.worldPolicies as { readonly calendar?: { readonly dayLengthMs?: number } })
      .calendar?.dayLengthMs ?? 86_400_000;
  const hourMs = dayLengthMs / 24;
  const rules = {
    defaultProposalMs: (agreementTerms?.defaultProposalHours ?? 24) * hourMs,
    graceMs: (agreementTerms?.defaultGraceHours ?? 24) * hourMs,
  };
  const now = context.state.world.clock.now;
  const { result, gathering } = handled.value;
  const events: AgreementEvent[] = [];
  let agreements = agreementsState;
  const worldEvents = [...sequenced(context, handled.events)];
  for (const player of result.players) {
    if (player.deltaCents >= 0) continue;
    const amountCents = -player.deltaCents;
    const loserId = player.residentId;
    const winnerId = result.winnerId;
    const agreementId = nextAgreementId(agreements);
    const text = `牌局「${gathering.title}」输给对手：每人输赢 ${yuanText(amountCents)}`;
    const loserBalance = context.state.world.agents[loserId]?.balance ?? 0;
    const canPayNow = loserBalance >= amountCents;
    if (canPayNow) {
      const agreement = acceptedAgreement({
        id: agreementId,
        loserId,
        winnerId,
        amountCents,
        at: now,
        text,
        expiresAt: now + rules.defaultProposalMs,
      });
      events.push({ type: 'AgreementChanged', change: 'accepted', agreement });
      agreements = applyAgreementEvents(agreements, [
        { type: 'AgreementChanged', change: 'accepted', agreement },
      ]);
      const settled = agreementSettlementEvent({
        projection: context.state.world,
        ref: agreementId,
        reason: 'agreement-leg',
        transfers: [{ from: loserId, to: winnerId, amount: amountCents }],
        requestId: `${context.requestId}:game:${agreementId}`,
        simulationId: context.manifest.simulationId,
        nextSequence: context.state.worldSequence + worldEvents.length + 1,
      });
      if (!settled.accepted) return refuse(`gathering:settlement:${settled.reason}`);
      worldEvents.push(settled.event);
    } else {
      const dueAt = now;
      const agreement = acceptedAgreement({
        id: agreementId,
        loserId,
        winnerId,
        amountCents,
        due: dueAt,
        at: now,
        text,
        expiresAt: now + rules.defaultProposalMs,
      });
      const obligation: Obligation = {
        id: `${agreementId}.1`,
        source: { kind: 'agreement', id: agreementId },
        debtorId: loserId,
        creditorId: winnerId,
        content: { kind: 'money', amountCents },
        dueAt,
        graceUntil: dueAt + rules.graceMs,
        status: 'open',
        createdAt: now,
      };
      events.push(
        { type: 'AgreementChanged', change: 'accepted', agreement },
        { type: 'ObligationChanged', change: 'created', obligation },
      );
      agreements = applyAgreementEvents(agreements, [
        { type: 'AgreementChanged', change: 'accepted', agreement },
        { type: 'ObligationChanged', change: 'created', obligation },
      ]);
    }
  }
  return commit(
    'feature.activity-play',
    {
      worldEvents,
      agreementEvents: events,
    },
    {
      gathering,
      result,
      rule: leisureRulesOf(context.state.world),
    },
  );
}

/** The next instant a scheduled card table reaches its end and should settle. */
export function nextGatheringSettlementBoundary(
  world: FeatureOperationContext['state']['world'],
): number | undefined {
  const leisure = readLeisureState(world);
  if (leisure === undefined) return undefined;
  const now = world.clock.now;
  let next: number | undefined;
  for (const gathering of Object.values(leisure.gatherings)) {
    if (gathering.status !== 'scheduled' || gathering.game === undefined) continue;
    if (gathering.endsAt <= now) continue;
    if (next === undefined || gathering.endsAt < next) next = gathering.endsAt;
  }
  return next;
}

/** Card tables whose end instant has arrived, with the first present attendee to settle them. */
export function dueGatheringSettlements(
  world: FeatureOperationContext['state']['world'],
): readonly { readonly gatheringId: string; readonly actorId: string }[] {
  const leisure = readLeisureState(world);
  if (leisure === undefined) return [];
  const now = world.clock.now;
  const due: { readonly gatheringId: string; readonly actorId: string }[] = [];
  for (const gathering of Object.values(leisure.gatherings).sort(
    (left, right) =>
      left.endsAt - right.endsAt || left.gatheringId.localeCompare(right.gatheringId, 'en'),
  )) {
    if (gathering.status !== 'scheduled' || gathering.game === undefined) continue;
    if (gathering.endsAt > now || gathering.startsAt > now) continue;
    const actorId = gathering.attendees.find((attendee) => {
      if (attendee.leftAt !== undefined) return false;
      const agent = world.agents[attendee.residentId];
      return (
        agent !== undefined &&
        agent.locationId === gathering.placeId &&
        world.transitByAgent?.[attendee.residentId] === undefined
      );
    })?.residentId;
    if (actorId !== undefined) due.push({ gatheringId: gathering.gatheringId, actorId });
  }
  return due;
}

function activityLink(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.gen2?.activities;
  if (terms === undefined) return refuse('feature-not-defined');
  const gatheringId = gatheringIdOf(context);
  if (gatheringId === undefined) return refuse('gathering:id');
  const kind = context.payload['kind'];
  const recordId = context.payload['recordId'];
  if (typeof recordId !== 'string' || recordId.trim() !== recordId || recordId.length === 0)
    return refuse('gathering:link');
  const handled = handleLinkGatheringCommand({
    command: command(context, {
      gatheringId,
      kind: typeof kind === 'string' ? kind : '',
      recordId,
    }),
    projection: context.state.world,
    terms,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return commit(
    'feature.activity-link',
    { worldEvents: sequenced(context, handled.events) },
    { gathering: handled.value.gathering },
  );
}

function activityCancel(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.gen2?.activities === undefined) return refuse('feature-not-defined');
  const gatheringId = gatheringIdOf(context);
  if (gatheringId === undefined) return refuse('gathering:id');
  const handled = handleCancelGatheringCommand({
    command: command(context, { gatheringId }),
    projection: context.state.world,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return commit(
    'feature.activity-cancel',
    { worldEvents: sequenced(context, handled.events) },
    { gathering: handled.value.gathering },
  );
}

function activityRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.gen2?.activities === undefined) return refuse('feature-not-defined');
  const leisure = readLeisureState(context.state.world);
  if (leisure === undefined) return refuse('gathering:not-enabled');
  const id = gatheringIdOf(context);
  const visible = visibleGatheringsFor(context.state.world, context.actorId);
  if (id !== undefined) {
    const found = leisure.gatherings[id];
    if (found === undefined) return refuse(`gathering:unknown:${id}`);
    if (!visible.some((gathering) => gathering.gatheringId === id))
      return refuse('gathering:not-visible');
    return read(found);
  }
  const items: readonly Gathering[] = visible.slice(0, 20);
  return read({ items, total: visible.length });
}

const OPERATIONS: Readonly<
  Record<LeisureFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'activity.open': activityOpen,
  'activity.join': activityJoin,
  'activity.attend': activityJoin,
  'activity.leave': activityLeave,
  'activity.play': activityPlay,
  'activity.link': activityLink,
  'activity.cancel': activityCancel,
  'activity.read': activityRead,
};

export function runLeisureFeatureOperation(
  operation: LeisureFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
