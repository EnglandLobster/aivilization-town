/**
 * Mail about people between two towns (`migration/people.ts` in society says what passes). One fact
 * sends a piece of mail and one receives it. Money leaves the purse here and reaches the purse there
 * by the transactions the facts carry; a purse here whose owner lives elsewhere is emptied to where
 * they live, but for money that came for a debt still open here.
 */
import {
  canonicalJsonDigest,
  CIV_ENVELOPE_VERSION,
  civEnvelopeId,
  createEventEnvelope,
  type CivEnvelope,
} from '@aivilization/sim-core';
import {
  debtsToSend,
  type AnswerElsewhere,
  type AffairElsewhere,
  type DebtElsewhere,
  type KnownPerson,
  type PaidBy,
  type TownMailKind,
  type TownMailPayload,
} from '@aivilization/society';
import type { WorldEvent } from '../events';
import type { CivFederationTerms } from '../interTownTradeTerms';
import { interTownMoneyIn, interTownMoneyOut } from '../interTownAccounting';
import { applyWorldEvent, type WorldProjection } from '../projection';
import { isAtHomeHere, livesInTown, readCivPresence } from '../civPresence';
import { civRouteTo, readCivMigration } from './migration';

export type TownMailContext = {
  readonly projection: WorldProjection;
  readonly federation: CivFederationTerms;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** One debt elsewhere as it stood when money was sent for it: changed terms are another call. */
export const debtKey = (townId: string, { id, amountCents, dueAt }: DebtElsewhere): string =>
  `${townId}|${id}|${amountCents}|${dueAt}`;

/** Something elsewhere that somebody has answered. */
export const answerKey = (townId: string, personId: string, ref: string): string =>
  `${townId}|${personId}|${ref}`;

/** When somebody who has left for another town is there; 0 for everybody else. */
function arrivalOf(projection: WorldProjection, personId: string): number {
  const journeyId = readCivPresence(projection)?.residents[personId]?.journeyId;
  return journeyId === undefined
    ? 0
    : (readCivMigration(projection)?.journeys[journeyId]?.journey.arrivesAt ?? 0);
}

/** One piece of mail, posted now; it takes the road's own time for messages. */
export function townMailSentEvent<TKind extends TownMailKind>(
  context: TownMailContext & {
    readonly kind: TKind;
    readonly toTown: string;
    readonly payload: TownMailPayload[TKind];
    /** The debt there this money is for (`debtKey`). */
    readonly settles?: string;
  },
): WorldEvent {
  const { federation, projection, nextSequence, toTown, kind, payload, requestId } = context;
  const at = projection.clock.now;
  const route = civRouteTo(federation, toTown);
  if (route === undefined) throw new Error(`town-mail-no-route:${toTown}`);
  const envelope: CivEnvelope = {
    version: CIV_ENVELOPE_VERSION,
    envelopeId: civEnvelopeId(federation.civilizationId, federation.townId, toTown, nextSequence),
    civilizationId: federation.civilizationId,
    kind,
    fromTown: federation.townId,
    toTown,
    channelSeq: nextSequence,
    sentAt: at,
    // Whoever is still on the road there is not found before they arrive.
    deliverAt: Math.max(at + route.messageLatencyMs, arrivalOf(projection, payload.personId)),
    payload,
  };
  const money = kind === 'people.money' ? (payload as TownMailPayload['people.money']) : undefined;
  return createEventEnvelope({
    id: `${requestId}:TownMailSent:${nextSequence}`,
    simulationId: context.simulationId,
    commandId: requestId,
    type: 'TownMailSent' as const,
    occurredAt: at,
    sequence: nextSequence,
    payload: {
      envelope,
      ...(money === undefined
        ? {}
        : { transactions: interTownMoneyOut(envelope.envelopeId, money, toTown) }),
      ...(context.settles === undefined ? {} : { settles: context.settles }),
      at,
    },
  });
}

/** A piece of mail reaches this town. */
export function townMailCameEvent(
  context: TownMailContext & { readonly envelope: CivEnvelope },
): WorldEvent {
  const { envelope, projection, requestId } = context;
  const at = projection.clock.now;
  const money =
    envelope.kind === 'people.money'
      ? (envelope.payload as TownMailPayload['people.money'])
      : undefined;
  return createEventEnvelope({
    id: `${requestId}:TownMailCame`,
    simulationId: context.simulationId,
    commandId: requestId,
    type: 'TownMailCame' as const,
    occurredAt: at,
    sequence: context.nextSequence,
    payload: {
      envelopeId: envelope.envelopeId,
      kind: envelope.kind as TownMailKind,
      fromTown: envelope.fromTown,
      mail: envelope.payload,
      ...(money === undefined
        ? {}
        : {
            transactions: interTownMoneyIn(
              projection,
              envelope.envelopeId,
              money,
              envelope.fromTown,
            ),
          }),
      at,
    },
  });
}

/**
 * What this town posts of its own accord now: to each person's town what they have not settled
 * here, when it changed, and the money that came for them; and home, for whoever lives here, the
 * money for what falls due there.
 */
export function townMailDue(
  context: TownMailContext & {
    /** What somebody who lives elsewhere has not settled here. */
    readonly affairsOf: (personId: string) => readonly AffairElsewhere[];
    /** Who gave them money here since it was last sent on. */
    readonly paidByOf: (personId: string, since: number) => readonly PaidBy[];
  },
): readonly WorldEvent[] {
  const events: WorldEvent[] = [];
  let { projection } = context;
  const post = <TKind extends TownMailKind>(
    kind: TKind,
    toTown: string,
    payload: TownMailPayload[TKind],
    settles?: string,
  ) => {
    const event = townMailSentEvent({
      ...context,
      projection,
      nextSequence: context.nextSequence + events.length,
      kind,
      toTown,
      payload,
      ...(settles === undefined ? {} : { settles }),
    });
    projection = applyWorldEvent(projection, event);
    events.push(event);
  };
  const people = () => readCivMigration(projection)?.people;
  for (const personId of Object.keys(projection.agents).sort()) {
    const townId = livesInTown(projection, personId);
    if (townId === undefined) continue;
    const affairs = context.affairsOf(personId);
    const told = people()?.told[personId];
    if (told === undefined ? affairs.length > 0 : told !== canonicalJsonDigest(affairs))
      post('people.affairs', townId, { personId, affairs });
    const held = Object.entries(people()?.held[personId] ?? {})
      .filter(([id]) => affairs.some((one) => one.id === id))
      .reduce((sum, [, cents]) => sum + cents, 0);
    const amountCents = Math.floor(projection.agents[personId]!.balance) - held;
    if (amountCents > 0) {
      const paidBy = context.paidByOf(personId, people()?.sentOnAt[personId] ?? 0);
      post('people.money', townId, {
        personId,
        amountCents,
        ...(paidBy.length === 0 ? {} : { paidBy }),
      });
    }
  }
  for (const [personId, byTown] of Object.entries(people()?.affairs ?? {}).sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (projection.agents[personId] === undefined || !isAtHomeHere(projection, personId)) continue;
    for (const [townId, affairs] of Object.entries(byTown).sort(([a], [b]) => (a < b ? -1 : 1)))
      for (const { debt, amountCents } of debtsToSend({
        affairs,
        isSent: (one) => people()?.sent[debtKey(townId, one)] === true,
        cashCents: projection.agents[personId]!.balance,
        now: projection.clock.now,
        // There before the hour it is taken: the road, and the hour between two looks at the towns.
        latencyMs:
          (civRouteTo(context.federation, townId)?.messageLatencyMs ?? 0) +
          context.federation.epochMs,
      }))
        post(
          'people.money',
          townId,
          { personId, amountCents, affairId: debt.id },
          debtKey(townId, debt),
        );
  }
  return events;
}

const given = (answered: AnswerElsewhere | undefined) =>
  answered === undefined ? {} : { answered };

/** The town somebody lives in who is here only for a while. */
export const visitorsHomeOf = (projection: WorldProjection, personId: string): string | undefined =>
  readCivMigration(projection)?.sojourners[personId]?.homeTown;

/** Whether this is the town somebody lives in: one town counts each of them, and pays for them. */
export const livesHere = (projection: WorldProjection, personId: string): boolean =>
  projection.agents[personId] !== undefined &&
  isAtHomeHere(projection, personId) &&
  visitorsHomeOf(projection, personId) === undefined;

/** The debts elsewhere of somebody who lives here, and those of which the money is on its way. */
export function affairsElsewhereOf(
  projection: WorldProjection,
  personId: string,
): readonly {
  readonly townId: string;
  readonly affair: AffairElsewhere;
  readonly moneySent: boolean;
  /** What they said to it, still on its way there. */
  readonly answered?: AnswerElsewhere;
}[] {
  const people = readCivMigration(projection)?.people;
  return Object.entries(people?.affairs[personId] ?? {})
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([townId, affairs]) =>
      affairs.map((affair) => ({
        townId,
        affair,
        moneySent: affair.kind === 'debt' && people?.sent[debtKey(townId, affair)] === true,
        ...given(people?.answered[answerKey(townId, personId, affair.id)]),
      })),
    );
}

/** Whoever of these this town has no record of yet, and does not live here; nor died, as it knows. */
export const strangersOf = (
  projection: WorldProjection,
  known: readonly KnownPerson[],
  townId: string,
): readonly KnownPerson[] =>
  known.filter(
    (one) =>
      projection.agents[one.id] === undefined &&
      projection.residentExits?.records[one.id] === undefined &&
      one.townId !== townId,
  );
