/**
 * The W5 event vocabulary, frozen in Wave 0 (RFC W5 §5, §6 S4).
 *
 * 16 world-event types in two families, each with exactly one applier: federation and trade (11,
 * `interTownTradeEvents.ts` → `interTownTradeApplier.ts`, block Ⅰ) and gazette and migration (5,
 * `interTownMigrationEvents.ts` → `interTownMigrationApplier.ts`, block Ⅱ). Block Ⅲ registers no
 * applier (Z4). `events.ts` merges `InterTownEventPayloadByType` once.
 *
 * Types and frozen constants only.
 */
import type { CivEnvelopeKind, EventEnvelope } from '@aivilization/sim-core';
import {
  INTER_TOWN_TRADE_EVENT_TYPES,
  type InterTownTradeEventPayloadByType,
} from './interTownTradeEvents';
import {
  INTER_TOWN_MIGRATION_EVENT_TYPES,
  type InterTownMigrationEventPayloadByType,
} from './interTownMigrationEvents';

export * from './interTownTradeEvents';
export * from './interTownMigrationEvents';

/** Every W5 type, trade first (Z1: the families are disjoint and new to the repository). */
export const INTER_TOWN_EVENT_TYPES = [
  ...INTER_TOWN_TRADE_EVENT_TYPES,
  ...INTER_TOWN_MIGRATION_EVENT_TYPES,
] as const;
export type InterTownEventType = (typeof INTER_TOWN_EVENT_TYPES)[number];

export type InterTownEventPayloadByType = InterTownTradeEventPayloadByType &
  InterTownMigrationEventPayloadByType;

export type InterTownEventOf<TType extends InterTownEventType> = EventEnvelope<
  TType,
  InterTownEventPayloadByType[TType]
>;

/** The two block appliers; block Ⅲ has none (Z4). */
export const INTER_TOWN_APPLIER_NAMES = [
  'interTownTradeApplier',
  'interTownMigrationApplier',
] as const;
export type InterTownApplierName = (typeof INTER_TOWN_APPLIER_NAMES)[number];

/** Which applier owns each W5 type (Z3 scans the registered appliers against this at W5.F). */
export const INTER_TOWN_EVENT_OWNERS: Readonly<Record<InterTownEventType, InterTownApplierName>> =
  Object.fromEntries([
    ...INTER_TOWN_TRADE_EVENT_TYPES.map((type) => [type, 'interTownTradeApplier'] as const),
    ...INTER_TOWN_MIGRATION_EVENT_TYPES.map((type) => [type, 'interTownMigrationApplier'] as const),
  ]) as Readonly<Record<InterTownEventType, InterTownApplierName>>;

/** Which event a receiver commits for each envelope kind (one handler family per kind). */
export const INTER_TOWN_RECEIPT_EVENTS: Readonly<Record<CivEnvelopeKind, InterTownEventType>> = {
  'trade.offer': 'InterTownOfferReceived',
  'trade.offer-withdrawn': 'InterTownOfferWithdrawn',
  'trade.accept': 'InterTownContractAccepted',
  'trade.refused': 'InterTownEscrowRefunded',
  'trade.shipment': 'InterTownShipmentArrived',
  'trade.settlement': 'InterTownSettlementReceived',
  'trade.default': 'InterTownEscrowRefunded',
  'gazette.issue': 'TownGazetteReceived',
  'migration.journey': 'ResidentArrivedFromTown',
};
