import { expect, test } from 'vitest';
import {
  applyResidentRestEvent,
  emptyResidentRestState,
  progressResidentRest,
  startResidentRest,
  type ResidentRestState,
} from './residentRest';
import {
  applyElapsedStudyEvent,
  emptyElapsedStudyState,
  progressElapsedStudy,
  startElapsedStudy,
  type ElapsedStudyState,
} from './elapsedStudy';
import {
  applyPublicLaborEvent,
  emptyPublicLaborState,
  progressPublicLabor,
  publicLaborEscrowBalance,
  startPublicLabor,
  type PublicLaborState,
} from './publicLabor';
import {
  applyResidentLaborEvent,
  emptyResidentLaborState,
  progressResidentLabor,
  retireResidentLaborSessions,
  startResidentLabor,
  type ResidentLaborState,
} from './residentLabor';
import { quoteEarnedLaborCompensation } from './wage';
import { retireFinishedSessions, sessionIdsOf } from './sessionRetention';

type Decision<E> = { accepted: true; events: readonly E[] } | { accepted: false; reason: string };
const commit = <S, E>(state: S, d: Decision<E>, apply: (s: S, e: E) => S) => {
  if (!d.accepted) throw Error(d.reason);
  return d.events.reduce(apply, state);
};
const N = 50;

test('rest: a lifetime of finished sleeps never blocks the next one; only the active one binds', () => {
  let state: ResidentRestState = emptyResidentRestState();
  const sleep = (actorId: string, i: number, at: number) =>
    startResidentRest({
      state,
      actorId,
      id: `${actorId}-sleep-${i}`,
      locationId: 'home',
      at,
      durationMs: 1000,
      energyPerSecond: 1,
      maximum: 100,
    });
  for (let i = 0; i < N; i++) {
    for (const actor of ['a', 'b']) {
      state = commit(state, sleep(actor, i, i * 2000), applyResidentRestEvent);
      expect(sleep(actor, i + 1, i * 2000)).toMatchObject({ reason: 'rest-already-active' });
    }
    for (const actor of ['a', 'b'])
      state = commit(
        state,
        progressResidentRest(state, `${actor}-sleep-${i}`, i * 2000 + 1000),
        applyResidentRestEvent,
      );
  }
  // Each resident keeps only the latest finished session until they start another.
  expect(Object.keys(state.sessions).sort()).toEqual([`a-sleep-${N - 1}`, `b-sleep-${N - 1}`]);
  expect(state.sessions[`a-sleep-${N - 1}`]).toMatchObject({ status: 'completed' });
  state = commit(state, sleep('a', N, N * 2000), applyResidentRestEvent);
  expect(Object.keys(state.sessions).sort()).toEqual([`a-sleep-${N}`, `b-sleep-${N - 1}`]);
  expect(state.activeByActor).toEqual({ a: `a-sleep-${N}` });
});

test('study: finished courses leave the table; the active course and its escrow stay', () => {
  let state: ElapsedStudyState = emptyElapsedStudyState();
  const terms = {
    modelVersion: 'external-study-model-v1',
    sourceKind: 'external-course' as const,
    sourceId: 'external-education',
    fundingAuthorityId: 'quote',
    allocation: {
      residentMicros: 1_000_000,
      treasuryMicros: 0,
      inventoryNanoUnits: {},
      educationNanoPoints: 1_000_000_000,
    },
  };
  const study = (i: number) =>
    startElapsedStudy({
      state,
      actorId: 'alice',
      id: `course-${i}`,
      locationId: 'school',
      at: i * 2000,
      durationMs: 1000,
      terms,
    });
  for (let i = 0; i < N; i++) {
    state = commit(state, study(i), applyElapsedStudyEvent);
    expect(study(i + 1)).toMatchObject({ reason: 'study-already-active' });
    state = commit(
      state,
      progressElapsedStudy(state, `course-${i}`, i * 2000 + 1000),
      applyElapsedStudyEvent,
    );
  }
  expect(Object.keys(state.sessions)).toEqual([`course-${N - 1}`]);
  state = commit(state, study(N), applyElapsedStudyEvent);
  expect(Object.keys(state.sessions)).toEqual([`course-${N}`]);
});

test('public labor: retiring finished sessions moves no escrow', () => {
  let state: PublicLaborState = emptyPublicLaborState();
  const terms = {
    ...quoteEarnedLaborCompensation({
      quotedWage: 10,
      laborSeconds: 1,
      pay: { version: 'labor-proportional-pay-v1', referenceSeconds: 3600 },
    }),
    sourceKind: 'initial-public-employment-regime' as const,
    sourceId: 'initial-public-employment-v1',
    occupation: 'Caretaker',
    quotedWage: 10,
    referenceSeconds: 3600,
    energyCostPerHour: 1,
    satietyCostPerHour: 1,
  };
  const work = (i: number) =>
    startPublicLabor({
      state,
      id: `work-${i}`,
      actorId: 'alice',
      locationId: 'hall',
      at: i * 2000,
      durationMs: 1000,
      terms,
      availableTreasuryMicros: terms.grossMicros,
    });
  for (let i = 0; i < N; i++) {
    state = commit(state, work(i), applyPublicLaborEvent);
    expect(work(i + 1)).toMatchObject({ reason: 'public-labor-already-active' });
    expect(publicLaborEscrowBalance(state)).toBe(terms.grossMicros / 1e6);
    state = commit(
      state,
      progressPublicLabor(state, `work-${i}`, i * 2000 + 1000),
      applyPublicLaborEvent,
    );
    expect(publicLaborEscrowBalance(state)).toBe(0);
  }
  expect(Object.keys(state.sessions)).toEqual([`work-${N - 1}`]);
});

test('enterprise labor: the adapter keeps finished sessions that still carry unpaid wages', () => {
  let state: ResidentLaborState = emptyResidentLaborState();
  const work = (i: number) =>
    startResidentLabor({
      state,
      actorId: 'alice',
      id: `work-${i}`,
      enterpriseId: 'firm',
      locationId: 'shop',
      occupation: 'Clerk',
      at: i * 2000,
      durationMs: 1000,
      energyCostPerHour: 1,
      satietyCostPerHour: 1,
    });
  for (let i = 0; i < 3; i++) {
    state = commit(state, work(i), applyResidentLaborEvent);
    expect(work(i + 1)).toMatchObject({ reason: 'labor-already-active' });
    state = commit(
      state,
      progressResidentLabor(state, `work-${i}`, i * 2000 + 1000),
      applyResidentLaborEvent,
    );
  }
  // The domain applier keeps every finished session; the adapter decides with the employer's claims.
  expect(Object.keys(state.sessions)).toHaveLength(3);
  const retired = retireResidentLaborSessions(state, 'alice', (id) => id === 'work-1');
  expect(Object.keys(retired.sessions)).toEqual(['work-1']);
  expect(retireResidentLaborSessions(retired, 'bob', () => false)).toBe(retired);
});

test('session retirement looks up one resident, and a copied table is indexed afresh', () => {
  const sessions: Record<string, { actorId: string; status: string }> = {
    'a-rest': { actorId: 'a', status: 'completed' },
    'a-work': { actorId: 'a', status: 'active' },
    'b-rest': { actorId: 'b', status: 'completed' },
  };
  const a = sessionIdsOf(sessions, 'a');
  expect([...a].sort()).toEqual(['a-rest', 'a-work']);
  expect(sessionIdsOf(sessions, 'missing')).toEqual([]);
  const retired = retireFinishedSessions(sessions, 'a');
  expect(Object.keys(retired).sort()).toEqual(['a-work', 'b-rest']);
  // A table built from the retired one is a new object; its index reflects its own entries.
  const copied = { ...retired };
  expect(sessionIdsOf(copied, 'b')).toEqual(['b-rest']);
  const aCopied = sessionIdsOf(copied, 'a');
  expect([...aCopied].sort()).toEqual(['a-work']);
  expect(sessions['a-rest']).toBeDefined();
});
