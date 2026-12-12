import {
  PUBLIC_COURTS_GRANT,
  type PublicAction,
  type PublicCourtsGrant,
  type PublicGovernanceState,
} from './model';
import { assertPublicGrant, publicId, publicText, publicTime } from './validation';

/**
 * town-courts-v1: adjudication is public infrastructure (SOCIETY_ARCHITECTURE §4.1). A party to a
 * commerce record that holds money or goods (an order, a deposit) or claims money (a payment
 * request) files a case against the other party, paying a filing fee to the treasury; the other
 * party may answer. An elected judge rules within the remedies code can enforce, and the ruling is
 * executed in the same commit: divide what the record holds in escrow, or order a bounded payment
 * from one party to the other, paid from what the payer has (a shortfall is recorded, never owed),
 * or dismiss. A case nobody rules on lapses after the pending limit; its escrow follows its normal
 * rules. Text never creates facts: a claim, an answer and a ruling's reasons are attributed words;
 * only the linked record and the executed remedy are facts. Fees, the payment cap, the pending
 * limit and the docket's capacity are town parameters residents set (`set-courts`).
 */
const DAY = 86_400_000;
export const TOWN_COURTS_POLICY = {
  version: 'town-courts-v1',
  bounds: {
    /** Money paid to the treasury to file a case. */
    filingFee: { min: 0, max: 50_000 },
    /** The largest payment one ruling may order. */
    maxOrderedPayment: { min: 0, max: 500_000 },
    /** A case not ruled on within this long after filing lapses. */
    pendingLimitMs: { min: DAY, max: 30 * DAY },
    /** Cases pending at once; a filing beyond it is refused. */
    docketCapacity: { min: 1, max: 1_000 },
  },
  maxClaimChars: 2_000,
  maxRemedySoughtChars: 500,
  maxAnswerChars: 2_000,
} as const;
/**
 * A town's money scale for its court, from its definition: the largest payment one ruling may
 * order. A town whose definition gives one runs `town-courts-v2`, the same court with that bound;
 * without one it runs `town-courts-v1` and its bounds above, unchanged.
 */
export type CourtScale = { readonly maxOrderedPayment: number };
export const TOWN_COURTS_SCALED_VERSION = 'town-courts-v2';
/**
 * town-courts-v3: town-courts-v2 (with the scale's bound, or v1's without one) whose rulings are
 * checked against the record itself (`CourtRecordFacts`): an ordered payment never exceeds what
 * the record is for (the order's total, the deposit, the amount requested), and a payment request
 * alone binds nobody: a respondent who never agreed to it and paid nothing on it cannot be ordered
 * to pay on it (the judge may dismiss, or order the claimant to pay).
 */
export const TOWN_COURTS_CHECKED_VERSION = 'town-courts-v3';
type CourtBounds = {
  readonly [K in keyof (typeof TOWN_COURTS_POLICY)['bounds']]: {
    readonly min: number;
    readonly max: number;
  };
};
export type TownCourtsPolicy =
  | typeof TOWN_COURTS_POLICY
  | (Omit<typeof TOWN_COURTS_POLICY, 'version' | 'bounds'> & {
      readonly version: typeof TOWN_COURTS_SCALED_VERSION | typeof TOWN_COURTS_CHECKED_VERSION;
      readonly bounds: CourtBounds;
    });
export type TownCourtsVersion = TownCourtsPolicy['version'];
/** Throws `invalid-court-scale`. */
export function assertCourtScale(scale: CourtScale): void {
  if (
    !scale ||
    typeof scale !== 'object' ||
    Array.isArray(scale) ||
    Object.keys(scale).length !== 1 ||
    !scaleMoney(scale.maxOrderedPayment)
  )
    throw Error('invalid-court-scale');
}
/**
 * The court policy a town runs: v1 without a scale, v2 with the scale's bound; asked for
 * `town-courts-v3`, v3 with the scale's bound (v1's bound without one).
 */
export function townCourtsPolicy(
  scale?: CourtScale,
  version?: typeof TOWN_COURTS_CHECKED_VERSION,
): TownCourtsPolicy {
  if (version !== undefined && version !== TOWN_COURTS_CHECKED_VERSION)
    throw Error('invalid-court-policy-version');
  if (scale === undefined && version === undefined) return TOWN_COURTS_POLICY;
  if (scale !== undefined) assertCourtScale(scale);
  return {
    ...TOWN_COURTS_POLICY,
    version: version ?? TOWN_COURTS_SCALED_VERSION,
    bounds: {
      ...TOWN_COURTS_POLICY.bounds,
      maxOrderedPayment: {
        min: 0,
        max: scale?.maxOrderedPayment ?? TOWN_COURTS_POLICY.bounds.maxOrderedPayment.max,
      },
    },
  };
}
/** The scale a court policy was made from (undefined for v1; v3 always records its bound). */
export function courtScaleOf(policy: TownCourtsPolicy): CourtScale | undefined {
  return policy.version === TOWN_COURTS_POLICY.version
    ? undefined
    : { maxOrderedPayment: policy.bounds.maxOrderedPayment.max };
}
/**
 * The court grant of a town of this scale (v2 records the scale its terms are checked against);
 * asked for `town-courts-v3`, the v3 grant, recording the scale (v1's bound without one).
 */
export function publicCourtsGrant(
  scale?: CourtScale,
  version?: typeof TOWN_COURTS_CHECKED_VERSION,
): PublicCourtsGrant {
  if (scale === undefined && version === undefined) return PUBLIC_COURTS_GRANT;
  const policy = townCourtsPolicy(scale, version);
  return {
    ...PUBLIC_COURTS_GRANT,
    version: version ?? TOWN_COURTS_SCALED_VERSION,
    scale: { maxOrderedPayment: policy.bounds.maxOrderedPayment.max },
  };
}
export type CourtTerms = {
  readonly filingFee: number;
  readonly maxOrderedPayment: number;
  readonly pendingLimitMs: number;
  readonly docketCapacity: number;
};
export type CourtTermsSource =
  | { readonly kind: 'founding' }
  | {
      /** A voted decision, or an office act (its ID in `proposalId`). */
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type CourtTermsRevision = {
  readonly revision: number;
  readonly terms: CourtTerms;
  readonly changedAt: number;
  readonly source: CourtTermsSource;
};
export type CourtTermsChanged = {
  readonly previousRevision: number;
  readonly next: CourtTermsRevision;
};
/** The commerce record a case is about. */
export type CourtRecordRef = {
  readonly kind: 'order' | 'deposit' | 'payment-request';
  readonly id: string;
};
/** What a judge can order: all of it executed by code in the ruling's commit. */
export type CourtRemedy =
  | { readonly kind: 'dismiss' }
  /** Of what the order or deposit holds in escrow now, `toClaimant` to the filer, the rest to the other party. */
  | { readonly kind: 'escrow'; readonly toClaimant: number }
  /** One party pays the other up to `amount`, from what they have; the rest is recorded as shortfall. */
  | {
      readonly kind: 'payment';
      readonly payer: 'claimant' | 'respondent';
      readonly amount: number;
    };
export type CourtRuling = {
  /** The judge's office act that issued it (reversible by a direct invalidate-decision naming it). */
  readonly actId: string;
  readonly judgeId: string;
  readonly at: number;
  readonly remedy: CourtRemedy;
  readonly escrow?: {
    readonly held: number;
    readonly toClaimant: number;
    readonly toRespondent: number;
  };
  readonly payment?: {
    readonly payerId: string;
    readonly payeeId: string;
    readonly ordered: number;
    readonly paid: number;
    /** Recorded, not owed: no debt is created. */
    readonly shortfall: number;
  };
};
export type CourtCase = {
  /** `case-N`, in filing order; it never changes. */
  readonly id: string;
  readonly n: number;
  readonly filerId: string;
  readonly respondentId: string;
  readonly record: CourtRecordRef;
  /** The filer's own words. */
  readonly claim: string;
  readonly remedySought: string;
  readonly fee: number;
  readonly filedAt: number;
  /** Filing time plus the pending limit in force at filing. */
  readonly lapsesAt: number;
  readonly revision: number;
  readonly status: 'pending' | 'ruled' | 'lapsed';
  readonly answer?: { readonly text: string; readonly at: number };
  readonly ruling?: CourtRuling;
  readonly closedAt?: number;
};
export type PublicCourtsState = {
  readonly policy: TownCourtsPolicy;
  readonly terms: CourtTermsRevision;
  readonly cases: Readonly<Record<string, CourtCase>>;
  readonly caseCount: number;
  /** Pending cases by lapse time (then filing order): the next boundary is the first. */
  readonly pending: readonly { readonly id: string; readonly lapsesAt: number }[];
  /** `kind:id` of a record to its pending case: one open case per record. */
  readonly openByRecord: Readonly<Record<string, string>>;
  /** Case numbers per party, oldest first. */
  readonly byResident: Readonly<Record<string, readonly number[]>>;
  readonly feesCollected: number;
  readonly paymentsPaid: number;
  readonly shortfalls: number;
};
export type CourtEvent =
  | { readonly type: 'CourtCaseFiled'; readonly case: CourtCase }
  | {
      readonly type: 'CourtCaseAnswered';
      readonly caseId: string;
      readonly previousRevision: number;
      readonly actorId: string;
      readonly text: string;
      readonly at: number;
    }
  | {
      readonly type: 'CourtCaseRuled';
      readonly caseId: string;
      readonly previousRevision: number;
      readonly ruling: CourtRuling;
    };
/** Cases that lapsed at one boundary. */
export type CourtsSettlement = {
  readonly policyVersion: TownCourtsVersion;
  readonly at: number;
  readonly lapsed: readonly string[];
};
type Rejection = { readonly accepted: false; readonly reason: string };
const no = (reason: string): Rejection => ({ accepted: false, reason });
const fail = (reason = 'invalid-court-event'): never => {
  throw Error(reason);
};
export const courtCaseId = (n: number) => `case-${n}`;
export const courtRecordKey = (r: CourtRecordRef) => `${r.kind}:${r.id}`;
const money = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
/** A scale bound: a positive amount within the safe integers. */
const scaleMoney = (n: unknown): n is number => money(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER;

/** Within the bounds of the court policy in force (`TOWN_COURTS_POLICY` for v1). */
export function assertCourtTerms(t: CourtTerms, policy: Pick<TownCourtsPolicy, 'bounds'>): void {
  const b = policy.bounds;
  const within = (v: unknown, r: { min: number; max: number }, whole: boolean) =>
    money(v) && v >= r.min && v <= r.max && (!whole || Number.isSafeInteger(v));
  if (
    !t ||
    typeof t !== 'object' ||
    Array.isArray(t) ||
    Object.keys(t).length !== 4 ||
    !within(t.filingFee, b.filingFee, false) ||
    !within(t.maxOrderedPayment, b.maxOrderedPayment, false) ||
    !within(t.pendingLimitMs, b.pendingLimitMs, true) ||
    !within(t.docketCapacity, b.docketCapacity, true)
  )
    throw Error('court-terms-outside-bounds');
}
export function assertCourtRemedy(r: CourtRemedy): void {
  const ok =
    !!r &&
    typeof r === 'object' &&
    !Array.isArray(r) &&
    (r.kind === 'dismiss'
      ? Object.keys(r).length === 1
      : r.kind === 'escrow'
        ? Object.keys(r).length === 2 && money(r.toClaimant) && r.toClaimant >= 0
        : r.kind === 'payment' &&
          Object.keys(r).length === 3 &&
          (r.payer === 'claimant' || r.payer === 'respondent') &&
          money(r.amount) &&
          r.amount > 0);
  if (!ok) throw Error('invalid-court-remedy');
}

/** Trusted extension at town creation: the court's actions join the public grant. */
export function enablePublicCourtsAuthority(
  s: PublicGovernanceState,
  scale?: CourtScale,
  /** `town-courts-v3`: the ruling checks; absent: v1 or v2 as the scale says. */
  version?: typeof TOWN_COURTS_CHECKED_VERSION,
): PublicGovernanceState {
  if (s.grant.courts) throw Error('public-courts-already-enabled');
  const grant = {
    ...s.grant,
    actions: [...s.grant.actions, 'set-courts' as const, 'rule-case' as const],
    courts: publicCourtsGrant(scale, version),
  };
  assertPublicGrant(grant);
  return { ...s, grant };
}
/**
 * The town starts with a working court on its founding terms: the fee, payment cap, pending limit
 * and docket are the town's calibration (its definition's institutions), within the bounds above.
 */
export function createPublicCourtsState(
  at: number,
  founding: CourtTerms,
  /** The town's court scale (its definition's); absent: town-courts-v1. */
  scale?: CourtScale,
  /** `town-courts-v3`: the ruling checks; absent: v1 or v2 as the scale says. */
  version?: typeof TOWN_COURTS_CHECKED_VERSION,
): PublicCourtsState {
  if (!publicTime(at)) throw Error('invalid-public-courts-founding');
  const policy = townCourtsPolicy(scale, version);
  assertCourtTerms(founding, policy);
  return {
    policy,
    terms: {
      revision: 1,
      terms: { ...founding },
      changedAt: at,
      source: { kind: 'founding' },
    },
    cases: {},
    caseCount: 0,
    pending: [],
    openByRecord: {},
    byResident: {},
    feesCollected: 0,
    paymentsPaid: 0,
    shortfalls: 0,
  };
}

export function decideCourtTermsChange(input: {
  readonly state: PublicCourtsState;
  readonly at: number;
  readonly expectedRevision: number;
  readonly terms: CourtTerms;
  readonly source: Extract<CourtTermsSource, { kind: 'public-decision' }>;
}): CourtTermsChanged {
  const s = input.state;
  if (input.expectedRevision !== s.terms.revision) throw Error('court-terms-revision-conflict');
  assertCourtTerms(input.terms, s.policy);
  const t = input.terms;
  return {
    previousRevision: s.terms.revision,
    next: {
      revision: s.terms.revision + 1,
      terms: {
        filingFee: t.filingFee,
        maxOrderedPayment: t.maxOrderedPayment,
        pendingLimitMs: t.pendingLimitMs,
        docketCapacity: t.docketCapacity,
      },
      changedAt: input.at,
      source: { ...input.source },
    },
  };
}
/** New terms apply to cases filed from now on; a filed case keeps its lapse time. */
export function applyCourtTermsChange(
  s: PublicCourtsState,
  c: CourtTermsChanged,
): PublicCourtsState {
  if (c.previousRevision !== s.terms.revision || c.next.revision !== s.terms.revision + 1)
    throw Error('court-terms-revision-conflict');
  assertCourtTerms(c.next.terms, s.policy);
  return { ...s, terms: structuredClone(c.next) };
}

/**
 * A party files a case. The application supplies the record's other parties as the world has them
 * (`counterparties`: empty when the actor is not a party), the filer's balance and who is alive.
 * O(log pending).
 */
export function decideCourtFiling(
  s: PublicCourtsState,
  input: {
    readonly actorId: string;
    readonly at: number;
    readonly record: CourtRecordRef;
    readonly counterparties: readonly string[];
    readonly respondentId?: string;
    readonly claim: string;
    readonly remedySought: string;
    readonly balance: number;
    readonly alive: (id: string) => boolean;
  },
): { readonly accepted: true; readonly event: CourtEvent } | Rejection {
  const p = s.policy;
  if (!publicTime(input.at) || !publicId(input.actorId) || !input.alive(input.actorId))
    return no('court-living-resident-required');
  if (
    !input.record ||
    !['order', 'deposit', 'payment-request'].includes(input.record.kind) ||
    !publicId(input.record.id)
  )
    return no('invalid-court-record');
  if (!input.counterparties.length) return no('court-filer-not-a-party');
  const respondentId =
    input.respondentId ?? (input.counterparties.length === 1 ? input.counterparties[0] : undefined);
  if (respondentId === undefined) return no('court-respondent-required');
  if (!input.counterparties.includes(respondentId) || respondentId === input.actorId)
    return no('court-respondent-not-a-party');
  if (!input.alive(respondentId)) return no('court-respondent-not-in-town');
  if (!publicText(input.claim, p.maxClaimChars)) return no('court-claim-required');
  if (!publicText(input.remedySought, p.maxRemedySoughtChars))
    return no('court-remedy-sought-required');
  if (Object.hasOwn(s.openByRecord, courtRecordKey(input.record)))
    return no('court-case-already-open-for-record');
  const t = s.terms.terms;
  if (s.pending.length >= t.docketCapacity) return no('court-docket-full');
  if (!(input.balance >= t.filingFee)) return no('court-filing-fee-unaffordable');
  const n = s.caseCount + 1;
  return {
    accepted: true,
    event: {
      type: 'CourtCaseFiled',
      case: {
        id: courtCaseId(n),
        n,
        filerId: input.actorId,
        respondentId,
        record: { kind: input.record.kind, id: input.record.id },
        claim: input.claim,
        remedySought: input.remedySought,
        fee: t.filingFee,
        filedAt: input.at,
        lapsesAt: input.at + t.pendingLimitMs,
        revision: 1,
        status: 'pending',
      },
    },
  };
}
/** The respondent answers once, in their own words, while the case is pending. */
export function decideCourtAnswer(
  s: PublicCourtsState,
  input: {
    readonly actorId: string;
    readonly at: number;
    readonly caseId: string;
    readonly text: string;
  },
): { readonly accepted: true; readonly event: CourtEvent } | Rejection {
  const c = Object.hasOwn(s.cases, input.caseId) ? s.cases[input.caseId] : undefined;
  if (!c) return no('court-case-not-found');
  if (c.respondentId !== input.actorId) return no('court-respondent-required');
  if (c.status !== 'pending') return no('court-case-not-pending');
  if (c.answer) return no('court-case-already-answered');
  if (!publicText(input.text, s.policy.maxAnswerChars)) return no('court-answer-required');
  return {
    accepted: true,
    event: {
      type: 'CourtCaseAnswered',
      caseId: c.id,
      previousRevision: c.revision,
      actorId: input.actorId,
      text: input.text,
      at: input.at,
    },
  };
}
/**
 * What the record a case is about says, as the world has it now (town-courts-v3). The application
 * reads it from the linked commerce record (`courtRecordFacts` in `@aivilization/commerce`).
 */
export type CourtRecordFacts = {
  /** What the record is for: an order's total, a deposit's amount, the amount one payer is asked. */
  readonly principalAmount: number;
  /**
   * The respondent agreed to the record: a party to an order or a deposit, the requester of a
   * payment request; a payer of a request only by an explicit act of their own on it.
   */
  readonly respondentAcknowledged: boolean;
  /** What the respondent has paid on the record (a payer's paid share of a request). */
  readonly paidAmount: number;
};
function courtRecordFactsValid(f: CourtRecordFacts | undefined): f is CourtRecordFacts {
  return (
    !!f &&
    typeof f === 'object' &&
    money(f.principalAmount) &&
    f.principalAmount >= 0 &&
    typeof f.respondentAcknowledged === 'boolean' &&
    money(f.paidAmount) &&
    f.paidAmount >= 0
  );
}
/**
 * A ruling on a pending case, decided on current facts: what the record holds in escrow now
 * (`held`; undefined for a payment request or a closed record) and each party's balance. A judge
 * who is a party cannot rule; a party who has left the town cannot be paid or charged. Under
 * town-courts-v3 the record's own facts (`record`, required) bound an ordered payment: never more
 * than the record's principal, and never from a respondent to a payment request who neither
 * agreed to it nor paid on it.
 */
export function decideCourtRuling(
  s: PublicCourtsState,
  input: {
    readonly judgeId: string;
    readonly at: number;
    readonly actId: string;
    readonly action: Extract<PublicAction, { kind: 'rule-case' }>;
    readonly held: number | undefined;
    readonly balance: (id: string) => number;
    readonly alive: (id: string) => boolean;
    /** town-courts-v3: the linked record's facts; ignored before v3. */
    readonly record?: CourtRecordFacts;
  },
): { readonly accepted: true; readonly event: CourtEvent } | Rejection {
  const a = input.action;
  const c = Object.hasOwn(s.cases, a.caseId) ? s.cases[a.caseId] : undefined;
  if (!c) return no('court-case-not-found');
  if (c.status !== 'pending') return no('court-case-not-pending');
  if (c.revision !== a.expectedRevision) return no('court-case-revision-conflict');
  if (input.judgeId === c.filerId || input.judgeId === c.respondentId)
    return no('court-judge-is-party');
  if (!input.alive(c.filerId) || !input.alive(c.respondentId)) return no('court-party-not-in-town');
  try {
    assertCourtRemedy(a.remedy);
  } catch {
    return no('invalid-court-remedy');
  }
  const r = a.remedy;
  const base = { actId: input.actId, judgeId: input.judgeId, at: input.at, remedy: { ...r } };
  let ruling: CourtRuling = base;
  if (r.kind === 'escrow') {
    if (c.record.kind === 'payment-request')
      return no('court-escrow-remedy-needs-order-or-deposit');
    const held = input.held ?? 0;
    if (!(held > 0)) return no('court-no-escrow-held');
    if (r.toClaimant > held) return no('court-escrow-split-above-held');
    ruling = {
      ...base,
      escrow: { held, toClaimant: r.toClaimant, toRespondent: held - r.toClaimant },
    };
  } else if (r.kind === 'payment') {
    if (r.amount > s.terms.terms.maxOrderedPayment) return no('court-payment-above-maximum');
    if (s.policy.version === TOWN_COURTS_CHECKED_VERSION) {
      const f = input.record;
      if (!courtRecordFactsValid(f)) return no('court-record-facts-required');
      if (r.amount > f.principalAmount) return no('court-payment-above-record-amount');
      if (
        c.record.kind === 'payment-request' &&
        r.payer === 'respondent' &&
        !f.respondentAcknowledged &&
        !(f.paidAmount > 0)
      )
        return no('court-payment-request-not-agreed-by-respondent');
    }
    const payerId = r.payer === 'claimant' ? c.filerId : c.respondentId;
    const payeeId = r.payer === 'claimant' ? c.respondentId : c.filerId;
    const paid = Math.min(r.amount, Math.max(0, input.balance(payerId)));
    ruling = {
      ...base,
      payment: { payerId, payeeId, ordered: r.amount, paid, shortfall: r.amount - paid },
    };
  }
  return {
    accepted: true,
    event: { type: 'CourtCaseRuled', caseId: c.id, previousRevision: c.revision, ruling },
  };
}

/** The next instant a pending case lapses. */
export function nextCourtsBoundary(s: PublicCourtsState | undefined): number | undefined {
  return s?.pending[0]?.lapsesAt;
}
/** Cases whose pending limit has passed at `at`, in lapse order. O(lapsing cases). */
export function decideCourtsSettlement(
  s: PublicCourtsState,
  at: number,
): CourtsSettlement | undefined {
  const lapsed: string[] = [];
  for (const p of s.pending) {
    if (p.lapsesAt > at) break;
    lapsed.push(p.id);
  }
  return lapsed.length ? { policyVersion: s.policy.version, at, lapsed } : undefined;
}
export function applyCourtsSettlement(
  s: PublicCourtsState,
  x: CourtsSettlement,
): PublicCourtsState {
  if (x.policyVersion !== s.policy.version || !publicTime(x.at)) fail();
  let next = s;
  for (const id of x.lapsed) {
    const c = next.cases[id];
    if (!c || c.status !== 'pending' || c.lapsesAt > x.at) fail();
    next = closeCase(next, { ...c!, revision: c!.revision + 1, status: 'lapsed', closedAt: x.at });
  }
  return next;
}

function closeCase(s: PublicCourtsState, c: CourtCase): PublicCourtsState {
  const openByRecord = { ...s.openByRecord };
  delete openByRecord[courtRecordKey(c.record)];
  return {
    ...s,
    cases: { ...s.cases, [c.id]: c },
    pending: s.pending.filter((p) => p.id !== c.id),
    openByRecord,
  };
}
/** Where a case lapsing at `lapsesAt` goes in the pending list (after equal times: filing order). */
function insertAt(pending: PublicCourtsState['pending'], lapsesAt: number): number {
  let lo = 0,
    hi = pending.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pending[mid]!.lapsesAt <= lapsesAt) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Applies a recorded court fact; validation only, no decision rerun. */
export function applyCourtEvent(s: PublicCourtsState, e: CourtEvent): PublicCourtsState {
  if (e.type === 'CourtCaseFiled') {
    const c = e.case;
    if (
      c.n !== s.caseCount + 1 ||
      c.id !== courtCaseId(c.n) ||
      Object.hasOwn(s.cases, c.id) ||
      c.status !== 'pending' ||
      c.revision !== 1 ||
      c.filerId === c.respondentId ||
      Object.hasOwn(s.openByRecord, courtRecordKey(c.record)) ||
      !money(c.fee) ||
      c.fee < 0 ||
      c.lapsesAt <= c.filedAt
    )
      fail();
    const i = insertAt(s.pending, c.lapsesAt);
    const byResident = { ...s.byResident };
    for (const id of [c.filerId, c.respondentId]) byResident[id] = [...(byResident[id] ?? []), c.n];
    return {
      ...s,
      cases: { ...s.cases, [c.id]: structuredClone(c) },
      caseCount: c.n,
      pending: [
        ...s.pending.slice(0, i),
        { id: c.id, lapsesAt: c.lapsesAt },
        ...s.pending.slice(i),
      ],
      openByRecord: { ...s.openByRecord, [courtRecordKey(c.record)]: c.id },
      byResident,
      feesCollected: s.feesCollected + c.fee,
    };
  }
  const c = s.cases[e.caseId] ?? fail();
  if (c.revision !== e.previousRevision || c.status !== 'pending') fail();
  if (e.type === 'CourtCaseAnswered') {
    if (c.answer || c.respondentId !== e.actorId || !publicText(e.text, s.policy.maxAnswerChars))
      fail();
    return {
      ...s,
      cases: {
        ...s.cases,
        [c.id]: { ...c, revision: c.revision + 1, answer: { text: e.text, at: e.at } },
      },
    };
  }
  const r = e.ruling;
  if (r.judgeId === c.filerId || r.judgeId === c.respondentId) fail();
  return {
    ...closeCase(s, {
      ...c,
      revision: c.revision + 1,
      status: 'ruled',
      ruling: structuredClone(r),
      closedAt: r.at,
    }),
    paymentsPaid: s.paymentsPaid + (r.payment?.paid ?? 0),
    shortfalls: s.shortfalls + (r.payment?.shortfall ?? 0),
  };
}
