/**
 * `property-transfer-v1`: the property registry and its lien slot (RFC W3 §4 D10, invariant 3).
 *
 * One right holder per property, and one property per parcel and right kind: a use right and a
 * building title on the same parcel are two properties, never two holders of one. A transfer is a
 * two-party sale both sides consented to; the money and the title move in the same commit (the
 * caller builds one balanced transaction beside the transferred record), so nothing is minted and
 * nothing can half-happen. A property with any lien cannot be transferred until the lien is
 * released; the code never values a property, it only remembers the last committed price.
 *
 * Pure decisions and appliers; no clock, randomness or I/O.
 */
import { refusal } from '@aivilization/sim-core';
import {
  PROPERTY_LIEN_KINDS,
  PROPERTY_TRANSFER_VERSION,
  assertPropertyRecord,
  assertPropertyTransfer,
  type PropertyLien,
  type PropertyLienKind,
  type PropertyRecord,
  type PropertyShare,
  type PropertyRightKind,
  type PropertyTransfer,
} from '../permits/contracts';

/** The last committed price of a property: a sale, a grant or an auction, never an appraisal. */
export type PropertyPriceFact = {
  readonly price: number;
  readonly at: number;
  readonly factId: string;
};

export type PropertyRegistryState = {
  readonly records: Readonly<Record<string, PropertyRecord>>;
  /** `${parcelId}/${rightKind}` -> property id: the one-holder index. */
  readonly byParcel: Readonly<Record<string, string>>;
  readonly lastPrice: Readonly<Record<string, PropertyPriceFact>>;
};

export const emptyPropertyRegistry = (): PropertyRegistryState => ({
  records: {},
  byParcel: {},
  lastPrice: {},
});

export const propertyParcelKey = (parcelId: string, rightKind: PropertyRightKind): string =>
  `${parcelId}/${rightKind}`;

/** The canonical property id for a parcel's right of one kind. */
export const propertyIdFor = (parcelId: string, rightKind: PropertyRightKind): string =>
  `property:${rightKind}:${parcelId}`;

export type PropertyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): PropertyDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): PropertyDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

// --- co-ownership in shares (按份共有) ---------------------------------------------------------

/** Every holder of a property with their share: a sole holder holds all 10 000 basis points. */
export function propertyHolders(record: PropertyRecord): readonly PropertyShare[] {
  return record.shares ?? [{ holderId: record.holderId, bps: 10_000 }];
}

/** The share a party holds, in basis points (0: none). */
export function propertyShareOf(record: PropertyRecord, partyId: string): number {
  return propertyHolders(record).find((share) => share.holderId === partyId)?.bps ?? 0;
}

/** The record with these holders: merged by holder, by ID, a single holder holding it alone. */
export function withPropertyHolders(
  record: PropertyRecord,
  holders: readonly PropertyShare[],
  at: number,
): PropertyRecord {
  const merged = new Map<string, number>();
  for (const share of holders)
    if (share.bps > 0) merged.set(share.holderId, (merged.get(share.holderId) ?? 0) + share.bps);
  const shares = [...merged.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([holderId, bps]) => ({ holderId, bps }));
  if (shares.reduce((sum, share) => sum + share.bps, 0) !== 10_000)
    throw new Error(`property-shares-total:${record.propertyId}`);
  const { shares: _old, saleConsents: _consents, ...rest } = record;
  void _old;
  void _consents;
  return {
    ...rest,
    holderId: shares[0]!.holderId,
    ...(shares.length > 1 ? { shares } : {}),
    registeredAt: at,
  };
}

/** One holder's whole share moved to others (`to` splits it by weight; integer basis points). */
export function withShareMoved(
  record: PropertyRecord,
  fromId: string,
  to: readonly string[],
  at: number,
): PropertyRecord {
  const from = propertyShareOf(record, fromId);
  if (from === 0 || to.length === 0) throw new Error(`property-share-missing:${fromId}`);
  const base = Math.floor(from / to.length);
  const receivers = [...to].sort();
  const moved = receivers.map((holderId, index) => ({
    holderId,
    bps: base + (index < from - base * receivers.length ? 1 : 0),
  }));
  return withPropertyHolders(
    record,
    [...propertyHolders(record).filter((share) => share.holderId !== fromId), ...moved],
    at,
  );
}

/** The holder of a parcel's right of one kind, or undefined. */
export function parcelRightHolder(
  state: PropertyRegistryState,
  parcelId: string,
  rightKind: PropertyRightKind,
): string | undefined {
  const propertyId = state.byParcel[propertyParcelKey(parcelId, rightKind)];
  return propertyId === undefined ? undefined : state.records[propertyId]?.holderId;
}

/** A first registration (a grant or a completed building): refused if the slot is taken. */
export function decidePropertyRegistration(input: {
  readonly state: PropertyRegistryState;
  readonly record: PropertyRecord;
}): PropertyDecision<PropertyRecord> {
  try {
    assertPropertyRecord(input.record);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'property:record');
  }
  if (input.state.records[input.record.propertyId] !== undefined)
    return refuse('property:already-registered');
  if (
    input.state.byParcel[propertyParcelKey(input.record.parcelId, input.record.rightKind)] !==
    undefined
  )
    return refuse('property:parcel-right-taken');
  if (input.record.liens.length > 0) return refuse('property:registered-with-lien');
  return accept(input.record);
}

/** A sale: the seller is the holder, the buyer is someone else and no lien remains. */
export function decidePropertyTransfer(input: {
  readonly state: PropertyRegistryState;
  readonly transfer: PropertyTransfer;
}): PropertyDecision<PropertyRecord> {
  const { transfer } = input;
  const record = input.state.records[transfer.propertyId];
  if (record === undefined) return refuse(refusal('property:unknown-property'));
  if (record.holderId !== transfer.sellerId) return refuse(refusal('property:seller-not-holder'));
  if (record.liens.length > 0) return refuse(refusal('property:lien-blocks-transfer'));
  try {
    assertPropertyTransfer(transfer, record);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'property:transfer');
  }
  return accept(
    withPropertyHolders(record, [{ holderId: transfer.buyerId, bps: 10_000 }], transfer.at),
  );
}

/**
 * An enforced sale (a court-ordered auction): the lien that ordered it is released in the same
 * commit and the title goes to the buyer. Every other lien must already be gone.
 */
export function decideEnforcedTransfer(input: {
  readonly state: PropertyRegistryState;
  readonly propertyId: string;
  readonly enforcingLienId: string;
  readonly buyerId: string;
  readonly at: number;
}): PropertyDecision<PropertyRecord> {
  const record = input.state.records[input.propertyId];
  if (record === undefined) return refuse(refusal('property:unknown-property'));
  if (!record.liens.some((lien) => lien.lienId === input.enforcingLienId))
    return refuse('property:enforcing-lien-missing');
  if (record.liens.some((lien) => lien.lienId !== input.enforcingLienId))
    return refuse(refusal('property:other-lien-outstanding'));
  if (record.holderId === input.buyerId) return refuse(refusal('property:buyer-is-holder'));
  return accept({
    ...withPropertyHolders(record, [{ holderId: input.buyerId, bps: 10_000 }], input.at),
    liens: [],
  });
}

/** A lien registration: the holder's own act (a mortgage or pledge they agreed to). */
export function decideLienRegistration(input: {
  readonly state: PropertyRegistryState;
  readonly propertyId: string;
  readonly lien: PropertyLien;
}): PropertyDecision<PropertyLien> {
  const record = input.state.records[input.propertyId];
  if (record === undefined) return refuse(refusal('property:unknown-property'));
  if (!isName(input.lien.lienId) || !isName(input.lien.holderId)) return refuse('property:lien');
  if (!(PROPERTY_LIEN_KINDS as readonly string[]).includes(input.lien.kind))
    return refuse('property:lien-kind');
  if (record.liens.some((lien) => lien.lienId === input.lien.lienId))
    return refuse(refusal('property:pledged-already'));
  // It answers for one debt at a time: whoever holds a second pledge could never take it.
  if (
    record.liens.some((lien) => lien.shareOf === undefined || lien.shareOf === input.lien.shareOf)
  )
    return refuse(refusal('property:pledged-already'));
  // A property held in shares is pledged share by share: each co-owner pledges only their own.
  if (record.shares !== undefined) {
    if (input.lien.shareOf === undefined)
      return refuse(refusal('property:co-owned-pledge-names-a-share'));
    if (propertyShareOf(record, input.lien.shareOf) === 0)
      return refuse(refusal('property:pledged-share-not-held'));
    if (input.lien.holderId === input.lien.shareOf) return refuse(refusal('property:lien-to-self'));
    return accept(input.lien);
  }
  if (input.lien.shareOf !== undefined) return refuse(refusal('property:not-held-in-shares'));
  if (input.lien.holderId === record.holderId) return refuse(refusal('property:lien-to-self'));
  return accept(input.lien);
}

// --- appliers over committed facts -----------------------------------------------------------

/**
 * The title of a finished house takes the land it stands on with it (房地一体): one property from
 * then on, held, shared and pledged as the land was. What is sold, inherited or pledged later is
 * both.
 */
export const houseOnLand = (land: PropertyRecord, at: number): PropertyRecord => ({
  ...land,
  propertyId: propertyIdFor(land.parcelId, 'building-title'),
  rightKind: 'building-title',
  registeredAt: at,
});

/** The property a right is part of now: a use right whose land has a house on it is the house's. */
export function propertyIdNow(state: PropertyRegistryState, propertyId: string): string {
  if (state.records[propertyId] !== undefined) return propertyId;
  const house = Object.values(state.records).find(
    (one) =>
      one.rightKind === 'building-title' && propertyIdFor(one.parcelId, 'use-right') === propertyId,
  );
  return house?.propertyId ?? propertyId;
}

/** `landId`: the use right that becomes part of what is registered. */
export function withRegisteredProperty(
  before: PropertyRegistryState,
  record: PropertyRecord,
  price?: PropertyPriceFact,
  landId?: string,
): PropertyRegistryState {
  assertPropertyRecord(record);
  let state = before;
  if (landId !== undefined) {
    const { [landId]: land, ...records } = before.records;
    if (land === undefined) throw new Error(`property-land-missing:${landId}`);
    const { [propertyParcelKey(land.parcelId, land.rightKind)]: _slot, ...byParcel } =
      before.byParcel;
    void _slot;
    state = { ...before, records, byParcel };
  }
  const slot = propertyParcelKey(record.parcelId, record.rightKind);
  if (state.records[record.propertyId] !== undefined || state.byParcel[slot] !== undefined)
    throw new Error(`property-already-registered:${record.propertyId}`);
  return {
    records: { ...state.records, [record.propertyId]: record },
    byParcel: { ...state.byParcel, [slot]: record.propertyId },
    lastPrice:
      price === undefined ? state.lastPrice : { ...state.lastPrice, [record.propertyId]: price },
  };
}

/** Replaces a record after a committed transfer; the holder changes, the slot does not. */
export function withTransferredProperty(
  state: PropertyRegistryState,
  record: PropertyRecord,
  price: PropertyPriceFact,
): PropertyRegistryState {
  assertPropertyRecord(record);
  const before = state.records[record.propertyId];
  if (before === undefined) throw new Error(`property-unknown:${record.propertyId}`);
  if (before.parcelId !== record.parcelId || before.rightKind !== record.rightKind)
    throw new Error(`property-slot-changed:${record.propertyId}`);
  return {
    ...state,
    records: { ...state.records, [record.propertyId]: record },
    lastPrice: { ...state.lastPrice, [record.propertyId]: price },
  };
}

export function withPropertyLien(
  state: PropertyRegistryState,
  propertyId: string,
  lien: PropertyLien,
): PropertyRegistryState {
  const record = state.records[propertyId];
  if (record === undefined) throw new Error(`property-unknown:${propertyId}`);
  if (record.liens.some((existing) => existing.lienId === lien.lienId))
    throw new Error(`property-duplicate-lien:${lien.lienId}`);
  return {
    ...state,
    records: { ...state.records, [propertyId]: { ...record, liens: [...record.liens, lien] } },
  };
}

export function withoutPropertyLien(
  state: PropertyRegistryState,
  propertyId: string,
  lienId: string,
): PropertyRegistryState {
  const record = state.records[propertyId];
  if (record === undefined) throw new Error(`property-unknown:${propertyId}`);
  if (!record.liens.some((lien) => lien.lienId === lienId))
    throw new Error(`property-lien-unknown:${lienId}`);
  return {
    ...state,
    records: {
      ...state.records,
      [propertyId]: { ...record, liens: record.liens.filter((lien) => lien.lienId !== lienId) },
    },
  };
}

/** A fresh record for a first registration. */
export function newPropertyRecord(input: {
  readonly parcelId: string;
  readonly rightKind: PropertyRightKind;
  readonly holderId: string;
  readonly at: number;
  readonly remainingTermMs?: number;
}): PropertyRecord {
  return {
    version: PROPERTY_TRANSFER_VERSION,
    propertyId: propertyIdFor(input.parcelId, input.rightKind),
    parcelId: input.parcelId,
    rightKind: input.rightKind,
    holderId: input.holderId,
    ...(input.remainingTermMs === undefined ? {} : { remainingTermMs: input.remainingTermMs }),
    liens: [],
    registeredAt: input.at,
  };
}

export type { PropertyLienKind };
