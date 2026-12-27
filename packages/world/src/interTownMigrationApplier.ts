/**
 * W5 block Ⅱ's world-event applier (RFC W5 §5): the gazette and inter-town migration.
 *
 * The one applier of the `INTER_TOWN_MIGRATION_EVENT_TYPES`; every other type returns
 * `undefined` (Z2), so no replay of a town without these facts changes and `projection.ts` never
 * moves. It writes two sidecars only: `civPresence` (D6: who is here) and `civMigration`
 * (journeys, sojourners, gazettes).
 *
 * Money (D8, CV1, CV4): a departure takes the carried cash and the fare out of the traveller's cash
 * and out of this town's money supply (the cash goes into civilization travel custody, the fare to
 * the outside carrier); an arrival credits exactly the carried cash and adds it to the supply of the
 * town it reaches, both by the transactions the fact carries. Whoever goes for a while keeps home, job, goods, debts
 * and shares here. Whoever settles elsewhere (`handlers/townDeparture.ts`) carries their goods and
 * leaves a name, what they have not settled, and a purse whose money follows them (`townMail.ts`).
 */
import { asAgentId, asLocationId, canonicalJsonDigest } from '@aivilization/sim-core';
import {
  createAccountingTransaction,
  normalizeInventoryQuantity,
  type AccountingTransaction,
} from '@aivilization/economy';
import { assertTownGazette } from '@aivilization/governance';
import {
  portableDigest,
  recognizeInitialQualification,
  type EducationLevel,
  type KnownPerson,
  type MigrationJourney,
  type TownMailPayload,
} from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldAgentState, WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { INTER_TOWN_MIGRATION_EVENT_TYPES } from './interTownMigrationEvents';
import { applyCityTransaction } from './handlers/districts';
import {
  livesInTown,
  readCivPresence,
  writeCivPresence,
  type CivPresenceRecord,
} from './civPresence';
import { withGoodsFromElsewhere } from './industryProjection';
import { withInterTownReceipt } from './handlers/federation';
import { answerKey, debtKey } from './handlers/townMail';
import { practiceHoursOf, withPractice } from './workPractice';
import {
  EMPTY_CIV_MIGRATION_SLICE,
  NOBODY_ELSEWHERE,
  readCivMigration,
  writeCivMigration,
  type CivMigrationSlice,
} from './handlers/migration';

const HOUR_MS = 3_600_000;
const OWNED: ReadonlySet<string> = new Set(INTER_TOWN_MIGRATION_EVENT_TYPES);

function presenceWith(
  projection: WorldProjection,
  actorId: string,
  record: CivPresenceRecord | undefined,
): WorldProjection {
  const residents = { ...(readCivPresence(projection)?.residents ?? {}) };
  if (record === undefined) delete residents[actorId];
  else residents[actorId] = record;
  return writeCivPresence(projection, { residents });
}

function moveMoney(
  projection: WorldProjection,
  transactions: readonly AccountingTransaction[],
  eventType: string,
): WorldProjection {
  return transactions.reduce(
    (next, transaction) =>
      applyCityTransaction(next, createAccountingTransaction(transaction), eventType),
    projection,
  );
}

/** What is left after a load is put on (`sign` 1) or taken away (−1). */
function goodsWith(
  inventory: Readonly<Record<string, number>>,
  load: Readonly<Record<string, number>>,
  sign: 1 | -1,
): Record<string, number> {
  const next = { ...inventory };
  for (const [commodity, carried] of Object.entries(load)) {
    const quantity = normalizeInventoryQuantity((next[commodity] ?? 0) + sign * carried);
    if (quantity < 0) throw new Error(`migration-goods-short:${commodity}`);
    if (quantity === 0) delete next[commodity];
    else next[commodity] = quantity;
  }
  return next;
}

function assertJourney(journey: MigrationJourney): void {
  if (journey === null || typeof journey !== 'object') throw new Error('invalid-migration-journey');
  if (
    !Number.isSafeInteger(journey.cashCents) ||
    journey.cashCents < 0 ||
    !Number.isSafeInteger(journey.fareCents) ||
    journey.fareCents < 0
  )
    throw new Error('invalid-migration-journey:money');
  if (journey.portableDigest !== portableDigest(journey.portable))
    throw new Error('invalid-migration-journey:bundle');
}

export function applyInterTownMigrationEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!OWNED.has(event.type)) return undefined;
  const slice: CivMigrationSlice = readCivMigration(projection) ?? EMPTY_CIV_MIGRATION_SLICE;
  switch (event.type) {
    case 'TownGazettePublished': {
      const { gazette } = event.payload;
      assertTownGazette(gazette);
      if (slice.gazettes.published[String(gazette.day)] !== undefined)
        throw new Error(`town-gazette-duplicate:${gazette.day}`);
      return writeCivMigration(projection, {
        ...slice,
        gazettes: {
          ...slice.gazettes,
          published: { ...slice.gazettes.published, [String(gazette.day)]: gazette },
        },
      });
    }
    case 'TownGazetteReceived': {
      const { gazette } = event.payload;
      assertTownGazette(gazette);
      const byDay = slice.gazettes.received[gazette.townId] ?? {};
      if (byDay[String(gazette.day)] !== undefined)
        throw new Error(`town-gazette-received-twice:${gazette.townId}:${gazette.day}`);
      return writeCivMigration(projection, {
        ...slice,
        gazettes: {
          ...slice.gazettes,
          received: {
            ...slice.gazettes.received,
            [gazette.townId]: { ...byDay, [String(gazette.day)]: gazette },
          },
        },
      });
    }
    case 'ResidentDepartedForTown': {
      const { journey, envelope, at, transactions } = event.payload;
      assertJourney(journey);
      const agent = projection.agents[journey.actorId];
      if (agent === undefined) throw new Error(`migration-departure-unknown:${journey.actorId}`);
      const row = readCivPresence(projection)?.residents[journey.actorId];
      if (row !== undefined && row.status !== 'present')
        throw new Error(`migration-departure-not-present:${journey.actorId}`);
      if (
        envelope.kind !== 'migration.journey' ||
        envelope.deliverAt !== journey.arrivesAt ||
        (envelope.payload as { journey?: MigrationJourney }).journey?.journeyId !==
          journey.journeyId
      )
        throw new Error('migration-departure-envelope-mismatch');
      if (slice.journeys[journey.journeyId] !== undefined)
        throw new Error(`migration-journey-duplicate:${journey.journeyId}`);
      const sojourners = { ...slice.sojourners };
      if (journey.returning) delete sojourners[journey.actorId];
      const paid = moveMoney(projection, transactions, event.type);
      const settles = journey.mode === 'settle' && !journey.returning;
      const gone = paid.agents[journey.actorId]!;
      const moved: WorldProjection = {
        ...paid,
        agents: {
          ...paid.agents,
          [journey.actorId]: {
            ...gone,
            inventory: goodsWith(gone.inventory, journey.goods ?? {}, -1),
            ...(settles ? { job: null, residenceLocationId: null, locationId: null } : {}),
          },
        },
      };
      // A sojourner going home or a settler leaves this town's register; a sojourner keeps it.
      const status = journey.mode === 'sojourn' && !journey.returning ? 'away' : 'departed';
      return writeCivMigration(
        presenceWith(moved, journey.actorId, {
          status,
          townId: journey.toTown,
          journeyId: journey.journeyId,
          since: at,
        }),
        {
          ...slice,
          sojourners,
          journeys: {
            ...slice.journeys,
            [journey.journeyId]: { journey, status: 'departed', at },
          },
        },
      );
    }
    case 'ResidentArrivedFromTown': {
      const payload = event.payload;
      const { journey, at } = payload;
      assertJourney(journey);
      const prior = slice.journeys[journey.journeyId];
      if (prior !== undefined && prior.status !== 'departed')
        throw new Error(`migration-arrival-duplicate:${journey.journeyId}`);
      const existing = projection.agents[journey.actorId];
      const { person } = journey;
      const { locationId: location } = payload;
      if (projection.locations[location] === undefined)
        throw new Error('migration-arrival-location');
      const agentId = asAgentId(journey.actorId);
      // Their schooling as it stands where they come from, recognised by this town's own authority.
      const origin = projection.educationAuthority
        ? recognizeInitialQualification({
            educationScore: person.educationScore,
            ...(person.educationLevel === undefined
              ? {}
              : { educationLevel: person.educationLevel as EducationLevel }),
            at,
            mode: 'legacy',
            policy: projection.educationAuthority.institution,
          })
        : undefined;
      // Whoever this town knows keeps what is theirs here: their purse, their home, their goods.
      const agents = {
        ...projection.agents,
        [agentId]: {
          ...(existing ?? {
            agentId,
            residenceLocationId: null,
            balance: 0,
            residentialTier: person.residentialTier,
            job: null,
          }),
          locationId: asLocationId(location),
          physiology: { ...person.physiology },
          educationScore: person.educationScore,
          ...(origin !== undefined
            ? { educationLevel: origin.level, qualificationOrigin: origin }
            : person.educationLevel === undefined
              ? {}
              : { educationLevel: person.educationLevel as EducationLevel }),
          inventory: goodsWith(existing?.inventory ?? {}, journey.goods ?? {}, 1),
        },
      };
      const sojourners = { ...slice.sojourners };
      if (journey.mode === 'sojourn' && !journey.returning)
        sojourners[journey.actorId] = {
          homeTown: journey.fromTown,
          since: at,
          journeyId: journey.journeyId,
          ...(person.atHome === undefined ? {} : { atHome: person.atHome }),
        };
      else delete sojourners[journey.actorId];
      const arrived = moveMoney(
        { ...withGoodsFromElsewhere(projection, payload.made), agents },
        payload.transactions,
        event.type,
      );
      const { practiceMs, affairs: open = {} } = person;
      const practised = Object.entries(practiceMs ?? {}).reduce(
        (next, [trade, ms]) => withPracticeOf(next, journey.actorId, trade, ms),
        arrived,
      );
      // What they left open in this very town is simply theirs again.
      const { [journey.toTown]: _here, ...elsewhere } = open;
      void _here;
      const people = slice.people ?? NOBODY_ELSEWHERE;
      return writeCivMigration(presenceWith(practised, journey.actorId, undefined), {
        ...slice,
        people: { ...people, affairs: { ...people.affairs, [journey.actorId]: elsewhere } },
        sojourners,
        journeys: {
          ...slice.journeys,
          [journey.journeyId]: { journey, status: 'arrived', at },
        },
      });
    }
    case 'PeopleElsewhereKnown':
      return withPeopleElsewhere(projection, event.payload.people, event.payload.at);
    case 'TownMailSent': {
      const { envelope, transactions, settles, at } = event.payload;
      const people = slice.people ?? NOBODY_ELSEWHERE;
      const paid = moveMoney(projection, transactions ?? [], event.type);
      const { personId } = envelope.payload as { readonly personId: string };
      if (envelope.kind === 'people.affairs') {
        const { affairs } = envelope.payload as TownMailPayload['people.affairs'];
        const held = Object.fromEntries(
          Object.entries(people.held[personId] ?? {}).filter(([id]) =>
            affairs.some((one) => one.id === id),
          ),
        );
        return writeCivMigration(paid, {
          ...slice,
          people: {
            ...people,
            told: { ...people.told, [personId]: canonicalJsonDigest(affairs) },
            held: { ...people.held, [personId]: held },
          },
        });
      }
      if (envelope.kind === 'people.answer') {
        const { ref, answer } = envelope.payload as TownMailPayload['people.answer'];
        return writeCivMigration(paid, {
          ...slice,
          people: {
            ...people,
            answered: { ...people.answered, [answerKey(envelope.toTown, personId, ref)]: answer },
          },
        });
      }
      if (envelope.kind !== 'people.money') return paid;
      return writeCivMigration(paid, {
        ...slice,
        people:
          settles === undefined
            ? { ...people, sentOnAt: { ...people.sentOnAt, [personId]: at } }
            : { ...people, sent: { ...people.sent, [settles]: true } },
      });
    }
    case 'TownMailCame': {
      const { envelopeId, kind, fromTown, mail, transactions } = event.payload;
      const before = slice.people ?? NOBODY_ELSEWHERE;
      let people = { ...before, received: withInterTownReceipt(before.received, envelopeId) };
      const { personId } = mail as { readonly personId: string };
      const known = projection.agents[personId] !== undefined;
      if (kind === 'people.affairs' && known && livesInTown(projection, personId) === undefined) {
        const { affairs } = mail as TownMailPayload['people.affairs'];
        const open = new Set(
          affairs.flatMap((one) => (one.kind === 'debt' ? [debtKey(fromTown, one)] : [])),
        );
        const theirs = (people.affairs[personId]?.[fromTown] ?? []).flatMap((one) =>
          one.kind === 'debt' ? [debtKey(fromTown, one)] : [],
        );
        people = {
          ...people,
          affairs: {
            ...people.affairs,
            [personId]: { ...people.affairs[personId], [fromTown]: affairs },
          },
          sent: Object.fromEntries(
            Object.entries(people.sent).filter(([key]) => open.has(key) || !theirs.includes(key)),
          ),
        };
      }
      if (kind === 'people.answered') {
        const { ref } = mail as TownMailPayload['people.answered'];
        const { [answerKey(fromTown, personId, ref)]: _heard, ...waiting } = people.answered;
        void _heard;
        people = { ...people, answered: waiting };
      }
      if (kind === 'people.money' && known) {
        const { affairId, amountCents } = mail as TownMailPayload['people.money'];
        if (affairId !== undefined) {
          const held = people.held[personId] ?? {};
          people = {
            ...people,
            held: {
              ...people.held,
              [personId]: { ...held, [affairId]: (held[affairId] ?? 0) + amountCents },
            },
          };
        }
      }
      const paid = moveMoney(projection, transactions ?? [], event.type);
      return writeCivMigration(
        kind === 'people.gone' && known ? presenceWith(paid, personId, GONE) : paid,
        { ...slice, people },
      );
    }
    default:
      return undefined;
  }
}

/** The town with a name and a purse for each of these people, who live in other towns. */
export const withPeopleElsewhere = (
  projection: WorldProjection,
  people: readonly KnownPerson[],
  at: number,
): WorldProjection =>
  people.reduce(
    (next, { id, townId }) =>
      presenceWith({ ...next, agents: { ...next.agents, [id]: nameOnly(next, id, at) } }, id, {
        status: 'departed',
        townId,
        since: at,
      }),
    projection,
  );

/** Dead, or out of the county: in no town. */
const GONE: CivPresenceRecord = { status: 'departed', since: 0 };

/** Their hours as they stood where they come from; hours here before that are among them. */
function withPracticeOf(
  projection: WorldProjection,
  residentId: string,
  trade: string,
  practisedMs: number,
): WorldProjection {
  const here = practiceHoursOf(projection, residentId, trade) * HOUR_MS;
  return withPractice(projection, residentId, trade, practisedMs - here);
}

/** The record of somebody who does not live here: a purse, and nothing else of theirs. */
function nameOnly(projection: WorldProjection, id: string, at: number): WorldAgentState {
  if (projection.agents[id] !== undefined) throw new Error(`already-known-here:${id}`);
  const origin =
    projection.educationAuthority === undefined
      ? undefined
      : recognizeInitialQualification({
          educationScore: 0,
          at,
          mode: 'scenario',
          policy: projection.educationAuthority.institution,
        });
  return {
    agentId: asAgentId(id),
    locationId: null,
    residenceLocationId: null,
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    ...(origin === undefined ? {} : { educationLevel: origin.level, qualificationOrigin: origin }),
    balance: 0,
    residentialTier: 1,
    job: null,
    inventory: {},
  };
}

registerWorldEventApplier(applyInterTownMigrationEvent);
