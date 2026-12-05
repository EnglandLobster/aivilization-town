import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import {
  PUBLIC_SERVICES_POLICY,
  applyPublicCare,
  applyPublicServicesChange,
  decidePublicCare,
  enactPublicServices,
  publicServicesWage,
  servicePosts,
  spendableMicros,
  type OccupationCatalog,
  type ProvidedService,
  type PublicCareQuote,
  type PublicServicesChanged,
} from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/**
 * public-services-v1 world adapter: budget accounts pay the services named for them, public wages
 * and the hospital's terms are the ones residents set. The rules are in the society domain.
 */

/** Current balance of a public budget account (0 when nothing was ever allocated to it). */
export function publicServiceBalance(w: WorldProjection, service: string): number {
  return w.publicBudget?.serviceBalances[service] ?? 0;
}
/** Moves money into (+) or out of (-) a public budget account; never below zero. */
export function movePublicServiceBalance(
  w: WorldProjection,
  service: string,
  delta: number,
): WorldProjection {
  if (delta === 0) return w;
  const balance = publicServiceBalance(w, service) + delta;
  if (!Number.isFinite(balance) || balance < -1e-9) throw Error('public-service-account-overdrawn');
  return {
    ...w,
    publicBudget: {
      cumulativeSpendingByService: { ...w.publicBudget?.cumulativeSpendingByService },
      serviceBalances: { ...w.publicBudget?.serviceBalances, [service]: Math.max(0, balance) },
      lastSettledAt: w.publicBudget?.lastSettledAt ?? w.clock.now,
    },
  };
}

/** The wage per reference period a public occupation pays now: the residents' setting, or the founding one. */
export function publicLaborQuotedWage(w: WorldProjection, occupation: string): number | undefined {
  const c = w.publicLabor?.configuration;
  if (!c || !Object.hasOwn(c.occupationWages, occupation)) return undefined;
  return w.publicServices
    ? publicServicesWage(w.publicServices, occupation, c.pay.referenceSeconds)
    : c.occupationWages[occupation];
}

export function decideServicesAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  occupations: OccupationCatalog,
): { accepted: true; change: PublicServicesChanged } | { accepted: false; reason: string } {
  const a = p.action;
  if (a.kind !== 'set-services' || !w.publicServices)
    return { accepted: false, reason: 'public-services-not-enabled' };
  try {
    return {
      accepted: true,
      change: enactPublicServices({
        state: w.publicServices,
        at: w.clock.now,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        source: {
          kind: 'public-decision',
          proposalId: p.id,
          actorId,
          procedureRevision: p.procedureRevision,
        },
        occupations,
      }),
    };
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : 'invalid-public-services-change',
    };
  }
}
export function applyServicesAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: PublicServicesChanged,
): WorldProjection {
  // The recorded change is exactly what this decision authorized. Whether its terms fit the town's
  // occupations was decided when it was made; replay does not consult the catalog.
  const a = p.action,
    s = w.publicServices;
  if (
    a.kind !== 'set-services' ||
    !s ||
    a.expectedRevision !== s.current.revision ||
    !publicEqual(recorded, {
      previousRevision: s.current.revision,
      next: {
        revision: s.current.revision + 1,
        terms: a.terms,
        changedAt: w.clock.now,
        source: {
          kind: 'public-decision',
          proposalId: p.id,
          actorId,
          procedureRevision: p.procedureRevision,
        },
      },
    })
  )
    throw Error('public-services-effect-mismatch');
  return { ...w, publicServices: applyPublicServicesChange(s, recorded) };
}

/** One admission to care: who paid what of the fee, and the transfers to the outside provider. */
export type PublicCareChargedPayload = {
  readonly agentId: string;
  readonly quote: PublicCareQuote;
  readonly transactions: readonly AccountingTransaction[];
};
const CARE_PROVIDER = economicAccount('external', 'medical-services');
function careTransactions(eventId: string, agentId: string, q: PublicCareQuote) {
  // public-service-provision-v1: the town's own clinic takes the patient's share directly; no
  // budget account or the treasury pays anything, so no outside provider is involved.
  if (q.provider === 'public-staffed') {
    return q.residentMicros > 0
      ? [
          createMoneyTransfer({
            transactionId: `${eventId}:care:patient`,
            reason: 'public-care-patient',
            from: economicAccount('agent', agentId),
            to: economicAccount('public-service', PUBLIC_SERVICES_POLICY.accounts.care),
            amount: q.residentMicros / 1_000_000,
          }),
        ]
      : [];
  }
  const healthcare = PUBLIC_SERVICES_POLICY.accounts.care;
  return (
    [
      [economicAccount('public-service', healthcare), q.accountMicros, 'healthcare-account'],
      [economicAccount('treasury', 'public-treasury'), q.treasuryMicros, 'treasury'],
      [economicAccount('agent', agentId), q.residentMicros, 'patient'],
    ] as const
  )
    .filter(([, micros]) => micros > 0)
    .map(([from, micros, payer]) =>
      createMoneyTransfer({
        transactionId: `${eventId}:care:${payer}`,
        reason: `public-care-${payer}`,
        from,
        to: CARE_PROVIDER,
        amount: micros / 1_000_000,
      }),
    );
}
/**
 * Decides one admission to care on current facts (the patient's balance after any station charge
 * already applied to `w`). Replay re-runs it on the pre-event state as proof.
 */
export function decideWorldPublicCare(
  w: WorldProjection,
  agentId: string,
  durationSeconds: number,
): { accepted: true; quote: PublicCareQuote } | { accepted: false; reason: string } {
  const s = w.publicServices,
    a = w.agents[agentId];
  if (!s || !a) return { accepted: false, reason: 'public-services-not-enabled' };
  const carePlace = PUBLIC_SERVICES_POLICY.accounts.care;
  return decidePublicCare({
    state: s,
    at: w.clock.now,
    durationSeconds,
    healthcareMicros: spendableMicros(publicServiceBalance(w, carePlace)),
    treasuryMicros: spendableMicros(w.treasury),
    patientMicros: spendableMicros(a.balance),
    // public-service-provision-v1: only the world knows the patient's place and who is on duty.
    ...(s.provision && a.locationId && servicePostLocations(w, 'healthcare').includes(a.locationId)
      ? { staffing: { onDutyStaff: onDutyStaff(w, 'healthcare', a.locationId, w.clock.now) } }
      : {}),
  });
}
export function publicCareChargedPayload(
  eventId: string,
  agentId: string,
  quote: PublicCareQuote,
): PublicCareChargedPayload {
  return { agentId, quote, transactions: careTransactions(eventId, agentId, quote) };
}
export function applyPublicCareChargedProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PublicCareCharged') return undefined;
  const p = e.payload,
    a = w.agents[p.agentId];
  const expected = decideWorldPublicCare(w, p.agentId, p.quote.durationSeconds);
  if (
    !a ||
    !w.publicServices ||
    e.occurredAt !== w.clock.now ||
    !expected.accepted ||
    !publicEqual(expected.quote, p.quote) ||
    !publicEqual(careTransactions(e.id, p.agentId, expected.quote), p.transactions)
  )
    throw Error('public-care-charge-proof-mismatch');
  const q = expected.quote;
  const staffed = q.provider === 'public-staffed';
  const next = staffed
    ? movePublicServiceBalance(
        w,
        PUBLIC_SERVICES_POLICY.accounts.care,
        q.residentMicros / 1_000_000,
      )
    : movePublicServiceBalance(
        w,
        PUBLIC_SERVICES_POLICY.accounts.care,
        -q.accountMicros / 1_000_000,
      );
  return {
    ...next,
    ...(next.treasury === undefined
      ? {}
      : { treasury: next.treasury - q.treasuryMicros / 1_000_000 }),
    agents: { ...next.agents, [a.agentId]: { ...a, balance: a.balance - q.residentMicros / 1e6 } },
    moneySupply:
      next.moneySupply + p.transactions.reduce((n, t) => n + calculateCirculatingMoneyDelta(t), 0),
    publicServices: applyPublicCare(w.publicServices, q),
  };
}

/**
 * public-service-provision-v1: how many workers are actually on duty for a service at `at` — an
 * active v4 session, the service matching, started at or before `at` and not ended, the worker
 * present at the session's place. Keys are sorted, so replay is order-independent.
 */
export function onDutyStaff(
  w: WorldProjection,
  service: ProvidedService,
  locationId: string | undefined,
  at: number,
): number {
  const state = w.publicLabor;
  if (!state || !servicePosts(state.process.policy)) return 0;
  const post = state.configuration.posts?.find((candidate) => candidate.service === service);
  if (!post) return 0;
  let count = 0;
  for (const id of Object.keys(state.process.sessions).sort()) {
    const s = state.process.sessions[id]!;
    if (
      s.status !== 'active' ||
      s.terms.service !== service ||
      !post.occupations.includes(s.terms.occupation) ||
      !post.locationIds.includes(s.locationId) ||
      s.startedAt > at ||
      at >= s.until ||
      (locationId !== undefined && s.locationId !== locationId)
    )
      continue;
    const a = w.agents[s.actorId];
    if (!a || a.locationId !== s.locationId) continue;
    count += 1;
  }
  return count;
}

/** public-service-provision-v1: the places a service's public posts are worked at, ascending. */
export function servicePostLocations(
  w: WorldProjection,
  service: ProvidedService,
): readonly string[] {
  const post = w.publicLabor?.configuration.posts?.find(
    (candidate) => candidate.service === service,
  );
  return post ? post.locationIds : [];
}
