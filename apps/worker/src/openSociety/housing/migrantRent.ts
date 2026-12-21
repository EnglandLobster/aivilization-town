/**
 * A migrant's room, month by month (opening-tenure-v1 follow-up, 2026-12-13). `migrant.rent` pays
 * the first month on acceptance (`MigrantHoused`, paid through a date); before this nothing ever
 * collected the next one. Now each next month is an agreements-v1 obligation of the migrant to
 * their landlord, due the day the paid month ends: the same debt as a resident's tenancy. It
 * settles from the migrant's wallet when the money is there (a `MigrantHoused` that extends the
 * paid month by one), is retried through its grace and then defaults, a fact both see; the
 * landlord may take it to the judge. No other penalty, no eviction.
 */
import type { AgreementEvent, Obligation } from '@aivilization/agreements';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  planMigrantHousing,
  readW3CityProjection,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { migrantRoomServiceFacts } from './migrantRentOrder';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { enabledIndustryFeaturesOf } from '../manifestFeatures';

const ROOM = 'migrant-room:';
const HOUR_MS = 3_600_000;

/** Whether an obligation is a migrant's month of rent. */
export const isMigrantRoomRent = (o: Obligation): boolean =>
  o.source.kind === 'lease' && o.source.id.startsWith(ROOM);

/** The terms of a migrant's room: the last rent they paid for it. */
function roomTerms(world: WorldProjection, visitorId: string) {
  const city = readW3CityProjection(world);
  const migrant = city?.migrants?.[visitorId];
  if (migrant?.housing === undefined || migrant.residentId !== undefined) return undefined;
  const rent = [...migrant.factRefs]
    .reverse()
    .map((id) => city?.rents?.[id])
    .find((fact) => fact !== undefined && fact.placeId === migrant.housing!.placeId);
  if (rent === undefined) return undefined;
  return {
    landlordId: migrant.housing.landlordId,
    placeId: migrant.housing.placeId,
    paidThrough: migrant.housing.paidThrough,
    monthlyRent: rent.monthlyRent,
    floorAreaM2: rent.floorAreaM2,
  };
}

/** Each housed migrant's next month, as an obligation due when the paid month ends (once). */
export function migrantRentObligations(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
): readonly AgreementEvent[] {
  const s = state.agreements;
  if (s === undefined || definition?.gen2?.tenure === undefined) return [];
  const graceMs = (definition.gen2.agreements?.defaultGraceHours ?? 24) * HOUR_MS;
  const now = state.world.clock.now;
  const events: AgreementEvent[] = [];
  for (const visitorId of Object.keys(readW3CityProjection(state.world)?.migrants ?? {}).sort()) {
    const room = roomTerms(state.world, visitorId);
    if (room === undefined || room.paidThrough <= now) continue;
    const id = `room:${visitorId}:${room.paidThrough}`;
    if (s.obligations[id] !== undefined) continue;
    events.push({
      type: 'ObligationChanged',
      change: 'created',
      obligation: {
        id,
        source: { kind: 'lease', id: `${ROOM}${visitorId}` },
        debtorId: visitorId,
        creditorId: room.landlordId,
        content: { kind: 'money', amountCents: room.monthlyRent },
        dueAt: room.paidThrough,
        graceUntil: room.paidThrough + graceMs,
        status: 'open',
        createdAt: now,
      },
    });
  }
  return events;
}

/**
 * The month paid from the migrant's wallet: one `MigrantHoused` for the same room and rent.
 * Undefined when it cannot be paid now (the wallet is short, the room or migrant gone).
 */
export function migrantRentPayment(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  simulationId: string,
  o: Obligation,
  requestId: string,
): OpenSocietyEffects | undefined {
  const visitorId = o.source.id.slice(ROOM.length);
  const room = roomTerms(state.world, visitorId);
  if (room === undefined || room.landlordId !== o.creditorId || o.content.kind !== 'money')
    return undefined;
  const plan = planMigrantHousing({
    projection: state.world,
    visitorId,
    landlordId: room.landlordId,
    placeId: room.placeId,
    monthlyRent: o.content.amountCents,
    floorAreaM2: room.floorAreaM2,
    paymentId: `${requestId}:${o.id}`,
  });
  if (!plan.accepted) return undefined;
  const now = state.world.clock.now;
  const housedId = `${requestId}:${o.id}:housed`;
  const facts: { readonly id: string; readonly type: string; readonly payload: unknown }[] = [
    { id: housedId, type: 'MigrantHoused', payload: plan.payload },
  ];
  if (enabledIndustryFeaturesOf(manifest).includes('service-orders-v1')) {
    const paidFrom = room.paidThrough > now ? room.paidThrough : now;
    const orderId = `so:migrant-room:${visitorId}:${o.id}`;
    const serviceFacts = migrantRoomServiceFacts({
      visitorId,
      landlordId: room.landlordId,
      placeId: room.placeId,
      monthlyRent: o.content.amountCents,
      from: paidFrom,
      to: plan.payload.paidThrough,
      at: now,
      orderId,
      evidenceFactId: housedId,
    });
    serviceFacts.forEach((fact, index) => {
      facts.push({
        id: `${requestId}:${o.id}:service:${index}`,
        type: fact.type,
        payload: fact.payload,
      });
    });
  }
  return {
    worldEvents: facts.map(
      (fact, index) =>
        createEventEnvelope({
          id: fact.id,
          simulationId,
          type: fact.type,
          sequence: state.worldSequence + 1 + index,
          occurredAt: now,
          payload: fact.payload,
        }) as unknown as WorldEvent,
    ),
  };
}
