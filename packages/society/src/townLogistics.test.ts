import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  applyLogisticsEvent,
  applyLogisticsTermsChange,
  assertLogisticsFoundingTerms,
  assertLogisticsTerms,
  createTownLogisticsState,
  decideParcelCollection,
  decideParcelSend,
  enactLogisticsTerms,
  logisticsTermsForSettlements,
  logisticsCapacity,
  parcelPhase,
  quoteParcel,
  type ParcelSendInput,
  type TownLogisticsState,
} from './townLogistics';

/** v0's founding terms (the town definition's `institutions.logistics`) for `n` districts. */
const foundingLogisticsTerms = (n: number) =>
  logisticsTermsForSettlements(TOWN_DEFINITION_V0.institutions.logistics!, n);

const DAY = 86_400_000;
const send = (over: Partial<ParcelSendInput> = {}): ParcelSendInput => ({
  senderId: 'a',
  recipientId: 'b',
  tier: 'standard',
  commodity: 'Apple',
  quantity: 5,
  originId: 'workshop',
  destinationId: 'residential-block',
  travelSeconds: 780,
  at: 1_000,
  ...over,
});
function sent(s: TownLogisticsState, over: Partial<ParcelSendInput> = {}) {
  const d = decideParcelSend(s, send(over));
  if (!d.accepted) throw Error(d.reason);
  return { state: applyLogisticsEvent(s, d.event), parcel: d.event.parcel };
}

describe('town-logistics-v1 terms', () => {
  test('founding terms are within bounds and scale capacity with districts', () => {
    assertLogisticsTerms(foundingLogisticsTerms(1));
    expect(foundingLogisticsTerms(3).standard.dailyCapacityUnits).toBe(600);
    expect(foundingLogisticsTerms(3).express.dailyCapacityUnits).toBe(150);
    // Up to the policy's bound however many settlements a town has.
    expect(foundingLogisticsTerms(2_000).standard.dailyCapacityUnits).toBe(100_000);
    const founding = TOWN_DEFINITION_V0.institutions.logistics!;
    expect(() => assertLogisticsFoundingTerms(founding)).not.toThrow();
    expect(() =>
      assertLogisticsFoundingTerms({
        ...founding,
        standard: { ...founding.standard, dailyCapacityUnitsPerSettlement: -1 },
      }),
    ).toThrow('logistics-terms-outside-bounds');
    expect(() =>
      assertLogisticsFoundingTerms({
        ...founding,
        express: { ...founding.express, dailyCapacityUnits: 50 } as never,
      }),
    ).toThrow('invalid-logistics-founding-terms');
  });
  test('terms outside the bounds, or with missing or extra fields, are refused', () => {
    const t = foundingLogisticsTerms(1);
    for (const bad of [
      { ...t, holdingMs: 1 },
      { ...t, standard: { ...t.standard, speedFactor: 0 } },
      { ...t, express: { ...t.express, dailyCapacityUnits: 1.5 } },
      { ...t, express: { ...t.express, baseFee: -1 } },
      { ...t, extra: 1 },
      { standard: t.standard, holdingMs: t.holdingMs },
    ])
      expect(() => assertLogisticsTerms(bad as never)).toThrow('logistics-terms-outside-bounds');
    // The edges are allowed: a closed tier, a free one, the longest hold.
    assertLogisticsTerms({
      ...t,
      standard: {
        ...t.standard,
        baseFee: 0,
        feePerMinute: 0,
        feePerUnit: 0,
        dailyCapacityUnits: 0,
      },
      holdingMs: 30 * DAY,
    });
  });
  test('a change needs the current revision and is attributed', () => {
    const s = createTownLogisticsState(0, foundingLogisticsTerms(1));
    const terms = { ...s.current.terms, holdingMs: DAY };
    const source = {
      kind: 'public-decision',
      proposalId: 'p',
      actorId: 'x',
      procedureRevision: 1,
    } as const;
    expect(() =>
      enactLogisticsTerms({ state: s, at: 5, expectedRevision: 2, terms, source }),
    ).toThrow('logistics-revision-conflict');
    const c = enactLogisticsTerms({ state: s, at: 5, expectedRevision: 1, terms, source });
    const next = applyLogisticsTermsChange(s, c);
    expect(next.current).toMatchObject({
      revision: 2,
      changedAt: 5,
      source,
      terms: { holdingMs: DAY },
    });
  });
});

describe('parcels', () => {
  test('fee and transit come from distance, units and the tier; distance 0 is immediate', () => {
    const t = foundingLogisticsTerms(1);
    expect(quoteParcel(t, 'standard', 780, 5)).toEqual({ fee: 3.65, transitMs: 2_340_000 });
    expect(quoteParcel(t, 'express', 780, 5)).toEqual({ fee: 9.45, transitMs: 780_000 });
    expect(quoteParcel(t, 'standard', 0, 2)).toEqual({ fee: 2.4, transitMs: 0 });
  });
  test('a parcel moves through its phases by recorded times only', () => {
    const { state, parcel } = sent(createTownLogisticsState(0, foundingLogisticsTerms(1)));
    expect(parcel).toMatchObject({
      id: 'parcel-1',
      arrivesAt: 1_000 + 2_340_000,
      holdUntil: 1_000 + 2_340_000 + 3 * DAY,
      returnsAt: 1_000 + 2 * 2_340_000 + 3 * DAY,
      fee: 3.65,
      termsRevision: 1,
    });
    expect(parcelPhase(parcel, parcel.arrivesAt - 1)).toBe('in-transit');
    expect(parcelPhase(parcel, parcel.arrivesAt)).toBe('waiting');
    expect(parcelPhase(parcel, parcel.holdUntil)).toBe('returning');
    expect(parcelPhase(parcel, parcel.returnsAt)).toBe('returned');
    expect(state.custody).toEqual({ Apple: 5 });
    expect(state.open).toEqual({ a: ['parcel-1'], b: ['parcel-1'] });
  });
  test('the recipient collects while it waits, there; the sender once it is back, at the origin', () => {
    const { state, parcel } = sent(createTownLogisticsState(0, foundingLogisticsTerms(1)));
    const collect = (actorId: string, at: number, locationId: string | null) =>
      decideParcelCollection(state, { parcelId: 'parcel-1', actorId, at, locationId });
    expect(collect('b', parcel.arrivesAt - 1, 'residential-block')).toEqual({
      accepted: false,
      reason: `parcel-in-transit:arrives-at:${parcel.arrivesAt}`,
    });
    expect(collect('b', parcel.arrivesAt, 'market')).toEqual({
      accepted: false,
      reason: 'parcel-waits-at:residential-block',
    });
    expect(collect('c', parcel.arrivesAt, 'residential-block')).toEqual({
      accepted: false,
      reason: 'parcel-not-found',
    });
    expect(collect('b', parcel.returnsAt, 'workshop')).toEqual({
      accepted: false,
      reason: 'parcel-returned-to-its-sender',
    });
    const back = collect('a', parcel.returnsAt, 'workshop');
    expect(back).toMatchObject({ accepted: true, event: { role: 'sender' } });
    const got = collect('b', parcel.arrivesAt, 'residential-block');
    if (!got.accepted) throw Error(got.reason);
    const after = applyLogisticsEvent(state, got.event);
    expect(after.parcels['parcel-1']).toMatchObject({ status: 'collected', collectedBy: 'b' });
    expect(after.custody).toEqual({});
    expect(after.open).toEqual({});
    expect(after.totals).toMatchObject({ sent: 1, collectedByRecipient: 1, fees: 3.65 });
    // A recorded event cannot claim a phase the times do not give.
    expect(() => applyLogisticsEvent(state, { ...got.event, at: parcel.arrivesAt - 1 })).toThrow(
      'invalid-logistics-event',
    );
  });
  test('daily capacity is counted per tier, refused with when it returns, and reset by the day grid', () => {
    let s = createTownLogisticsState(0, foundingLogisticsTerms(1));
    s = applyLogisticsTermsChange(
      s,
      enactLogisticsTerms({
        state: s,
        at: 0,
        expectedRevision: 1,
        terms: {
          ...s.current.terms,
          standard: { ...s.current.terms.standard, dailyCapacityUnits: 6 },
        },
        source: { kind: 'public-decision', proposalId: 'p', actorId: 'x', procedureRevision: 1 },
      }),
    );
    s = sent(s).state;
    expect(logisticsCapacity(s, 1_000, 'standard')).toEqual({
      used: 5,
      capacity: 6,
      left: 1,
      resetsAt: DAY,
    });
    expect(decideParcelSend(s, send({ quantity: 2 }))).toEqual({
      accepted: false,
      reason: `logistics-capacity-full:standard:1-of-6-units-left-today:resets-at:${DAY}`,
    });
    // Express has its own capacity; the next day starts from 0.
    expect(decideParcelSend(s, send({ quantity: 2, tier: 'express' })).accepted).toBe(true);
    expect(decideParcelSend(s, send({ quantity: 6, at: DAY })).accepted).toBe(true);
  });
  test('invalid sends are refused', () => {
    const s = createTownLogisticsState(0, foundingLogisticsTerms(1));
    expect(decideParcelSend(s, send({ quantity: 0 }))).toMatchObject({
      reason: 'logistics-invalid-quantity',
    });
    expect(decideParcelSend(s, send({ tier: 'drone' as never }))).toMatchObject({
      reason: 'logistics-unknown-tier',
    });
    expect(decideParcelSend(s, send({ destinationId: 'workshop' }))).toMatchObject({
      reason: 'logistics-invalid-distance',
    });
    expect(decideParcelSend(s, send({ travelSeconds: Number.NaN }))).toMatchObject({
      reason: 'logistics-destination-unreachable',
    });
  });
});
