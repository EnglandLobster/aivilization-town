/**
 * `observation-facts-v7`: the W5 additions to the neutral fact stream (W5 Wave 0 skeleton,
 * RFC W5 §5).
 *
 * A strict superset of v6; the v1–v6 readers stay exactly as they are. v7 adds one fact family per
 * W5 mechanism that becomes a committed fact (7 kinds, append-only). Every inter-town fact names the
 * counterpart town; it is still one town's own record (D11), never another town's state.
 *
 * Wave 0 freezes the version, the fact-kind set and the structural shape; the translators that fill
 * it arrive with blocks Ⅰ and Ⅱ. This module decides nothing.
 */
import {
  checked,
  expectArray,
  expectNumber,
  expectRecord,
  expectString,
  optionalNumber,
  optionalString,
} from './validation';
import {
  OBSERVATION_FACTS_VERSION_V6,
  parseObservationFactStreamV6,
  type ObservationFactV6,
} from './observationFactsV6';
import type {
  ObservationFactBase,
  ObservationFactSource,
  ObservationUntranslatedCounts,
} from './observationFacts';

export const OBSERVATION_FACTS_VERSION_V7 = 'observation-facts-v7' as const;
export type ObservationFactsVersionV7 = typeof OBSERVATION_FACTS_VERSION_V7;

/** The 7 W5 fact kinds (append-only closed set). */
export const OBSERVATION_FACT_KINDS_V7 = [
  'federation',
  'inter-town-offer',
  'inter-town-contract',
  'inter-town-shipment',
  'inter-town-settlement',
  'gazette',
  'migration',
] as const;
export type ObservationFactKindV7 = (typeof OBSERVATION_FACT_KINDS_V7)[number];

/** Every W5 fact shares the neutral base and a closed kind; detail fields stay optional. */
export type ObservationInterTownFact = ObservationFactBase & {
  readonly kind: ObservationFactKindV7;
  /** The other town of the fact (`town:<id>` is the BoP v5 counterparty). */
  readonly counterpartTown?: string;
  readonly residentId?: string;
  readonly contractId?: string;
  readonly offerId?: string;
  readonly shipmentId?: string;
  readonly journeyId?: string;
  readonly envelopeId?: string;
  readonly commodity?: string;
  readonly quantity?: number;
  readonly change?: string;
  /** Integer cents. */
  readonly amountCents?: number;
  readonly status?: string;
};

export type ObservationFactV7 = ObservationFactV6 | ObservationInterTownFact;

export type ObservationFactStreamV7 = {
  readonly contract: ObservationFactsVersionV7;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV7[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const TEXT_FIELDS = [
  'counterpartTown',
  'residentId',
  'contractId',
  'offerId',
  'shipmentId',
  'journeyId',
  'envelopeId',
  'commodity',
  'change',
  'status',
] as const;

function parseInterTownFact(value: unknown, path: string): ObservationInterTownFact {
  const record = expectRecord(value, path);
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  for (const field of TEXT_FIELDS) optionalString(record, field, path, { nonEmpty: true });
  optionalNumber(record, 'quantity', path, { minimum: 0 });
  optionalNumber(record, 'amountCents', path, { integer: true, minimum: 0 });
  return checked<ObservationInterTownFact>(record);
}

function factV7(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV7 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if ((OBSERVATION_FACT_KINDS_V7 as readonly string[]).includes(kind))
    return parseInterTownFact(value, path);
  // Every older fact is parsed by the frozen v6 reader, never by a second shape check here.
  const fact = parseObservationFactStreamV6({
    contract: OBSERVATION_FACTS_VERSION_V6,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  }).facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

/** Structural validation for a v7 fact stream. */
export function parseObservationFactStreamV7(value: unknown): ObservationFactStreamV7 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V7)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V7}`,
    );
  // The envelope (source, window, untranslated) is v6's; reuse its reader on an empty stream.
  const shell = parseObservationFactStreamV6({
    ...record,
    contract: OBSERVATION_FACTS_VERSION_V6,
    facts: [],
  });
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV7(fact, shell.source, shell.window, path),
  );
  return {
    contract: OBSERVATION_FACTS_VERSION_V7,
    source: shell.source,
    window: shell.window,
    facts,
    untranslated: shell.untranslated,
  };
}
