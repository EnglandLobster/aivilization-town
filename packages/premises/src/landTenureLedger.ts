/**
 * `land-tenure-v1` mechanism (W1 Track E): a parcel belongs to the public body, a use right is a
 * lease granted for a term and a use, and the holder may transfer it or sublease inside it. This
 * file owns the pure decisions and appliers; moving money (a grant premium or rent) is the
 * application layer's job, because a balanced `AccountingTransaction` belongs to `@aivilization/economy`.
 *
 * The invariants here are the ones a replay can check without a clock:
 * - a parcel has at most one current use-right holder at a time;
 * - a sublease stays inside its parent's parcel, term and use, and its lessor is the parent's
 *   current lessee;
 * - a transfer names the current holder and is refused while a lien holds the lease;
 * - rent either moves exactly at a due instant or the lease records an honest breach fact; the
 *   code never pays on the lessee's behalf and never invents a remedy the contract did not write.
 *
 * No I/O, no wall clock, no randomness: `at` is an argument and the ledger is plain state.
 */
import {
  assertDueSchedule,
  type AgreementBreachFact,
  type DueSchedule,
} from '@aivilization/authority';
import {
  assertLandParcel,
  assertLeaseTerms,
  assertSubleaseWithinParent,
  LAND_TENURE_VERSION,
  type LandParcel,
  type LeaseTerms,
} from './landTenure';

/** The public grant policy: the term, least premium and use a parcel's use right may be granted on. */
export type LandGrantPolicy = {
  readonly version: typeof LAND_TENURE_VERSION;
  readonly termMs: number;
  readonly basePremium: number;
  readonly use: string;
  /** Reserved for the multi-zone wave; absent means the town's single zone. */
  readonly zoneId?: string;
};

/** One paid or breached rent movement, as a replayable fact. */
export type LeaseRentFact = {
  readonly leaseId: string;
  readonly parcelId: string;
  readonly lessorId: string;
  readonly lesseeId: string;
  readonly amount: number;
  readonly dueAt: number;
  readonly paid: boolean;
};

/** The land-tenure state a commit applies to: parcels, leases and the single current holder map. */
export type LandTenureLedger = {
  readonly parcels: Readonly<Record<string, LandParcel>>;
  readonly leases: Readonly<Record<string, LeaseTerms>>;
  /** The root lease currently holding each parcel's use right. */
  readonly currentLeaseByParcel: Readonly<Record<string, string>>;
  readonly rentFacts: readonly LeaseRentFact[];
  readonly breaches: readonly AgreementBreachFact[];
};

/** A lease fact a handler can turn into an event without re-deciding anything. */
export type LandLeaseEvent =
  | {
      readonly type: 'LeaseSigned';
      readonly lease: LeaseTerms;
      readonly at: number;
      /** Present for a sublease; the child never becomes the parcel's current root lease. */
      readonly parentLeaseId?: string;
      /** The one-off public grant premium, when the grantor is the public body. */
      readonly premium?: number;
    }
  | {
      readonly type: 'LeaseTransferred';
      readonly lease: LeaseTerms;
      readonly previousLesseeId: string;
      readonly at: number;
    }
  | {
      readonly type: 'LeaseRentDue';
      readonly lease: LeaseTerms;
      readonly amount: number;
      readonly dueAt: number;
      readonly at: number;
    }
  | {
      readonly type: 'LeaseBreached';
      readonly lease: LeaseTerms;
      readonly partyId: string;
      readonly reason: AgreementBreachFact['reason'];
      readonly amount: number;
      readonly at: number;
    };

export type LandTenureAcceptance = {
  readonly accepted: true;
  readonly events: readonly LandLeaseEvent[];
  readonly next: LandTenureLedger;
};

export type LandTenureRefusal = { readonly accepted: false; readonly reason: string };

export type LandTenureDecision = LandTenureAcceptance | LandTenureRefusal;

/** A lien verdict the owning context (credit) asks the asset context for, passed in as data. */
export type LeaseLienVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly pledgeId: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const refuse = (reason: string): LandTenureRefusal => ({ accepted: false, reason });

const invalid = (error: unknown): LandTenureRefusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

/** Throws `invalid-land-grant-policy:<detail>`. */
export function assertLandGrantPolicy(policy: LandGrantPolicy): void {
  if (!isRecord(policy)) throw new Error('invalid-land-grant-policy:shape');
  if (policy.version !== LAND_TENURE_VERSION)
    throw new Error(`invalid-land-grant-policy:version:${String(policy.version)}`);
  if (!isWhole(policy.termMs) || policy.termMs === 0)
    throw new Error('invalid-land-grant-policy:term');
  if (!isNonNegative(policy.basePremium)) throw new Error('invalid-land-grant-policy:premium');
  if (!isName(policy.use)) throw new Error('invalid-land-grant-policy:use');
  if (policy.zoneId !== undefined && !isName(policy.zoneId))
    throw new Error('invalid-land-grant-policy:zone');
}

/** The empty ledger for a set of parcels. A founding lease is applied through `applyLandLeaseEvent`. */
export function createLandTenureLedger(
  parcels: readonly LandParcel[],
  leases: readonly LeaseTerms[] = [],
): LandTenureLedger {
  const byId: Record<string, LandParcel> = {};
  for (const parcel of parcels) {
    assertLandParcel(parcel);
    if (byId[parcel.parcelId] !== undefined)
      throw new Error(`duplicate-land-parcel:${parcel.parcelId}`);
    byId[parcel.parcelId] = { ...parcel };
  }
  let ledger: LandTenureLedger = {
    parcels: byId,
    leases: {},
    currentLeaseByParcel: {},
    rentFacts: [],
    breaches: [],
  };
  // A sublease names its parent, so founding roots apply before their children regardless of
  // the order the definition lists them in.
  const ordered = [
    ...leases.filter((lease) => lease.parentLeaseId === undefined),
    ...leases.filter((lease) => lease.parentLeaseId !== undefined),
  ];
  for (const lease of ordered)
    ledger = applyLandLeaseEvent(ledger, {
      type: 'LeaseSigned',
      lease,
      at: lease.from,
      ...(lease.parentLeaseId === undefined ? {} : { parentLeaseId: lease.parentLeaseId }),
    });
  return ledger;
}

/** The root lease holding a parcel's current use right, if any. */
export function currentLeaseOf(ledger: LandTenureLedger, parcelId: string): LeaseTerms | undefined {
  const leaseId = ledger.currentLeaseByParcel[parcelId];
  return leaseId === undefined ? undefined : ledger.leases[leaseId];
}

/** Every sublease signed under one parent lease, in lease-id order. */
export function subleasesOf(ledger: LandTenureLedger, parentLeaseId: string): LeaseTerms[] {
  return Object.values(ledger.leases)
    .filter((lease) => lease.leaseId !== parentLeaseId)
    .filter((lease) => lease.parentLeaseId === parentLeaseId)
    .sort((a, b) => a.leaseId.localeCompare(b.leaseId));
}

/** True while `at` is inside the lease's term. */
export function leaseActiveAt(lease: LeaseTerms, at: number): boolean {
  return at >= lease.from && at < lease.to;
}

/**
 * The cadence step in simulation milliseconds. `one-off` and `on-event` have no repeating step;
 * a value a town wants differently is a new policy version, not a magic number at a call site.
 */
export const LEASE_CADENCE_MS = {
  'one-off': undefined,
  daily: 86_400_000,
  monthly: 30 * 86_400_000,
  'on-event': undefined,
} as const satisfies Readonly<Record<DueSchedule['cadence'], number | undefined>>;

/**
 * Whether `at` is exactly one of the lease's due instants. Every boundary is checked; a rent
 * movement is never merged across missed boundaries (AGENTS.md §4).
 */
export function leaseRentDueAt(lease: LeaseTerms, at: number): boolean {
  const start = lease.due.firstDueAt;
  if (at < start) return false;
  const step = LEASE_CADENCE_MS[lease.due.cadence];
  if (step === undefined) return lease.due.cadence === 'one-off' && at === start;
  return (at - start) % step === 0;
}

/** The next due instant at or after `at`, or undefined for a non-repeating schedule. */
export function nextLeaseDueAt(lease: LeaseTerms, at: number): number | undefined {
  if (lease.due.cadence === 'on-event') return undefined;
  const start = lease.due.firstDueAt;
  if (at <= start) return start;
  const step = LEASE_CADENCE_MS[lease.due.cadence];
  if (step === undefined) return undefined;
  return start + Math.ceil((at - start) / step) * step;
}

function overlaps(
  a: { readonly from: number; readonly to: number },
  b: { readonly from: number; readonly to: number },
): boolean {
  return a.from < b.to && b.from < a.to;
}

/** True when another sublease already sits on the parcel in the same interval. */
function parcelSublet(
  ledger: LandTenureLedger,
  parcelId: string,
  term: { readonly from: number; readonly to: number },
  exceptLeaseId: string,
): boolean {
  return Object.values(ledger.leases).some(
    (lease) =>
      lease.leaseId !== exceptLeaseId &&
      lease.parentLeaseId !== undefined &&
      lease.parcelId === parcelId &&
      overlaps(lease, term),
  );
}

/**
 * Grant a parcel's use right from the public body under the public grant policy. The premium must
 * cover the policy floor; the new lease starts at `at` and lasts the policy's term. A premium of 0
 * is allowed only when the policy floor is 0.
 */
export function decidePublicLandGrant(input: {
  readonly ledger: LandTenureLedger;
  readonly parcelId: string;
  readonly policy: LandGrantPolicy;
  readonly at: number;
  readonly leaseId: string;
  readonly granteeId: string;
  readonly premium: number;
  readonly rentPerPeriod: number;
  readonly due: DueSchedule;
  readonly transferable?: boolean;
  readonly subleaseAllowed?: boolean;
}): LandTenureDecision {
  try {
    assertLandGrantPolicy(input.policy);
    assertDueSchedule(input.due);
  } catch (error) {
    return invalid(error);
  }
  if (!isWhole(input.at)) return refuse('lease:invalid-time');
  if (!isName(input.leaseId)) return refuse('lease:invalid-id');
  if (!isName(input.granteeId)) return refuse('lease:invalid-grantee');
  const parcel = input.ledger.parcels[input.parcelId];
  if (parcel === undefined) return refuse('lease:unknown-parcel');
  if (parcel.owner !== 'public') return refuse('lease:parcel-not-public');
  if (parcel.use !== input.policy.use) return refuse('lease:use-mismatch');
  if (input.policy.zoneId !== undefined && parcel.zoneId !== input.policy.zoneId)
    return refuse('lease:zone-mismatch');
  if (currentLeaseOf(input.ledger, input.parcelId) !== undefined)
    return refuse('lease:parcel-already-granted');
  if (!isNonNegative(input.premium)) return refuse('lease:invalid-premium');
  if (input.premium < input.policy.basePremium) return refuse('lease:premium-below-minimum');
  if (!isPositive(input.rentPerPeriod)) return refuse('lease:invalid-rent');
  const lease: LeaseTerms = {
    version: LAND_TENURE_VERSION,
    leaseId: input.leaseId,
    parcelId: input.parcelId,
    lessorId: 'public',
    lesseeId: input.granteeId,
    use: input.policy.use,
    from: input.at,
    to: input.at + input.policy.termMs,
    rentPerPeriod: input.rentPerPeriod,
    due: structuredClone(input.due),
    transferable: input.transferable ?? true,
    subleaseAllowed: input.subleaseAllowed ?? true,
  };
  try {
    assertLeaseTerms(lease);
  } catch (error) {
    return invalid(error);
  }
  const event: LandLeaseEvent = {
    type: 'LeaseSigned',
    lease,
    at: input.at,
    ...(input.premium > 0 ? { premium: input.premium } : {}),
  };
  return { accepted: true, events: [event], next: applyLandLeaseEvent(input.ledger, event) };
}

/**
 * Sublease a use right from its current holder. The child must sit inside the parent's term and
 * use and name the parent's lessee as its lessor; the parent must allow subleasing and no other
 * sublease may overlap the child's interval.
 */
export function decideSublease(input: {
  readonly ledger: LandTenureLedger;
  readonly parentLeaseId: string;
  readonly child: LeaseTerms;
  readonly at: number;
  readonly lien?: LeaseLienVerdict;
}): LandTenureDecision {
  const parent = input.ledger.leases[input.parentLeaseId];
  if (parent === undefined) return refuse('lease:unknown-parent');
  if (input.lien !== undefined && !input.lien.allowed) return refuse('lease:pledged');
  if (input.ledger.leases[input.child.leaseId] !== undefined)
    return refuse('lease:duplicate-lease-id');
  if (!leaseActiveAt(parent, input.at)) return refuse('lease:parent-not-active');
  if (parent.lesseeId !== input.child.lessorId) return refuse('lease:not-current-holder');
  try {
    assertSubleaseWithinParent({ parent, child: input.child });
  } catch (error) {
    return invalid(error);
  }
  if (parcelSublet(input.ledger, input.child.parcelId, input.child, input.child.leaseId))
    return refuse('lease:parcel-already-sublet');
  const event: LandLeaseEvent = {
    type: 'LeaseSigned',
    lease: { ...structuredClone(input.child), parentLeaseId: parent.leaseId },
    at: input.at,
    parentLeaseId: parent.leaseId,
  };
  return { accepted: true, events: [event], next: applyLandLeaseEvent(input.ledger, event) };
}

/**
 * Transfer a lease to a new holder. Only the current lessee may do it, the lease must say it is
 * transferable, it must still be active, and an active lien blocks it until it is released.
 */
export function decideLeaseTransfer(input: {
  readonly ledger: LandTenureLedger;
  readonly leaseId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly at: number;
  readonly lien?: LeaseLienVerdict;
}): LandTenureDecision {
  const lease = input.ledger.leases[input.leaseId];
  if (lease === undefined) return refuse('lease:unknown-lease');
  if (!isName(input.toId) || input.toId === input.fromId) return refuse('lease:self-transfer');
  if (lease.lesseeId !== input.fromId) return refuse('lease:not-current-holder');
  if (!lease.transferable) return refuse('lease:not-transferable');
  if (!leaseActiveAt(lease, input.at)) return refuse('lease:not-active');
  if (input.toId === lease.lessorId) return refuse('lease:self-transfer');
  if (input.lien !== undefined && !input.lien.allowed) return refuse('lease:pledged');
  const activeChildren = subleasesOf(input.ledger, lease.leaseId).filter((child) =>
    leaseActiveAt(child, input.at),
  );
  if (activeChildren.length > 0) return refuse('lease:has-active-subleases');
  const transferred: LeaseTerms = { ...lease, lesseeId: input.toId };
  const event: LandLeaseEvent = {
    type: 'LeaseTransferred',
    lease: transferred,
    previousLesseeId: input.fromId,
    at: input.at,
  };
  return { accepted: true, events: [event], next: applyLandLeaseEvent(input.ledger, event) };
}

/**
 * A rent due check. With enough balance the rent is paid in one movement; otherwise the lease
 * records the breach and the unpaid amount. The code never pays, never extends the term and
 * never picks another counterparty.
 */
export function decideLeaseRentDue(input: {
  readonly ledger: LandTenureLedger;
  readonly lease: LeaseTerms;
  readonly at: number;
  readonly payerBalance: number;
}): LandTenureDecision {
  if (!leaseRentDueAt(input.lease, input.at)) return refuse('lease:rent-not-due');
  if (!isNonNegative(input.payerBalance)) return refuse('lease:invalid-balance');
  const amount = input.lease.rentPerPeriod;
  if (input.payerBalance < amount) {
    const event: LandLeaseEvent = {
      type: 'LeaseBreached',
      lease: input.lease,
      partyId: input.lease.lesseeId,
      reason: 'breached',
      amount,
      at: input.at,
    };
    return {
      accepted: true,
      events: [event],
      next: applyLandLeaseEvent(input.ledger, event),
    };
  }
  const event: LandLeaseEvent = {
    type: 'LeaseRentDue',
    lease: input.lease,
    amount,
    dueAt: input.at,
    at: input.at,
  };
  return { accepted: true, events: [event], next: applyLandLeaseEvent(input.ledger, event) };
}

/** The leases these parcels are held on are over: the parcels are free again. */
export function releaseParcels(
  ledger: LandTenureLedger,
  released: (lease: LeaseTerms) => boolean,
): LandTenureLedger {
  const held = Object.entries(ledger.currentLeaseByParcel);
  const kept = held.filter(([, leaseId]) => !released(ledger.leases[leaseId]!));
  return kept.length === held.length
    ? ledger
    : { ...ledger, currentLeaseByParcel: Object.fromEntries(kept) };
}

/**
 * Apply one lease fact. A root signing takes the parcel's single current slot; a sublease never
 * does. A transfer replaces the recorded lease but keeps the root slot. A rent or breach fact only
 * appends its ledger row.
 */
export function applyLandLeaseEvent(
  ledger: LandTenureLedger,
  event: LandLeaseEvent,
): LandTenureLedger {
  if (event.type === 'LeaseSigned') {
    assertLeaseTerms(event.lease);
    if (ledger.leases[event.lease.leaseId] !== undefined)
      throw new Error(`duplicate-lease:${event.lease.leaseId}`);
    if (event.parentLeaseId === undefined) {
      if (currentLeaseOf(ledger, event.lease.parcelId) !== undefined)
        throw new Error(`parcel-already-granted:${event.lease.parcelId}`);
      return {
        ...ledger,
        leases: { ...ledger.leases, [event.lease.leaseId]: structuredClone(event.lease) },
        currentLeaseByParcel: {
          ...ledger.currentLeaseByParcel,
          [event.lease.parcelId]: event.lease.leaseId,
        },
      };
    }
    const parent = ledger.leases[event.parentLeaseId];
    if (parent === undefined) throw new Error(`unknown-parent-lease:${event.parentLeaseId}`);
    assertSubleaseWithinParent({ parent, child: event.lease });
    return {
      ...ledger,
      leases: { ...ledger.leases, [event.lease.leaseId]: structuredClone(event.lease) },
    };
  }
  if (event.type === 'LeaseTransferred') {
    const current = ledger.leases[event.lease.leaseId];
    if (current === undefined) throw new Error(`unknown-lease:${event.lease.leaseId}`);
    if (current.lesseeId !== event.previousLesseeId)
      throw new Error(`lease-holder-mismatch:${event.lease.leaseId}`);
    assertLeaseTerms(event.lease);
    return {
      ...ledger,
      leases: { ...ledger.leases, [event.lease.leaseId]: structuredClone(event.lease) },
    };
  }
  if (event.type === 'LeaseRentDue') {
    return {
      ...ledger,
      rentFacts: [
        ...ledger.rentFacts,
        {
          leaseId: event.lease.leaseId,
          parcelId: event.lease.parcelId,
          lessorId: event.lease.lessorId,
          lesseeId: event.lease.lesseeId,
          amount: event.amount,
          dueAt: event.dueAt,
          paid: true,
        },
      ],
    };
  }
  return {
    ...ledger,
    rentFacts: [
      ...ledger.rentFacts,
      {
        leaseId: event.lease.leaseId,
        parcelId: event.lease.parcelId,
        lessorId: event.lease.lessorId,
        lesseeId: event.lease.lesseeId,
        amount: event.amount,
        dueAt: event.at,
        paid: false,
      },
    ],
    breaches: [
      ...ledger.breaches,
      {
        version: 'agreement-breach-fact-v1',
        agreementId: event.lease.leaseId,
        revision: 1,
        partyId: event.partyId,
        reason: event.reason,
        at: event.at,
        amount: event.amount,
      },
    ],
  };
}

/** The parcel a legacy construction site becomes: public ownership, area, use and an optional zone. */
export function upgradeSiteToParcel(site: {
  readonly siteId: string;
  readonly areaSqm: number;
  readonly use: string;
  readonly zoneId?: string;
}): LandParcel {
  const parcel: LandParcel = {
    version: LAND_TENURE_VERSION,
    parcelId: site.siteId,
    owner: 'public',
    areaSqm: site.areaSqm,
    use: site.use,
    ...(site.zoneId === undefined ? {} : { zoneId: site.zoneId }),
  };
  assertLandParcel(parcel);
  return parcel;
}
