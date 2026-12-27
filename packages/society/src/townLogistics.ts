/**
 * town-logistics-v1: the town's parcel network, infrastructure the code keeps running. A resident
 * at a pickup point sends goods to a named recipient at any pickup point; the goods are in custody
 * until someone collects them. Every term (fees, speed, daily capacity, holding period) is a public
 * setting residents govern within the bounds below; whether to ship, which tier, to whom and what
 * to charge for goods are theirs.
 *
 * Time is recorded, not run: a parcel's arrival, the end of its holding period and its return are
 * instants fixed when it is sent, so nothing happens on its own. Waiting at the destination it can
 * be collected by its recipient; once the holding period ends it is on its way back (free, taking
 * as long as it took to arrive) and then waits at its origin for its sender, with no further limit.
 * Capacity is counted in units per tier per day on the founding day grid and refused, with the
 * instant it returns, when full.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { roundCents } from '@aivilization/economy';
export const TOWN_LOGISTICS_POLICY = {
  version: 'town-logistics-v1',
  dayMs: 86_400_000,
  /** Units of goods in one parcel. */
  maxParcelUnits: 10_000,
  maxNoteLength: 300,
  bounds: {
    baseFee: { min: 0, max: 10_000 },
    feePerMinute: { min: 0, max: 1_000 },
    feePerUnit: { min: 0, max: 10_000 },
    speedFactor: { min: 0.1, max: 20 },
    /** 0 closes the tier. */
    dailyCapacityUnits: { min: 0, max: 100_000 },
    holdingMs: { min: 3_600_000, max: 30 * 86_400_000 },
  },
} as const;
export type LogisticsTier = 'standard' | 'express';
export const LOGISTICS_TIERS: readonly LogisticsTier[] = ['standard', 'express'];
export type LogisticsTierTerms = {
  readonly baseFee: number;
  /** Per minute of uncongested travel between the two pickup points. */
  readonly feePerMinute: number;
  readonly feePerUnit: number;
  /** Transit time = travel time x this factor. */
  readonly speedFactor: number;
  readonly dailyCapacityUnits: number;
};
export type LogisticsTerms = {
  readonly standard: LogisticsTierTerms;
  readonly express: LogisticsTierTerms;
  /** How long a parcel waits for its recipient before it goes back. */
  readonly holdingMs: number;
};
/** A tier's founding terms: its daily capacity is given per settlement (district or area). */
export type LogisticsTierFoundingTerms = Omit<LogisticsTierTerms, 'dailyCapacityUnits'> & {
  readonly dailyCapacityUnitsPerSettlement: number;
};
/** The town definition's founding terms of the parcel network. */
export type LogisticsFoundingTerms = {
  readonly standard: LogisticsTierFoundingTerms;
  readonly express: LogisticsTierFoundingTerms;
  readonly holdingMs: number;
};
/**
 * The terms a town of `settlements` founds its network on: each tier's capacity is its
 * per-settlement capacity times the settlements, up to the policy's bound; the rest as given.
 */
export function logisticsTermsForSettlements(
  founding: LogisticsFoundingTerms,
  settlements: number,
): LogisticsTerms {
  if (!Number.isSafeInteger(settlements) || settlements < 1)
    throw Error('invalid-logistics-districts');
  const max = TOWN_LOGISTICS_POLICY.bounds.dailyCapacityUnits.max;
  const tier = (t: LogisticsTierFoundingTerms): LogisticsTierTerms => ({
    baseFee: t.baseFee,
    feePerMinute: t.feePerMinute,
    feePerUnit: t.feePerUnit,
    speedFactor: t.speedFactor,
    dailyCapacityUnits: Math.min(t.dailyCapacityUnitsPerSettlement * settlements, max),
  });
  return {
    standard: tier(founding.standard),
    express: tier(founding.express),
    holdingMs: founding.holdingMs,
  };
}
const FOUNDING_TIER_KEYS = [
  'baseFee',
  'feePerMinute',
  'feePerUnit',
  'speedFactor',
  'dailyCapacityUnitsPerSettlement',
];
/** Exact keys, and the terms one settlement founds are within bounds. */
export function assertLogisticsFoundingTerms(t: LogisticsFoundingTerms): void {
  if (
    !exactKeys(t, ['standard', 'express', 'holdingMs']) ||
    !exactKeys(t.standard, FOUNDING_TIER_KEYS) ||
    !exactKeys(t.express, FOUNDING_TIER_KEYS)
  )
    throw Error('invalid-logistics-founding-terms');
  assertLogisticsTerms(logisticsTermsForSettlements(t, 1));
}
const TIER_KEYS = ['baseFee', 'feePerMinute', 'feePerUnit', 'speedFactor', 'dailyCapacityUnits'];
function inBounds(value: unknown, b: { readonly min: number; readonly max: number }) {
  return typeof value === 'number' && Number.isFinite(value) && value >= b.min && value <= b.max;
}
const exactKeys = (o: unknown, keys: readonly string[]) =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
export function assertLogisticsTerms(t: LogisticsTerms): void {
  const b = TOWN_LOGISTICS_POLICY.bounds;
  const tierOk = (x: LogisticsTierTerms) =>
    exactKeys(x, TIER_KEYS) &&
    inBounds(x.baseFee, b.baseFee) &&
    inBounds(x.feePerMinute, b.feePerMinute) &&
    inBounds(x.feePerUnit, b.feePerUnit) &&
    inBounds(x.speedFactor, b.speedFactor) &&
    Number.isSafeInteger(x.dailyCapacityUnits) &&
    inBounds(x.dailyCapacityUnits, b.dailyCapacityUnits);
  if (
    !exactKeys(t, ['standard', 'express', 'holdingMs']) ||
    !tierOk(t.standard) ||
    !tierOk(t.express) ||
    !Number.isSafeInteger(t.holdingMs) ||
    !inBounds(t.holdingMs, b.holdingMs)
  )
    throw Error('logistics-terms-outside-bounds');
}
const copyTerms = (t: LogisticsTerms): LogisticsTerms => ({
  standard: { ...t.standard },
  express: { ...t.express },
  holdingMs: t.holdingMs,
});

export type LogisticsSource =
  | { readonly kind: 'founding' }
  | {
      /** A voted decision, or an office act (its ID in `proposalId`). */
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type LogisticsTermsRevision = {
  readonly revision: number;
  readonly terms: LogisticsTerms;
  readonly changedAt: number;
  readonly source: LogisticsSource;
};
export type LogisticsTermsChanged = {
  readonly previousRevision: number;
  readonly next: LogisticsTermsRevision;
};

export type Parcel = {
  /** `parcel-N`, in sending order. */
  readonly id: string;
  readonly revision: number;
  readonly senderId: string;
  /**
   * commerce-enterprise-sellers-v1: the sender's enterprise when it ships an enterprise order.
   * Absent on every old parcel and every personal one.
   */
  readonly senderAccount?: { readonly kind: 'enterprise'; readonly id: string };
  readonly recipientId: string;
  readonly tier: LogisticsTier;
  readonly commodity: string;
  readonly quantity: number;
  /** Pickup point it was sent from, where it waits for its sender once it has come back. */
  readonly originId: string;
  readonly destinationId: string;
  /** Uncongested travel seconds between the two points when it was sent. */
  readonly travelSeconds: number;
  readonly fee: number;
  /** Terms revision it was sent under. */
  readonly termsRevision: number;
  readonly sentAt: number;
  readonly arrivesAt: number;
  /** From arrival until here it waits for its recipient. */
  readonly holdUntil: number;
  /** Back at its origin from here (the return takes as long as the way out, and is free). */
  readonly returnsAt: number;
  /** Goods a seller shipped to fulfil this order (held by the order until now). */
  readonly orderId?: string;
  /** The sender's own words; no effect. */
  readonly note?: string;
  readonly status: 'sent' | 'collected' | 'cancelled';
  readonly collectedAt?: number;
  readonly collectedBy?: string;
  /** The sender side took the returned goods back; the parcel is no longer on its way. */
  readonly returnedToSender?: true;
  /** Gig delivery bounty funded by sender into `public-service:resident-logistics` (cents). */
  readonly bountyCents?: number;
  /** Unpaid portion of `bountyCents` currently held in `public-service:resident-logistics`. */
  readonly bountyHeld?: number;
  /** True when a third-party crowdsourced courier delivered the parcel. */
  readonly deliveredByCourier?: true;
  /** Cancelled with an enterprise's estate: no collection is possible after this. */
  readonly cancelledAt?: number;
  readonly cancelledReason?: string;
};
export type ParcelPhase = 'in-transit' | 'waiting' | 'returning' | 'returned' | 'collected';
export function parcelPhase(p: Parcel, at: number): ParcelPhase {
  if (p.status !== 'sent') return 'collected';
  if (at < p.arrivesAt) return 'in-transit';
  if (at < p.holdUntil) return 'waiting';
  if (at < p.returnsAt) return 'returning';
  return 'returned';
}
/** Where the goods are, or are going, and who may take them there; undefined once collected. */
export function parcelWaitsFor(p: Parcel, at: number) {
  const phase = parcelPhase(p, at);
  if (phase === 'collected') return undefined;
  const back = phase === 'returning' || phase === 'returned';
  return {
    phase,
    for: back ? p.senderId : p.recipientId,
    at: back ? p.originId : p.destinationId,
    from: phase === 'in-transit' ? p.sentAt : back ? p.returnsAt : p.arrivesAt,
    until: phase === 'waiting' ? p.holdUntil : undefined,
  };
}

export type LogisticsUsage = {
  /** Day index on the founding grid. */
  readonly day: number;
  readonly standard: number;
  readonly express: number;
};
export type TownLogisticsState = {
  readonly policy: typeof TOWN_LOGISTICS_POLICY;
  readonly foundedAt: number;
  readonly current: LogisticsTermsRevision;
  /** Units sent per tier on the day of the latest sending; another day starts at 0. */
  readonly usage: LogisticsUsage;
  readonly parcels: Readonly<Record<string, Parcel>>;
  readonly parcelCount: number;
  /** Parcels each resident sent or was sent, oldest first. */
  readonly byResident: Readonly<Record<string, readonly string[]>>;
  /** Uncollected parcels each resident is a party to, oldest first. */
  readonly open: Readonly<Record<string, readonly string[]>>;
  /** Units held in custody, per good. */
  readonly custody: Readonly<Record<string, number>>;
  readonly totals: {
    readonly sent: number;
    readonly unitsSent: number;
    readonly fees: number;
    readonly collectedByRecipient: number;
    readonly collectedBySender: number;
  };
};
export type LogisticsEvent =
  | { readonly type: 'ParcelSent'; readonly parcel: Parcel; readonly usage: LogisticsUsage }
  | {
      readonly type: 'ParcelCollected';
      readonly parcelId: string;
      readonly previousRevision: number;
      readonly by: string;
      readonly role: 'recipient' | 'sender' | 'courier';
      readonly at: number;
      /** The sender account's current manager collected, not the recorded signer. */
      readonly senderMayCollect?: true;
    };

/** Recommended local gig delivery bounty in whole cents (2–5元) from real street travel seconds. */
export function computeGigBountyCents(travelSeconds: number): number {
  const safeSeconds = Number.isFinite(travelSeconds) && travelSeconds > 0 ? travelSeconds : 0;
  const raw = Math.round(200 + (safeSeconds / 60) * 25);
  return Math.max(200, Math.min(500, raw));
}

/** Total unpaid gig delivery bounty held in `public-service:resident-logistics` (cents). */
export function logisticsBountyEscrowBalance(state: TownLogisticsState | undefined): number {
  if (state === undefined) return 0;
  let total = 0;
  for (const parcel of Object.values(state.parcels)) {
    const held = parcel.bountyHeld;
    if (held !== undefined && held > 0) total += held;
  }
  return total;
}

/** The network as founded on `founding` (`logisticsTermsForSettlements` of the town's terms). */
export function createTownLogisticsState(at: number, founding: LogisticsTerms): TownLogisticsState {
  if (!Number.isSafeInteger(at) || at < 0) throw Error('invalid-logistics-founding');
  assertLogisticsTerms(founding);
  const terms = copyTerms(founding);
  return {
    policy: structuredClone(TOWN_LOGISTICS_POLICY),
    foundedAt: at,
    current: { revision: 1, terms, changedAt: at, source: { kind: 'founding' } },
    usage: { day: 0, standard: 0, express: 0 },
    parcels: {},
    parcelCount: 0,
    byResident: {},
    open: {},
    custody: {},
    totals: { sent: 0, unitsSent: 0, fees: 0, collectedByRecipient: 0, collectedBySender: 0 },
  };
}

export function enactLogisticsTerms(input: {
  readonly state: TownLogisticsState;
  readonly at: number;
  readonly expectedRevision: number;
  readonly terms: LogisticsTerms;
  readonly source: Extract<LogisticsSource, { kind: 'public-decision' }>;
}): LogisticsTermsChanged {
  const s = input.state;
  if (input.expectedRevision !== s.current.revision) throw Error('logistics-revision-conflict');
  assertLogisticsTerms(input.terms);
  return {
    previousRevision: s.current.revision,
    next: {
      revision: s.current.revision + 1,
      terms: copyTerms(input.terms),
      changedAt: input.at,
      source: { ...input.source },
    },
  };
}
export function applyLogisticsTermsChange(
  s: TownLogisticsState,
  c: LogisticsTermsChanged,
): TownLogisticsState {
  if (c.previousRevision !== s.current.revision || c.next.revision !== s.current.revision + 1)
    throw Error('logistics-revision-conflict');
  assertLogisticsTerms(c.next.terms);
  return { ...s, current: structuredClone(c.next) };
}

const cents = (n: number) => roundCents(n);
/** Fee and transit of one parcel under these terms; a distance of 0 arrives at once. */
export function quoteParcel(
  terms: LogisticsTerms,
  tier: LogisticsTier,
  travelSeconds: number,
  quantity: number,
): { readonly fee: number; readonly transitMs: number } {
  const t = terms[tier];
  return {
    fee: cents(t.baseFee + (t.feePerMinute * travelSeconds) / 60 + t.feePerUnit * quantity),
    transitMs: Math.ceil(travelSeconds * t.speedFactor) * 1000,
  };
}
export function logisticsDay(s: TownLogisticsState, at: number): number {
  return Math.floor((at - s.foundedAt) / s.policy.dayMs);
}
/** Today's use of one tier: units sent, the capacity in force, what is left and when it resets. */
export function logisticsCapacity(s: TownLogisticsState, at: number, tier: LogisticsTier) {
  const day = logisticsDay(s, at);
  const used = s.usage.day === day ? s.usage[tier] : 0;
  const capacity = s.current.terms[tier].dailyCapacityUnits;
  return {
    used,
    capacity,
    left: Math.max(0, capacity - used),
    resetsAt: s.foundedAt + (day + 1) * s.policy.dayMs,
  };
}

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/;
export type ParcelSendInput = {
  readonly senderId: string;
  readonly senderAccount?: { readonly kind: 'enterprise'; readonly id: string };
  readonly recipientId: string;
  readonly tier: LogisticsTier;
  readonly commodity: string;
  readonly quantity: number;
  readonly originId: string;
  readonly destinationId: string;
  /** Uncongested travel seconds between origin and destination (0 for the same point). */
  readonly travelSeconds: number;
  readonly at: number;
  readonly orderId?: string;
  readonly note?: string;
  /** Optional gig delivery bounty (cents) funded by sender into `public-service:resident-logistics`. */
  readonly bountyCents?: number;
};
type Refusal = { readonly accepted: false; readonly reason: RefusalReason };
const no = (reason: RefusalReason): Refusal => ({ accepted: false, reason });

/** A parcel under the terms in force, if the tier has room today. Fees and goods are the caller's. */
export function decideParcelSend(
  s: TownLogisticsState,
  input: ParcelSendInput,
):
  | { readonly accepted: true; readonly event: Extract<LogisticsEvent, { type: 'ParcelSent' }> }
  | Refusal {
  const p = s.policy;
  if (!LOGISTICS_TIERS.includes(input.tier)) return no(refusal('logistics-unknown-tier'));
  if (
    ![input.senderId, input.recipientId, input.originId, input.destinationId].every((v) =>
      ID.test(v),
    )
  )
    return no('logistics-invalid-party-or-place');
  if (
    typeof input.commodity !== 'string' ||
    !input.commodity.trim() ||
    input.commodity.length > 100
  )
    return no('logistics-invalid-commodity');
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity > p.maxParcelUnits)
    return no('logistics-invalid-quantity');
  if (!Number.isFinite(input.travelSeconds) || input.travelSeconds < 0)
    return no(refusal('logistics-destination-unreachable'));
  if (input.note !== undefined && (!input.note.trim() || input.note.length > p.maxNoteLength))
    return no('logistics-invalid-note');
  if (input.originId === input.destinationId && input.travelSeconds !== 0)
    return no('logistics-invalid-distance');
  const room = logisticsCapacity(s, input.at, input.tier);
  if (room.capacity === 0) return no(refusal('logistics-tier-closed'));
  if (input.quantity > room.left + 1e-9)
    return no(refusal('logistics-capacity-full', { left: room.left, resetsAt: room.resetsAt }));
  const terms = s.current.terms;
  const { fee: rawFee, transitMs } = quoteParcel(
    terms,
    input.tier,
    input.travelSeconds,
    input.quantity,
  );
  const bountyCents = input.bountyCents;
  if (bountyCents !== undefined && (!Number.isSafeInteger(bountyCents) || bountyCents < 0))
    return no('logistics-invalid-bounty');
  // Gig bounty parcels do not double-charge the treasury parcel fee; the sender funds the rider bounty.
  const fee = bountyCents !== undefined ? 0 : rawFee;
  const arrivesAt = input.at + transitMs;
  const holdUntil = arrivesAt + terms.holdingMs;
  const day = logisticsDay(s, input.at);
  const today = s.usage.day === day ? s.usage : { day, standard: 0, express: 0 };
  return {
    accepted: true,
    event: {
      type: 'ParcelSent',
      parcel: {
        id: `parcel-${s.parcelCount + 1}`,
        revision: 1,
        senderId: input.senderId,
        ...(input.senderAccount ? { senderAccount: { ...input.senderAccount } } : {}),
        recipientId: input.recipientId,
        tier: input.tier,
        commodity: input.commodity,
        quantity: input.quantity,
        originId: input.originId,
        destinationId: input.destinationId,
        travelSeconds: input.travelSeconds,
        fee,
        termsRevision: s.current.revision,
        sentAt: input.at,
        arrivesAt,
        holdUntil,
        returnsAt: holdUntil + transitMs,
        ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
        ...(input.note === undefined ? {} : { note: input.note }),
        ...(bountyCents !== undefined && bountyCents > 0
          ? { bountyCents, bountyHeld: bountyCents }
          : bountyCents === 0
            ? { bountyCents: 0, bountyHeld: 0 }
            : {}),
        status: 'sent',
      },
      usage: { ...today, [input.tier]: today[input.tier] + input.quantity },
    },
  };
}

/**
 * Collection by the person it waits for, there: the recipient at the destination while it waits,
 * or the sender at the origin once it is back. `locationId` is where the actor is, idle.
 */
export function decideParcelCollection(
  s: TownLogisticsState,
  input: {
    readonly parcelId: string;
    readonly actorId: string;
    readonly at: number;
    readonly locationId: string | null;
    /** The actor currently manages the enterprise sender account. */
    readonly senderMayCollect?: boolean;
  },
):
  | {
      readonly accepted: true;
      readonly event: Extract<LogisticsEvent, { type: 'ParcelCollected' }>;
    }
  | Refusal {
  const p = Object.hasOwn(s.parcels, input.parcelId) ? s.parcels[input.parcelId] : undefined;
  if (
    !p ||
    (p.senderId !== input.actorId &&
      p.recipientId !== input.actorId &&
      !(p.senderAccount !== undefined && input.senderMayCollect === true))
  )
    return no(refusal('parcel-not-found'));
  const where = parcelWaitsFor(p, input.at);
  if (!where) return no(refusal('parcel-already-collected'));
  if (where.phase === 'in-transit')
    return no(refusal('parcel-arrives-at', { arrivesAt: p.arrivesAt }));
  if (where.phase === 'returning')
    return no(refusal('parcel-going-back', { placeId: p.originId, at: p.returnsAt }));
  const senderMayCollect =
    where.phase === 'returned' && p.senderAccount !== undefined && input.senderMayCollect === true;
  const authorized =
    where.phase === 'waiting'
      ? where.for === input.actorId
      : p.senderAccount !== undefined
        ? senderMayCollect
        : where.for === input.actorId;
  if (!authorized)
    return no(
      where.phase === 'waiting'
        ? `parcel-waits-for-its-recipient-until:${p.holdUntil}`
        : 'parcel-returned-to-its-sender',
    );
  if (input.locationId !== where.at) return no(refusal('parcel-waits-at', { placeId: where.at }));
  return {
    accepted: true,
    event: {
      type: 'ParcelCollected',
      parcelId: p.id,
      previousRevision: p.revision,
      by: input.actorId,
      role: where.phase === 'waiting' ? 'recipient' : 'sender',
      at: input.at,
      ...(senderMayCollect ? { senderMayCollect: true as const } : {}),
    },
  };
}

export const LOGISTICS_BOUNTY_ESCROW_SERVICE = 'resident-logistics' as const;

/** Decide a crowdsourced courier pickup-and-delivery of an open parcel. */
export function decideParcelGigDelivery(
  s: TownLogisticsState,
  input: {
    readonly parcelId: string;
    readonly courierId: string;
    readonly at: number;
  },
):
  | {
      readonly accepted: true;
      readonly event: Extract<LogisticsEvent, { type: 'ParcelCollected' }>;
      readonly parcel: Parcel;
      readonly bountyPaid: number;
    }
  | Refusal {
  const p = Object.hasOwn(s.parcels, input.parcelId) ? s.parcels[input.parcelId] : undefined;
  if (!p) return no(refusal('parcel-not-found'));
  if (p.recipientId === input.courierId)
    return no(refusal('recipient-should-pickup-own-parcel', { parcelId: p.id }));
  const phase = parcelPhase(p, input.at);
  if (phase === 'collected') return no(refusal('parcel-already-collected'));
  if (phase === 'returning' || phase === 'returned')
    return no(refusal('parcel-going-back', { placeId: p.originId, at: p.returnsAt }));
  return {
    accepted: true,
    parcel: p,
    bountyPaid: p.bountyHeld !== undefined && p.bountyHeld > 0 ? p.bountyHeld : 0,
    event: {
      type: 'ParcelCollected',
      parcelId: p.id,
      previousRevision: p.revision,
      by: input.courierId,
      role: 'courier',
      at: input.at,
    },
  };
}

const push = (
  table: Readonly<Record<string, readonly string[]>>,
  ids: readonly string[],
  parcelId: string,
) => {
  const next = { ...table };
  for (const id of new Set(ids)) next[id] = [...(next[id] ?? []), parcelId];
  return next;
};
/** Applies a recorded event with its invariants; decisions are not rerun here. */
export function applyLogisticsEvent(s: TownLogisticsState, e: LogisticsEvent): TownLogisticsState {
  const fail = (): never => {
    throw Error('invalid-logistics-event');
  };
  if (e.type === 'ParcelSent') {
    const p = e.parcel;
    if (
      p.id !== `parcel-${s.parcelCount + 1}` ||
      Object.hasOwn(s.parcels, p.id) ||
      p.revision !== 1 ||
      p.status !== 'sent' ||
      !(p.quantity > 0) ||
      !(p.fee >= 0) ||
      p.arrivesAt < p.sentAt ||
      p.holdUntil < p.arrivesAt ||
      p.returnsAt < p.holdUntil ||
      p.termsRevision !== s.current.revision ||
      e.usage.day !== logisticsDay(s, p.sentAt) ||
      e.usage[p.tier] > s.current.terms[p.tier].dailyCapacityUnits + 1e-9
    )
      fail();
    const parties = [p.senderId, p.recipientId];
    return {
      ...s,
      usage: { ...e.usage },
      parcels: { ...s.parcels, [p.id]: structuredClone(p) },
      parcelCount: s.parcelCount + 1,
      byResident: push(s.byResident, parties, p.id),
      open: push(s.open, parties, p.id),
      custody: { ...s.custody, [p.commodity]: (s.custody[p.commodity] ?? 0) + p.quantity },
      totals: {
        ...s.totals,
        sent: s.totals.sent + 1,
        unitsSent: s.totals.unitsSent + p.quantity,
        fees: cents(s.totals.fees + p.fee),
      },
    };
  }
  const p = Object.hasOwn(s.parcels, e.parcelId) ? s.parcels[e.parcelId] : undefined;
  if (!p || p.revision !== e.previousRevision || p.status !== 'sent') return fail();
  const phase = parcelPhase(p, e.at);
  if (
    (e.role === 'recipient' && (phase !== 'waiting' || e.by !== p.recipientId)) ||
    (e.role === 'courier' &&
      ((phase !== 'waiting' && phase !== 'in-transit') || e.by === p.recipientId)) ||
    (e.role === 'sender' &&
      (phase !== 'returned' ||
        (e.by !== p.senderId && !(p.senderAccount !== undefined && e.senderMayCollect === true)) ||
        (e.senderMayCollect === true && p.senderAccount === undefined)))
  )
    fail();
  const open = { ...s.open };
  for (const id of new Set([p.senderId, p.recipientId])) {
    const left = (open[id] ?? []).filter((x) => x !== p.id);
    if (left.length) open[id] = left;
    else delete open[id];
  }
  const custody = { ...s.custody };
  const held = (custody[p.commodity] ?? 0) - p.quantity;
  if (held < -1e-9) fail();
  if (Math.abs(held) <= 1e-9) delete custody[p.commodity];
  else custody[p.commodity] = held;
  return {
    ...s,
    parcels: {
      ...s.parcels,
      [p.id]: {
        ...p,
        revision: p.revision + 1,
        status: 'collected',
        collectedAt: e.at,
        collectedBy: e.by,
        ...(p.bountyHeld !== undefined && p.bountyHeld > 0 ? { bountyHeld: 0 } : {}),
        ...(e.role === 'courier' ? { deliveredByCourier: true as const } : {}),
        ...(e.role === 'sender' && p.senderAccount !== undefined
          ? { returnedToSender: true as const }
          : {}),
      },
    },
    open,
    custody,
    totals: {
      ...s.totals,
      ...(e.role === 'sender'
        ? { collectedBySender: s.totals.collectedBySender + 1 }
        : { collectedByRecipient: s.totals.collectedByRecipient + 1 }),
    },
  };
}
