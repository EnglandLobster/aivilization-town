/**
 * W5 block Ⅱ's event vocabulary: the town gazette and inter-town migration (W5 Wave 0, RFC W5 §5).
 *
 * The one applier is
 * `interTownMigrationApplier.ts`. A departure carries the journey's envelope and the whole journey
 * (cash in cents, the portable bundle and its digest, the memory summary); an arrival
 * names the envelope it received, so each town replays alone (D5).
 *
 * Types and frozen constants only.
 */
import type { CivEnvelope, EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction } from '@aivilization/economy';
import type { TownGazette } from '@aivilization/governance';
import type { MadeGood } from './industryProjection';
import type { KnownPerson, MigrationJourney, TownMailKind } from '@aivilization/society';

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
  /** The fare and the cash carried, leaving the traveller (`interTownAccounting.ts`). */
  readonly transactions: readonly AccountingTransaction[];
  readonly envelope: CivEnvelope;
  readonly at: number;
};
export type ResidentArrivedFromTownPayload = {
  readonly envelopeId: string;
  readonly journey: MigrationJourney;
  /** What the goods they carry are, those that somebody made. */
  readonly made?: readonly MadeGood[];
  /** The cash carried, reaching the traveller here. */
  readonly transactions: readonly AccountingTransaction[];
  readonly at: number;
  /** The passenger station they step off at. A home they find themselves, like anybody who comes. */
  readonly locationId: string;
};
/** Mail about somebody leaves this town (`handlers/townMail.ts`). */
export type TownMailSentPayload = {
  readonly envelope: CivEnvelope;
  readonly transactions?: readonly AccountingTransaction[];
  /** The debt elsewhere this money is for: it is not sent twice. */
  readonly settles?: string;
  readonly at: number;
};
/** Mail about somebody comes to this town. */
export type TownMailCamePayload = {
  readonly envelopeId: string;
  readonly kind: TownMailKind;
  readonly fromTown: string;
  readonly mail: Readonly<Record<string, unknown>>;
  readonly transactions?: readonly AccountingTransaction[];
  readonly at: number;
};
/** Somebody who lives in another town is known here from now on, by name. */
export type PeopleElsewhereKnownPayload = {
  readonly people: readonly KnownPerson[];
  readonly at: number;
};

export const INTER_TOWN_MIGRATION_EVENT_TYPES = [
  'TownGazettePublished',
  'TownGazetteReceived',
  'ResidentDepartedForTown',
  'ResidentArrivedFromTown',
  'TownMailSent',
  'TownMailCame',
  'PeopleElsewhereKnown',
] as const;

export type InterTownMigrationEventPayloadByType = {
  readonly TownGazettePublished: TownGazettePublishedPayload;
  readonly TownGazetteReceived: TownGazetteReceivedPayload;
  readonly ResidentDepartedForTown: ResidentDepartedForTownPayload;
  readonly ResidentArrivedFromTown: ResidentArrivedFromTownPayload;
  readonly TownMailSent: TownMailSentPayload;
  readonly TownMailCame: TownMailCamePayload;
  readonly PeopleElsewhereKnown: PeopleElsewhereKnownPayload;
};
