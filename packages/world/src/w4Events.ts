/**
 * The W4 event vocabulary, frozen in Wave 0 (RFC W4 §5, §6 S3).
 *
 * 43 world-event types in two families, each with exactly one applier: banking (27,
 * `w4BankingEvents.ts` → `w4BankingApplier.ts`, block Ⅰ) and metro (16, `w4MetroEvents.ts` →
 * `w4MetroApplier.ts`, block Ⅱ). Block Ⅲ (brain tiers and the engine) registers no applier: a tier
 * change is operator metadata, never a world event. `insolvency-procedure-v2` adds no type, only
 * optional fields on the W3 distribution facts. `events.ts` merges `W4EventPayloadByType` once.
 *
 * Types and frozen constants only.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import { W4_BANKING_EVENT_TYPES, type W4BankingEventPayloadByType } from './w4BankingEvents';
import { W4_METRO_EVENT_TYPES, type W4MetroEventPayloadByType } from './w4MetroEvents';

export * from './w4BankingEvents';
export * from './w4MetroEvents';

/** Every W4 type, banking first (Z1: the two families are disjoint and new to the repository). */
export const W4_EVENT_TYPES = [...W4_BANKING_EVENT_TYPES, ...W4_METRO_EVENT_TYPES] as const;
export type W4EventType = (typeof W4_EVENT_TYPES)[number];

export type W4EventPayloadByType = W4BankingEventPayloadByType & W4MetroEventPayloadByType;

export type W4EventOf<TType extends W4EventType> = EventEnvelope<
  TType,
  W4EventPayloadByType[TType]
>;

export type W4Event = {
  readonly [TType in W4EventType]: W4EventOf<TType>;
}[W4EventType];

/** The two block appliers; block Ⅲ has none (Z4). */
export const W4_BLOCK_APPLIER_NAMES = ['w4BankingApplier', 'w4MetroApplier'] as const;
export type W4BlockApplierName = (typeof W4_BLOCK_APPLIER_NAMES)[number];

/** Which applier owns each W4 type (Z3 scans this against the registered appliers at W4.F). */
export const W4_EVENT_OWNERS: Readonly<Record<W4EventType, W4BlockApplierName>> =
  Object.fromEntries([
    ...W4_BANKING_EVENT_TYPES.map((type) => [type, 'w4BankingApplier'] as const),
    ...W4_METRO_EVENT_TYPES.map((type) => [type, 'w4MetroApplier'] as const),
  ]) as Readonly<Record<W4EventType, W4BlockApplierName>>;
