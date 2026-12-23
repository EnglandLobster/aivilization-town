/**
 * W5 block Ⅱ's world-event applier (RFC W5 §5): the gazette and inter-town migration.
 *
 * The one applier of the five `INTER_TOWN_MIGRATION_EVENT_TYPES`; every other type returns
 * `undefined` (Z2), so no replay of a town without these facts changes and `projection.ts` never
 * moves. It writes two sidecars only: `civPresence` (D6: who is here) and `civMigration`
 * (journeys, sojourners, gazettes).
 *
 * Money (D8, CV1, CV4): a departure takes the carried cash and the fare out of the traveller's cash
 * and out of this town's money supply (the cash goes into civilization travel custody, the fare to
 * the outside carrier); an arrival credits exactly the carried cash and adds it to the supply of the
 * town it reaches, both by the transactions the fact carries. A refused arrival moves no money here:
 * the cash stays in custody on the way home. Whoever goes for a while keeps home, job, goods, debts
 * and shares here. Whoever settles elsewhere has none of them left here (`handlers/townDeparture.ts`):
 * they carry their goods and keep only their name on this town's record.
 */
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import {
  createAccountingTransaction,
  normalizeInventoryQuantity,
  type AccountingTransaction,
} from '@aivilization/economy';
import { assertTownGazette } from '@aivilization/governance';
import {
  INTER_TOWN_BODY_TRANSFER_VERSION,
  portableDigest,
  recognizeInitialQualification,
  type EducationLevel,
  type MigrationJourney,
} from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { INTER_TOWN_MIGRATION_EVENT_TYPES } from './interTownMigrationEvents';
import { applyCityTransaction } from './handlers/districts';
import { readCivPresence, writeCivPresence, type CivPresenceRecord } from './civPresence';
import {
  EMPTY_CIV_MIGRATION_SLICE,
  readCivMigration,
  writeCivMigration,
  type CivMigrationSlice,
} from './handlers/migration';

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
            ...(settles ? { job: null, residenceLocationId: null } : {}),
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
      const location = payload.locationId;
      if (location === undefined || projection.locations[location] === undefined)
        throw new Error('migration-arrival-location');
      let agents = projection.agents;
      if (existing !== undefined) {
        const carriedBody =
          journey.bodyTransfer === INTER_TOWN_BODY_TRANSFER_VERSION && journey.person !== undefined
            ? { physiology: { ...journey.person.physiology } }
            : {};
        agents = {
          ...agents,
          [journey.actorId]: {
            ...existing,
            locationId: asLocationId(location),
            inventory: goodsWith(existing.inventory, journey.goods ?? {}, 1),
            ...carriedBody,
          },
        };
      } else {
        const person = journey.person;
        const residence = payload.residenceLocationId;
        if (person === undefined) throw new Error('migration-arrival-person-missing');
        if (residence === undefined || projection.locations[residence]?.kind !== 'residence')
          throw new Error('migration-arrival-residence');
        const agentId = asAgentId(journey.actorId);
        // The carried formal record, recognised by this town's own education authority.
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
        agents = {
          ...agents,
          [agentId]: {
            agentId,
            locationId: asLocationId(location),
            residenceLocationId: asLocationId(residence),
            physiology: { ...person.physiology },
            educationScore: person.educationScore,
            ...(origin !== undefined
              ? { educationLevel: origin.level, qualificationOrigin: origin }
              : person.educationLevel === undefined
                ? {}
                : { educationLevel: person.educationLevel as EducationLevel }),
            balance: 0,
            residentialTier: person.residentialTier,
            job: null,
            inventory: { ...journey.goods },
          },
        };
      }
      const sojourners = { ...slice.sojourners };
      if (journey.mode === 'sojourn' && !journey.returning)
        sojourners[journey.actorId] = {
          homeTown: journey.fromTown,
          since: at,
          journeyId: journey.journeyId,
        };
      else delete sojourners[journey.actorId];
      const arrived = moveMoney({ ...projection, agents }, payload.transactions, event.type);
      return writeCivMigration(presenceWith(arrived, journey.actorId, undefined), {
        ...slice,
        sojourners,
        journeys: {
          ...slice.journeys,
          [journey.journeyId]: { journey, status: 'arrived', at },
        },
      });
    }
    case 'ResidentArrivalRefused': {
      const { envelope, at, reason } = event.payload;
      const back = (envelope.payload as { journey?: MigrationJourney }).journey;
      if (back === undefined || !back.returning || back.actorId !== event.payload.actorId)
        throw new Error('migration-refusal-envelope');
      assertJourney(back);
      if (slice.journeys[event.payload.journeyId] !== undefined)
        throw new Error(`migration-arrival-duplicate:${event.payload.journeyId}`);
      return writeCivMigration(projection, {
        ...slice,
        journeys: {
          ...slice.journeys,
          [event.payload.journeyId]: {
            journey: { ...back, journeyId: event.payload.journeyId },
            status: 'refused',
            at,
            reason,
          },
          [back.journeyId]: { journey: back, status: 'departed', at },
        },
      });
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyInterTownMigrationEvent);
