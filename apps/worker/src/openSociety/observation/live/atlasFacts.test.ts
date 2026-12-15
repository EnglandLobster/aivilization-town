import { expect, test } from 'vitest';
import { createEventEnvelope, asLocationId } from '@aivilization/sim-core';
import { bookConstructionLedger } from '@aivilization/materials';
import {
  applyPublicOfficeAppointedProjection,
  publicOfficeAppointedEvent,
} from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../../runProfile';
import { initialOpenSocietyState } from '../../state';
import { atlasFacts, officeHolders } from './atlasFacts';
import { atlasMoment, AtlasAddresses } from './atlas';

function town() {
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    ...townV2LifeFeatures(1),
  });
  return { state: initialOpenSocietyState(manifest), id: manifest.residents[0]!.id };
}
const base = { sequence: 1, occurredAt: 0, simulationId: 'atlas', id: 'sample' };

test('the same arrival is never both a newborn and a new migrant, even between snapshots', () => {
  const { state, id } = town();
  const birth = createEventEnvelope({
    ...base,
    type: 'ResidentBorn',
    payload: { change: 'born', residentId: id, at: 0, partnerIds: ['a', 'b'] } as const,
  });
  const after = {
    ...state,
    arrivedResidents: { [id]: { id, displayName: id, background: 'dependent' } },
  };
  const facts = atlasFacts(state, after, { worldEvents: [birth] }, new Map());
  const moment = atlasMoment(state, after, 3, facts);
  expect(moment).toEqual({ commit: 3, at: 0, facts: [{ kind: 'birth', id, parents: ['a', 'b'] }] });
});

test('water and power receipts exclude treasury income and bills left unpaid', () => {
  const { state } = town();
  const bill = (amount: number, firm?: string, unpaid = false) =>
    createEventEnvelope({
      ...base,
      type: 'NetworkUsageBilled',
      payload: {
        change: 'billed',
        connectionId: 'a',
        carrier: '电',
        amount,
        at: 0,
        unpaid,
        ...(firm ? { payeeEnterpriseId: firm } : {}),
      } as const,
    });
  expect(
    atlasFacts(
      state,
      state,
      {
        worldEvents: [
          bill(25, 'grid'),
          bill(55, 'grid'),
          bill(100, 'grid', true),
          bill(70),
          bill(10, 'other'),
        ],
      },
      new Map(),
    ),
  ).toEqual([
    { kind: 'bills', firm: 'grid', commodity: '电', paid: 80, count: 2, unpaid: 100 },
    { kind: 'bills', firm: 'other', commodity: '电', paid: 10, count: 1, unpaid: 0 },
  ]);
});

test('appointments and petition direction require a serving official, a reply does not prove relief', () => {
  const { state, id } = town();
  const appointment = publicOfficeAppointedEvent({
    projection: state.world,
    simulationId: 'test',
    requestId: 'seat',
    nextSequence: 1,
    officeId: 'mayor',
    residentId: id,
  });
  const after = {
    ...state,
    world: applyPublicOfficeAppointedProjection(state.world, appointment)!,
  };
  expect(officeHolders(state).has(id)).toBe(false);
  expect(officeHolders(after).get(id)).toBe('镇长');
  const send = (senderId: string, recipientId: string, content: string) => ({
    type: 'MessageSent' as const,
    message: { senderId, recipientId, content, sentAt: 0, id: 'a' },
  });
  const messages = [
    send('r', id, '【信访·缺货】test'),
    send(id, 'r', '【信访答复·缺货】办了'),
    send('other', 'r', '【信访答复·缺货】办了'),
  ];
  expect(
    atlasFacts(
      state,
      after,
      { worldEvents: [appointment], informationEvents: messages },
      new Map(),
    ),
  ).toEqual([
    { kind: 'office', id, title: '镇长', appointed: true },
    { kind: 'petition', id: 'r', official: id, title: '镇长', topic: '缺货' },
    { kind: 'answer', id: 'r', official: id, title: '镇长', topic: '缺货' },
  ]);
});

test('a completed stock and its street address share one plot and one growth event', () => {
  const { state, id } = town();
  const floors = [{ level: 1, areaM2: 80, use: 'residential' }] as const;
  const plan = {
    processId: 'work',
    parcelId: 'lot',
    buildingId: 'house',
    floorAreaSqm: 80,
    materialCostsPerSqm: { wood: 1 },
    wasteBps: 0,
    laborTier: 'A',
    laborMs: 1,
    durationMs: 1,
  };
  const ledger = bookConstructionLedger(plan);
  const locationId = asLocationId('new-home');
  const createdLocation = {
    locationId,
    name: '新院子',
    kind: 'residence',
    capacity: 4,
    parentLocationId: 'gate',
    travelDurationSeconds: 180,
  } as const;
  const built = createEventEnvelope({
    ...base,
    type: 'BuiltStockCompleted',
    payload: { buildingId: 'house', parcelId: 'lot', at: 0, change: 'completed', floors } as const,
  });
  const completion = {
    type: 'ConstructionCompleted',
    payload: { builderId: id, ledger, at: 0, parcelAreaSqm: 100, createdLocation },
  } as const;
  const house = {
    version: 'built-stock-v1',
    buildingId: 'house',
    parcelId: 'lot',
    specId: 'home',
    floors,
    state: { condition: 1, builtAt: 0, conditionUnits: 1000000, settledAt: 0, decayCarry: 0 },
  } as const;
  const builtStock = {
    version: 'built-stock-v1',
    law: { version: 'built-stock-v1', specs: [] },
    buildings: { house },
    parcelAreaM2: { lot: 100 },
    completedProcessIds: ['work'],
    recoveredGoods: {},
    wasteGoods: {},
  } as const;
  const next = {
    ...state,
    world: {
      ...state.world,
      locations: {
        ...state.world.locations,
        [locationId]: {
          ...Object.values(state.world.locations)[0]!,
          locationId,
          name: '新院子',
          kind: 'residence' as const,
        },
      },
      premises: { ...state.world.premises!, builtStock },
    },
  };
  const project = {
    ...plan,
    floors,
    specId: 'home',
    builderId: id,
    principalId: 'client',
    materials: { wood: 80 },
    at: 0,
  };
  const started = {
    ...state,
    world: {
      ...state.world,
      w3Property: { construction: { open: { work: project }, completed: {}, waste: {} } },
    },
  };
  const frame = atlasMoment(started, next, 8, [], [completion, built])!;
  expect(frame.changes?.[0]).toMatchObject({ principal: 'client', owner: id });
  expect(frame.changes).toHaveLength(1);
  expect(frame.changes![0]).toMatchObject({ id: 'place:new-home', owner: id, residential: true });
  const addresses = new AtlasAddresses();
  addresses.record(state);
  addresses.record(started, state);
  const site = addresses.sites(started).find((s) => s.building?.id === 'house')!;
  expect(site).toMatchObject({
    kind: 'construction',
    building: { principal: 'client', builder: id },
  });
  expect(site).not.toHaveProperty('locationId');
  addresses.record(next, started);
  const sites = addresses.sites(next, [frame]);
  expect(sites.filter((s) => s.building?.id === 'house')).toMatchObject([
    { id: 'place:new-home', slot: site.slot, building: { area: 80, parcel: 'lot', builder: id } },
  ]);
  expect(addresses.sites(state).some((s) => s.locationId === locationId)).toBe(false);
  const noStreet = atlasMoment(state, state, 9, [], [built])!;
  expect(noStreet.changes?.[0]).toMatchObject({ id: 'stock:house', residential: true });
  expect(
    addresses
      .sites({ ...state, world: { ...state.world, premises: next.world.premises } }, [noStreet])
      .find((s) => s.id === 'stock:house'),
  ).not.toHaveProperty('locationId');
});

test('service order events become one service fact on the map timeline', () => {
  const { state } = town();
  const event = createEventEnvelope({
    ...base,
    type: 'ServiceOfferPublished',
    payload: {
      offer: {
        version: 'service-orders-v1',
        offerId: 'offer-1',
        providerId: 'r-1',
        effect: {
          kind: 'use-right',
          asset: { kind: 'room', id: 'home-1' },
          from: 0,
          to: 100,
        },
        priceCents: 500,
        active: true,
        createdAt: 0,
      },
    } as const,
  });
  expect(atlasFacts(state, state, { worldEvents: [event] }, new Map())).toContainEqual({
    kind: 'service',
    id: 'offer-1',
    change: 'offer-published',
    providerId: 'r-1',
    status: 'use-right',
    amountCents: 500,
    assetKind: 'room',
    assetId: 'home-1',
    locationId: 'home-1',
    from: 0,
    to: 100,
  });
});

test('a winner is reported from the actual tally before taking office', () => {
  const { state, id } = town();
  const election = createEventEnvelope({
    ...base,
    type: 'PublicOfficesSettled',
    payload: {
      transactions: [],
      settlement: {
        policyVersion: 'public-offices-v4',
        at: 0,
        salaries: [],
        vacated: [],
        nextSalaryAt: 1,
        elections: [
          {
            officeId: 'mayor',
            at: 0,
            validBallots: 7,
            tally: [
              { candidateId: 'passed', votes: 4 },
              { candidateId: id, votes: 3 },
            ],
            winnerId: id,
            passedOver: ['passed'],
            electionClosesAt: 1,
          },
        ],
      },
    } as const,
  });
  expect(atlasFacts(state, state, { worldEvents: [election] }, new Map())).toEqual([
    { kind: 'election', id, title: '镇长', valid: 7, votes: 3 },
  ]);
});

test('a temporary arrival is a replay boundary without a new-resident announcement', () => {
  const { state, id } = town();
  const after = {
    ...state,
    arrivedResidents: { [id]: { id, displayName: id, background: 'dependent' } },
  };
  const arrival = createEventEnvelope({
    ...base,
    type: 'ResidentArrivedFromTown',
    payload: {
      envelopeId: 'in',
      at: 0,
      journey: {
        journeyId: 'j',
        actorId: id,
        fromTown: 'lingkou',
        toTown: 'hewan',
        mode: 'sojourn',
        returning: false,
        cashCents: 0,
        fareCents: 0,
        departsAt: 0,
        arrivesAt: 0,
        portable: { licenses: [], skillTiers: {} },
        portableDigest: 'd',
        memorySummary: '',
      },
    } as const,
  });
  expect(atlasMoment(state, after, 3, [], [arrival])).toEqual({ at: 0, commit: 3 });
});
