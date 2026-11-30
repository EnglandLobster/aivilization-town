import { expect, test } from 'vitest';
import {
  applyPublicReliefChange,
  applyPublicReliefSettlement,
  assertPublicReliefTerms,
  createPublicReliefState,
  decidePublicReliefSettlement,
  enactPublicRelief,
} from './publicRelief';

const DAY = 86_400_000;
const source = {
  kind: 'public-decision' as const,
  proposalId: 'p1',
  actorId: 'a',
  procedureRevision: 1,
};
const body = (health: number) => ({ satiety: 50, energy: 50, health });

test('relief starts off, is bounded, and is due only at the daily grid after it is switched on', () => {
  const s0 = createPublicReliefState(1000);
  expect(s0.nextAt).toBeUndefined();
  expect(decidePublicReliefSettlement(s0, 1000 + DAY, { bodies: {}, treasury: 100 })).toBe(
    undefined,
  );
  for (const terms of [
    { axis: 'health', below: 101, amount: 1 },
    { axis: 'health', below: 10, amount: 51 },
    { axis: 'health', below: 10, amount: 1.5 },
    { axis: 'mood', below: 10, amount: 1 },
  ])
    expect(() => assertPublicReliefTerms(terms as never)).toThrow(
      'public-relief-terms-outside-bounds',
    );
  const on = enactPublicRelief({
    state: s0,
    at: 1000 + DAY + 5,
    expectedRevision: 1,
    terms: { axis: 'health', below: 40, amount: 10 },
    source,
  });
  expect(on.nextAt).toBe(1000 + 2 * DAY);
  expect(() =>
    enactPublicRelief({
      state: s0,
      at: 0,
      expectedRevision: 2,
      terms: { axis: 'health', below: 40, amount: 10 },
      source,
    }),
  ).toThrow('public-relief-revision-conflict');
  const s1 = applyPublicReliefChange(s0, on);
  const x = decidePublicReliefSettlement(s1, 1000 + 2 * DAY, {
    bodies: { c: body(10), a: body(30), b: body(80) },
    treasury: 15,
  })!;
  // Resident-ID order, whole payments while the treasury lasts; the rest lapses.
  expect(x.payments).toEqual([
    { residentId: 'a', measure: 30, paid: 10, lapsed: 0 },
    { residentId: 'c', measure: 10, paid: 0, lapsed: 10 },
  ]);
  expect(x).toMatchObject({ revision: 2, source, nextAt: 1000 + 3 * DAY });
  const s2 = applyPublicReliefSettlement(s1, x);
  expect(s2).toMatchObject({ paid: 10, lapsed: 10, nextAt: 1000 + 3 * DAY });
  const off = enactPublicRelief({
    state: s2,
    at: 1000 + 2 * DAY + 1,
    expectedRevision: 2,
    terms: { axis: 'health', below: 40, amount: 0 },
    source,
  });
  expect(applyPublicReliefChange(s2, off).nextAt).toBeUndefined();
});
