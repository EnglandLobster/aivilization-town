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

export type LandTenureRefusal = { readonly accepted: false; readonly reason: string };

const refuse = (reason: string): LandTenureRefusal => ({ accepted: false, reason });

const invalid = (error: unknown): LandTenureRefusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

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

/** The next due instant at or after `at`, or undefined for a non-repeating schedule. */
export function nextLeaseDueAt(lease: LeaseTerms, at: number): number | undefined {
  if (lease.due.cadence === 'on-event') return undefined;
  const start = lease.due.firstDueAt;
  if (at <= start) return start;
  const step = LEASE_CADENCE_MS[lease.due.cadence];
  if (step === undefined) return undefined;
  return start + Math.ceil((at - start) / step) * step;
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
