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

export type InterTownEventPayloadByType = InterTownTradeEventPayloadByType &
  InterTownMigrationEventPayloadByType;
