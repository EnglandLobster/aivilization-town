/**
 * W5 block Ⅱ's event vocabulary: the town gazette and inter-town migration (W5 Wave 0, RFC W5 §5).
 *
 * 5 types, frozen in Wave 0; block Ⅱ may only append optional fields. The one applier is
 * `interTownMigrationApplier.ts`. A departure carries the journey's envelope and the whole journey
 * (cash in cents, the portable bundle and its digest, the memory summary); an arrival or a refusal
 * names the envelope it received, so each town replays alone (D5).
 *
 * Types and frozen constants only.
 */
import type { CivEnvelope, EventEnvelope } from '@aivilization/sim-core';
import type { TownGazette } from '@aivilization/governance';
import type { MigrationJourney } from '@aivilization/society';

export type TownGazettePublishedPayload = {
  readonly gazette: TownGazette;
  readonly envelopes: readonly CivEnvelope[];
  readonly at: number;
};
export type TownGazetteReceivedPayload = {
  readonly envelopeId: string;
  readonly gazette: TownGazette;
  readonly at: number;
};
export type ResidentDepartedForTownPayload = {
  readonly journey: MigrationJourney;
  readonly envelope: CivEnvelope;
  readonly at: number;
};
export type ResidentArrivedFromTownPayload = {
  readonly envelopeId: string;
  readonly journey: MigrationJourney;
  readonly at: number;
  /** Block Ⅱ (optional, appended): the passenger station they step off at. */
  readonly locationId?: string;
  /** Block Ⅱ (optional, appended): the dwelling a newcomer takes (absent for a known person). */
  readonly residenceLocationId?: string;
  /** Block Ⅱ (optional, appended): the civilization day whose inter-town quota this arrival uses. */
  readonly day?: number;
};
export type ResidentArrivalRefusedPayload = {
  readonly envelopeId: string;
  readonly journeyId: string;
  readonly actorId: string;
  readonly reason: string;
  /** The return journey (`returning: true`) carrying the same cash and bundle home. */
  readonly envelope: CivEnvelope;
  readonly at: number;
};

export const INTER_TOWN_MIGRATION_EVENT_TYPES = [
  'TownGazettePublished',
  'TownGazetteReceived',
  'ResidentDepartedForTown',
  'ResidentArrivedFromTown',
  'ResidentArrivalRefused',
] as const;
export type InterTownMigrationEventType = (typeof INTER_TOWN_MIGRATION_EVENT_TYPES)[number];

export type InterTownMigrationEventPayloadByType = {
  readonly TownGazettePublished: TownGazettePublishedPayload;
  readonly TownGazetteReceived: TownGazetteReceivedPayload;
  readonly ResidentDepartedForTown: ResidentDepartedForTownPayload;
  readonly ResidentArrivedFromTown: ResidentArrivedFromTownPayload;
  readonly ResidentArrivalRefused: ResidentArrivalRefusedPayload;
};

export type InterTownMigrationEventOf<TType extends InterTownMigrationEventType> = EventEnvelope<
  TType,
  InterTownMigrationEventPayloadByType[TType]
>;
