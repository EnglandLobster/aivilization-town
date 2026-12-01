import { cumulativeUnitAllocation } from '@aivilization/economy';
import {
  earnedLaborWithholding,
  EARNED_LABOR_WITHHOLDING_VERSION,
  type EarnedLaborCompensation,
} from './wage';
import { retireFinishedSessions } from './sessionRetention';

export const PUBLIC_LABOR_POLICY = {
  /** v2: only the worker's own active session limits a start; finished sessions leave the table. */
  version: 'resident-public-labor-v2',
  funding: 'treasury-prefunded-gross-wage',
  source: 'initial-public-employment-regime',
  cadenceMs: 60000,
  maxDurationMs: 86400000,
  moneyScale: 1000000,
} as const;
/**
 * public-services-v1: public wages are paid as work happens. Nothing is reserved at the start; each
 * settlement pays the elapsed wage from the treasury. When the treasury cannot pay it, the session
 * ends there: what was paid is the worker's, the unpaid remainder lapses (recorded, never owed).
 */
export const PUBLIC_LABOR_PAID_AS_EARNED_POLICY = {
  version: 'resident-public-labor-v3',
  funding: 'public-funds-paid-as-earned',
  source: 'initial-public-employment-regime',
  cadenceMs: 60000,
  maxDurationMs: 86400000,
  moneyScale: 1000000,
} as const;
export type PublicLaborPolicy =
  | typeof PUBLIC_LABOR_POLICY
  | typeof PUBLIC_LABOR_PAID_AS_EARNED_POLICY;
export const paidAsEarned = (p: PublicLaborPolicy) =>
  p.version === PUBLIC_LABOR_PAID_AS_EARNED_POLICY.version;
export type PublicLaborTerms = EarnedLaborCompensation & {
  readonly sourceKind: typeof PUBLIC_LABOR_POLICY.source;
  readonly sourceId: string;
  readonly occupation: string;
  readonly quotedWage: number;
  readonly referenceSeconds: number;
  readonly energyCostPerHour: number;
  readonly satietyCostPerHour: number;
};
export type PublicLaborSession = {
  readonly id: string;
  readonly actorId: string;
  readonly locationId: string;
  readonly revision: number;
  readonly startedAt: number;
  readonly until: number;
  readonly settledAt: number;
  readonly elapsedMs: number;
  readonly terms: PublicLaborTerms;
  readonly earnedMicros: number;
  readonly paidMicros: number;
  readonly withheldMicros: number;
  readonly refundedMicros: number;
  /** resident-public-labor-v3 only: earned gross that public funds could not pay (never owed). */
  readonly lapsedMicros?: number;
  readonly status: 'active' | 'completed' | 'interrupted';
  readonly endReason?:
    | 'completed'
    | 'participant-left'
    | 'employment-ended'
    | 'physical-unavailable'
    | 'permission-ended'
    | 'public-funds-exhausted';
};
export type PublicLaborState = {
  readonly policy: PublicLaborPolicy;
  /** Active sessions and each worker's latest finished one; finished sessions hold no escrow. */
  readonly sessions: Readonly<Record<string, PublicLaborSession>>;
  readonly activeByActor: Readonly<Record<string, string>>;
};
export type PublicLaborEvent = {
  readonly type: 'PublicLaborSessionChanged';
  readonly previousRevision: number;
  readonly session: PublicLaborSession;
};
type Decision =
  | { readonly accepted: true; readonly events: readonly PublicLaborEvent[] }
  | { readonly accepted: false; readonly reason: string };
const unit = (n: number) => Number.isSafeInteger(n) && n >= 0;
const key = (s: string) =>
  typeof s === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(s) &&
  !['__proto__', 'prototype', 'constructor'].includes(s);
const no = (reason: string): Decision => ({ accepted: false, reason });
export function assertPublicLaborPolicy(p: PublicLaborPolicy) {
  const known = paidAsEarned(p) ? PUBLIC_LABOR_PAID_AS_EARNED_POLICY : PUBLIC_LABOR_POLICY;
  if (
    Object.keys(p).length !== Object.keys(known).length ||
    Object.entries(known).some(([k, v]) => p[k as keyof typeof p] !== v)
  )
    throw Error('unsupported-public-labor-policy');
}
export function emptyPublicLaborState(
  policy: PublicLaborPolicy = PUBLIC_LABOR_POLICY,
): PublicLaborState {
  assertPublicLaborPolicy(policy);
  return { policy: { ...policy }, sessions: {}, activeByActor: {} };
}
function validTerms(t: PublicLaborTerms) {
  return (
    t.sourceKind === PUBLIC_LABOR_POLICY.source &&
    key(t.sourceId) &&
    typeof t.occupation === 'string' &&
    t.occupation.trim().length > 0 &&
    t.occupation.length <= 200 &&
    typeof t.taxPolicyVersion === 'string' &&
    t.taxPolicyVersion.length > 0 &&
    t.taxPolicyVersion.length <= 200 &&
    t.withholdingVersion === EARNED_LABOR_WITHHOLDING_VERSION &&
    [t.grossMicros, t.taxMicros].every(unit) &&
    t.taxMicros <= t.grossMicros &&
    [t.quotedWage, t.referenceSeconds, t.energyCostPerHour, t.satietyCostPerHour].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) &&
    t.referenceSeconds > 0
  );
}
function decision(state: PublicLaborState, event: PublicLaborEvent): Decision {
  try {
    applyPublicLaborEvent(state, event);
    return { accepted: true, events: [event] };
  } catch (error) {
    return no(error instanceof Error ? error.message : 'invalid-public-labor');
  }
}
export function startPublicLabor(input: {
  state: PublicLaborState;
  id: string;
  actorId: string;
  locationId: string;
  at: number;
  durationMs: number;
  terms: PublicLaborTerms;
  availableTreasuryMicros: number;
}): Decision {
  if (!unit(input.availableTreasuryMicros) || !validTerms(input.terms))
    return no('invalid-public-labor-funding');
  const asEarned = paidAsEarned(input.state.policy);
  // v3 reserves nothing; it refuses only when public funds cannot pay anything at all.
  if (asEarned && input.availableTreasuryMicros === 0) return no('public-wage-funds-empty');
  if (!asEarned && input.availableTreasuryMicros < input.terms.grossMicros)
    return no('public-wage-full-funding-required');
  if (Object.hasOwn(input.state.sessions, input.id)) return no('public-labor-id-exists');
  if (input.state.activeByActor[input.actorId]) return no('public-labor-already-active');
  return decision(input.state, {
    type: 'PublicLaborSessionChanged',
    previousRevision: 0,
    session: {
      id: input.id,
      actorId: input.actorId,
      locationId: input.locationId,
      revision: 1,
      startedAt: input.at,
      until: input.at + input.durationMs,
      settledAt: input.at,
      elapsedMs: 0,
      terms: input.terms,
      earnedMicros: 0,
      paidMicros: 0,
      withheldMicros: 0,
      refundedMicros: 0,
      ...(asEarned ? { lapsedMicros: 0 } : {}),
      status: 'active',
    },
  });
}
/**
 * Settles elapsed work. Under v3 `availablePublicMicros` is what the treasury can pay now: the
 * elapsed wage is paid up to it; any shortfall lapses and ends the session at this point.
 */
export function progressPublicLabor(
  state: PublicLaborState,
  id: string,
  at: number,
  availablePublicMicros?: number,
): Decision {
  const old = state.sessions[id];
  if (!old || old.status !== 'active') return no('public-labor-not-active');
  if (!unit(at) || at < old.settledAt) return no('invalid-public-labor-time');
  const through = Math.min(at, old.until);
  if (through === old.settledAt) return { accepted: true, events: [] };
  const elapsedMs = through - old.startedAt,
    earnedMicros = cumulativeUnitAllocation(
      old.terms.grossMicros,
      elapsedMs,
      old.until - old.startedAt,
    );
  if (paidAsEarned(state.policy)) {
    if (availablePublicMicros === undefined || !unit(availablePublicMicros))
      return no('invalid-public-labor-funding');
    const due = earnedMicros - old.earnedMicros,
      paid = Math.min(due, availablePublicMicros),
      paidMicros = old.paidMicros + paid,
      lapsed = due - paid;
    return decision(state, {
      type: 'PublicLaborSessionChanged',
      previousRevision: old.revision,
      session: {
        ...old,
        revision: old.revision + 1,
        settledAt: through,
        elapsedMs,
        earnedMicros,
        paidMicros,
        withheldMicros: earnedLaborWithholding(old.terms, paidMicros),
        lapsedMicros: (old.lapsedMicros ?? 0) + lapsed,
        ...(through === old.until
          ? { status: 'completed' as const, endReason: 'completed' as const }
          : lapsed > 0
            ? { status: 'interrupted' as const, endReason: 'public-funds-exhausted' as const }
            : {}),
      },
    });
  }
  return decision(state, {
    type: 'PublicLaborSessionChanged',
    previousRevision: old.revision,
    session: {
      ...old,
      revision: old.revision + 1,
      settledAt: through,
      elapsedMs,
      earnedMicros,
      paidMicros: earnedMicros,
      withheldMicros: earnedLaborWithholding(old.terms, earnedMicros),
      ...(through === old.until
        ? { status: 'completed' as const, endReason: 'completed' as const }
        : {}),
    },
  });
}
export function stopPublicLabor(input: {
  state: PublicLaborState;
  id: string;
  actorId: string;
  expectedRevision: number;
  at: number;
  reason?: 'employment-ended' | 'physical-unavailable' | 'permission-ended';
}): Decision {
  const old = input.state.sessions[input.id];
  if (!old || (input.reason ? input.actorId !== 'system' : input.actorId !== old.actorId))
    return no('public-labor-stop-authority-required');
  if (old.status !== 'active') return no('public-labor-not-active');
  if (old.revision !== input.expectedRevision) return no('public-labor-revision-conflict');
  if (input.at !== old.settledAt) return no('public-labor-progress-must-be-settled');
  return decision(input.state, {
    type: 'PublicLaborSessionChanged',
    previousRevision: old.revision,
    session: {
      ...old,
      revision: old.revision + 1,
      status: 'interrupted',
      endReason: input.reason ?? 'participant-left',
      refundedMicros: paidAsEarned(input.state.policy) ? 0 : old.terms.grossMicros - old.paidMicros,
    },
  });
}
/** Validate source-bound, cumulative financial facts. Live treasury/occupation rules are not rerun on replay. */
export function applyPublicLaborEvent(
  state: PublicLaborState,
  event: PublicLaborEvent,
): PublicLaborState {
  assertPublicLaborPolicy(state.policy);
  const s = event.session,
    old = state.sessions[s.id],
    asEarned = paidAsEarned(state.policy),
    lapsed = s.lapsedMicros ?? 0,
    exhausted = s.endReason === 'public-funds-exhausted';
  if (
    event.type !== 'PublicLaborSessionChanged' ||
    ![s.id, s.actorId, s.locationId].every(key) ||
    !validTerms(s.terms) ||
    ![
      event.previousRevision,
      s.revision,
      s.startedAt,
      s.until,
      s.settledAt,
      s.elapsedMs,
      s.earnedMicros,
      s.paidMicros,
      s.withheldMicros,
      s.refundedMicros,
    ].every(unit) ||
    s.revision !== event.previousRevision + 1 ||
    s.until <= s.startedAt ||
    s.until - s.startedAt > state.policy.maxDurationMs ||
    s.settledAt < s.startedAt ||
    s.settledAt > s.until ||
    s.elapsedMs !== s.settledAt - s.startedAt ||
    !['active', 'completed', 'interrupted'].includes(s.status) ||
    (s.status === 'active'
      ? s.endReason !== undefined || s.settledAt === s.until
      : s.status === 'completed'
        ? s.endReason !== 'completed' || s.settledAt !== s.until
        : ![
            'participant-left',
            'employment-ended',
            'physical-unavailable',
            'permission-ended',
            ...(asEarned ? ['public-funds-exhausted'] : []),
          ].includes(s.endReason ?? '') || s.settledAt === s.until) ||
    s.earnedMicros !==
      cumulativeUnitAllocation(s.terms.grossMicros, s.elapsedMs, s.until - s.startedAt) ||
    (asEarned
      ? !unit(lapsed) ||
        s.paidMicros + lapsed !== s.earnedMicros ||
        s.refundedMicros !== 0 ||
        (exhausted && lapsed === 0)
      : s.lapsedMicros !== undefined ||
        s.paidMicros !== s.earnedMicros ||
        s.refundedMicros !== (s.status === 'active' ? 0 : s.terms.grossMicros - s.paidMicros)) ||
    s.withheldMicros !== earnedLaborWithholding(s.terms, s.paidMicros)
  )
    throw Error('invalid-public-labor-event');
  if (!old) {
    if (
      event.previousRevision !== 0 ||
      s.status !== 'active' ||
      s.elapsedMs !== 0 ||
      state.activeByActor[s.actorId]
    )
      throw Error('invalid-public-labor-start');
  } else if (
    old.revision !== event.previousRevision ||
    old.status !== 'active' ||
    state.activeByActor[s.actorId] !== s.id ||
    (['actorId', 'locationId', 'startedAt', 'until'] as const).some((k) => s[k] !== old[k]) ||
    Object.keys(s.terms).length !== Object.keys(old.terms).length ||
    Object.entries(old.terms).some(([k, v]) => s.terms[k as keyof PublicLaborTerms] !== v) ||
    (s.status === 'interrupted' && !exhausted
      ? s.settledAt !== old.settledAt
      : s.settledAt <= old.settledAt) ||
    s.paidMicros < old.paidMicros ||
    lapsed < (old.lapsedMicros ?? 0) ||
    // A shortfall ends the session (or comes with its completion); other changes lapse nothing.
    (lapsed > (old.lapsedMicros ?? 0) && !exhausted && s.status !== 'completed')
  )
    throw Error('invalid-public-labor-transition');
  const activeByActor = { ...state.activeByActor };
  if (s.status === 'active') activeByActor[s.actorId] = s.id;
  else delete activeByActor[s.actorId];
  // A finished session's escrow is settled (gross = paid + refunded), so retiring it moves no money.
  const sessions = old ? state.sessions : retireFinishedSessions(state.sessions, s.actorId);
  const next = {
    ...state,
    sessions: { ...sessions, [s.id]: structuredClone(s) },
    activeByActor,
  };
  publicLaborEscrowBalance(next);
  return next;
}
export function publicLaborEffects(state: PublicLaborState, event: PublicLaborEvent) {
  applyPublicLaborEvent(state, event);
  const s = event.session,
    old = state.sessions[s.id];
  const asEarned = paidAsEarned(state.policy);
  return {
    /** v3: wages come straight from the treasury as earned; nothing is reserved. */
    fromTreasury: asEarned,
    reservedMicros: old || asEarned ? 0 : s.terms.grossMicros,
    paidMicros: s.paidMicros - (old?.paidMicros ?? 0),
    withheldMicros: s.withheldMicros - (old?.withheldMicros ?? 0),
    refundedMicros: s.refundedMicros - (old?.refundedMicros ?? 0),
    lapsedMicros: (s.lapsedMicros ?? 0) - (old?.lapsedMicros ?? 0),
  };
}
export function publicLaborEscrowBalance(state: PublicLaborState | undefined): number {
  // v3 holds nothing in escrow: wages move straight from the treasury.
  if (state && paidAsEarned(state.policy)) return 0;
  let micros = 0;
  for (const s of Object.values(state?.sessions ?? {})) {
    micros += s.terms.grossMicros - s.paidMicros - s.refundedMicros;
    if (!unit(micros)) throw Error('public-labor-escrow-overflow');
  }
  return micros / PUBLIC_LABOR_POLICY.moneyScale;
}
