import { expect, test } from 'vitest';
import {
  PUBLIC_LABOR_PAID_AS_EARNED_POLICY,
  PUBLIC_LABOR_SERVICE_POSTS_POLICY,
  type PublicLaborPolicy,
} from '@aivilization/society';
import type { WorldProjection } from '@aivilization/world';
import { activePublicLaborContext, publicLaborDetails } from './publicLaborContext';

/**
 * resident-public-labor-v4 reads: a service post is paid from its service account, the treasury only
 * where the provision terms allow a backstop. v2/v3 output stays byte-for-byte as it was.
 */
function world(
  policy: PublicLaborPolicy,
  over: { readonly treasuryBackstop?: boolean; readonly withoutService?: boolean } = {},
): WorldProjection {
  const session = {
    id: 'pl-1',
    actorId: 'r1',
    locationId: 'clinic',
    revision: 3,
    startedAt: 1_000,
    until: 5_000,
    settledAt: 2_000,
    elapsedMs: 3_600_000,
    terms: {
      sourceKind: 'initial-public-employment-regime',
      sourceId: 'teacher',
      occupation: 'teacher',
      quotedWage: 30,
      referenceSeconds: 3_600,
      energyCostPerHour: 0.5,
      satietyCostPerHour: 0.5,
      grossMicros: 30_000_000,
      ...(over.withoutService === true ? {} : { service: 'healthcare' }),
    },
    earnedMicros: 14_224_800,
    paidMicros: 0,
    withheldMicros: 0,
    refundedMicros: 0,
    paidFromAccountMicros: 0,
    lapsedMicros: 14_224_800,
    status: 'active',
  };
  return {
    clock: { now: 2_000 },
    publicLabor: {
      process: {
        policy,
        sessions: { 'pl-1': session },
        activeByActor: { r1: 'pl-1' },
      },
    },
    publicServices: {
      provision: { policy: { treasuryBackstop: over.treasuryBackstop ?? false } },
    },
    publicBudget: { serviceBalances: { healthcare: 0 } },
  } as unknown as WorldProjection;
}

test('v4: a service post is paid from its service account, and says so', () => {
  const w = world(PUBLIC_LABOR_SERVICE_POSTS_POLICY);
  expect(activePublicLaborContext(w, 'r1')).toMatchObject({
    paidFrom: 'service-account-as-earned',
    serviceAccount: 'healthcare',
    serviceAccountBalance: 0,
    treasuryBackstop: false,
    lapsed: 14.2248,
  });
  expect(publicLaborDetails(w, 'pl-1')!.note).not.toContain('from the treasury');
});

test('v4: with a backstop, only what neither the account nor the treasury pays lapses', () => {
  const w = world(PUBLIC_LABOR_SERVICE_POSTS_POLICY, { treasuryBackstop: true });
  const detail = publicLaborDetails(w, 'pl-1')!;
  expect(detail).toMatchObject({ treasuryBackstop: true, serviceAccount: 'healthcare' });
  expect(detail.note).toContain(
    'only what neither the account nor the treasury can pay lapses, and it is never owed',
  );
  expect(detail.note).toContain('The treasury tops up what the account cannot pay');
});

test('v4: a session with no service names the account neutrally instead of blank', () => {
  const w = world(PUBLIC_LABOR_SERVICE_POSTS_POLICY, { withoutService: true });
  const detail = publicLaborDetails(w, 'pl-1')!;
  expect(detail).toMatchObject({ serviceAccount: null, serviceAccountBalance: 0 });
  expect(detail.note).toContain('paid from the service account as it happens');
  expect(detail.note).not.toContain('undefined');
  expect(detail.note).not.toContain('  ');
  expect(activePublicLaborContext(w, 'r1')).toMatchObject({ serviceAccount: null });
});

test('v3: the paid-as-earned treasury shape is unchanged', () => {
  const w = world(PUBLIC_LABOR_PAID_AS_EARNED_POLICY);
  expect(activePublicLaborContext(w, 'r1')).toEqual({
    id: 'pl-1',
    revision: 3,
    sourceKind: 'initial-public-employment-regime',
    startedAt: 1_000,
    until: 5_000,
    settledAt: 2_000,
    elapsedMs: 3_600_000,
    earned: 14.2248,
    paidGross: 0,
    paidFrom: 'treasury-as-earned',
    lapsed: 14.2248,
    readWith: 'town city observe --view labor --section pl-1',
    stopWith: 'town life stop-work --id pl-1 --expected-revision 3',
  });
  expect(publicLaborDetails(w, 'pl-1')!.note).toContain('paid from the treasury');
});
