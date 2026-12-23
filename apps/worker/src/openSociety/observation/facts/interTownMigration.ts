/**
 * W5 block Ⅱ's v7 translator (RFC W5 §5, §6 S14): the five gazette and migration facts become
 * `gazette` and `migration` facts of `observation-facts-v7`. Each fact is this town's own record
 * and names the other town only as its counterpart (D11). Every type of the family translates, so
 * none is counted as untranslated.
 */
import { INTER_TOWN_MIGRATION_EVENT_TYPES } from '@aivilization/world';
import type {
  InterTownFactInput,
  InterTownTranslateInput,
  InterTownTranslateResult,
} from './interTownTypes';

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_MIGRATION_EVENT_TYPES);

export function isInterTownMigrationObservedType(type: string): boolean {
  return TYPES.has(type);
}

type JourneyLike = {
  readonly journeyId?: string;
  readonly actorId?: string;
  readonly fromTown?: string;
  readonly toTown?: string;
  readonly mode?: string;
  readonly returning?: boolean;
  readonly cashCents?: number;
};
type MailLike = { readonly personId?: string; readonly amountCents?: number };
type GazetteLike = { readonly townId?: string; readonly gazetteId?: string; readonly day?: number };

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const cents = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

type FactFields = {
  readonly [K in keyof Omit<InterTownFactInput, 'origin'>]:
    | Omit<InterTownFactInput, 'origin'>[K]
    | undefined;
};

function fact(input: InterTownTranslateInput, fields: FactFields): InterTownFactInput {
  const clean = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Omit<InterTownFactInput, 'origin'>;
  return { ...clean, origin: { eventIndex: input.eventIndex, eventType: input.type } };
}

export function translateInterTownMigrationFact(
  input: InterTownTranslateInput,
): InterTownTranslateResult {
  const payload = input.payload;
  switch (input.type) {
    case 'TownGazettePublished': {
      const gazette = (payload['gazette'] ?? {}) as GazetteLike;
      const envelopes = (payload['envelopes'] ?? []) as readonly { readonly toTown?: string }[];
      return {
        recognized: true,
        facts: [
          fact(input, {
            kind: 'gazette',
            change: 'published',
            status: text(gazette.gazetteId),
            quantity: envelopes.length,
          }),
        ],
      };
    }
    case 'TownGazetteReceived': {
      const gazette = (payload['gazette'] ?? {}) as GazetteLike;
      return {
        recognized: true,
        facts: [
          fact(input, {
            kind: 'gazette',
            change: 'received',
            counterpartTown: text(gazette.townId),
            envelopeId: text(payload['envelopeId']),
            status: text(gazette.gazetteId),
          }),
        ],
      };
    }
    case 'ResidentDepartedForTown':
    case 'ResidentArrivedFromTown': {
      const journey = (payload['journey'] ?? {}) as JourneyLike;
      const departed = input.type === 'ResidentDepartedForTown';
      return {
        recognized: true,
        facts: [
          fact(input, {
            kind: 'migration',
            change: departed ? 'departed' : 'arrived',
            counterpartTown: text(departed ? journey.toTown : journey.fromTown),
            residentId: text(journey.actorId),
            journeyId: text(journey.journeyId),
            amountCents: cents(journey.cashCents),
            status: journey.returning ? 'returning' : text(journey.mode),
            envelopeId: departed
              ? text((payload['envelope'] as { envelopeId?: string } | undefined)?.envelopeId)
              : text(payload['envelopeId']),
          }),
        ],
      };
    }
    case 'TownMailSent':
    case 'TownMailCame': {
      const envelope = payload['envelope'] as
        | { envelopeId?: string; toTown?: string; kind?: string; payload?: MailLike }
        | undefined;
      const mail = envelope?.payload ?? ((payload['mail'] ?? {}) as MailLike);
      return {
        recognized: true,
        facts: [
          fact(input, {
            kind: 'town-mail',
            change: envelope === undefined ? 'came' : 'sent',
            counterpartTown: text(envelope?.toTown ?? payload['fromTown']),
            residentId: text(mail.personId),
            amountCents: cents(mail.amountCents),
            status: text(envelope?.kind ?? payload['kind']),
            envelopeId: text(envelope?.envelopeId ?? payload['envelopeId']),
          }),
        ],
      };
    }
    // Names written down, nothing that happened to anybody.
    case 'PeopleElsewhereKnown':
      return { recognized: true, facts: [] };
    default:
      return { recognized: false, facts: [] };
  }
}
