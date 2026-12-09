/**
 * `attribute-space-v1` world handlers (W2a Track K).
 *
 * The application edge around the pure domains: it evaluates a definition's combination law over a
 * process's named inputs, quantizes the resulting key so batches merge, and builds the one event the
 * owner records. Reveal commands ask the society rule first (an on-site inspection needs presence;
 * a remote order can never inspect) and only then emit a fact. Port export pricing reads the
 * batch's real attributes through the economy's concave hedonic map.
 *
 * Nothing here reads a clock or randomness: `at` comes from the command and the two law slots come
 * from the caller (`world` derives the hidden parameter from a seeded `sim-core` value, AGENTS.md §4).
 */
import type { AttributeSpaceTerms, HedonicPricing } from '@aivilization/economy';
import {
  attributeBatchId,
  attributeBatchEntry,
  evaluateCombinationLaw,
  quantizeAttributeKey,
  type AttributeBatchDimension,
  type AttributeBatchLedger,
  type AttributeBatchLedgerEntry,
  type AttributeLawSetting,
  type AttributeLawInput,
  type CombinationLaw,
} from '@aivilization/materials';
import { decideAttributeReveal } from '@aivilization/society';
import { createEventEnvelope } from '@aivilization/sim-core';
import { createSeededRandom } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import type { W2AEventOf } from '../w2aEvents';
import { quoteAttributeExport, type AttributePortQuote } from '@aivilization/economy';

export const ATTRIBUTE_PROCESS_HANDLER_VERSION = 'attribute-process-handler-v1' as const;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The dimensions in the shape the materials quantizer takes. */
export function attributeBatchDimensions(
  terms: AttributeSpaceTerms,
): readonly AttributeBatchDimension[] {
  return terms.dimensions.map((dimension) => ({
    id: dimension.id,
    min: dimension.min,
    max: dimension.max,
  }));
}

/**
 * Derive a law's local hidden parameter from the town seed. `materials` takes it as an argument;
 * `world` is where the seeded `sim-core` value is drawn (AGENTS.md §4, RFC §4 D2). W2a callers use
 * this only for the audit's reachable range; the nominal setting leaves it at zero.
 */
export function deriveAttributeHiddenParameter(seed: string, lawId: string): number {
  const rng = createSeededRandom(`${seed}:attribute-law:${lawId}`);
  return rng.nextFloat() * 2 - 1;
}

export type AttributeProcessBatchSpec = {
  readonly ownerId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly lawId: string;
  readonly inputs: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly placeId?: string;
  readonly processId?: string;
  readonly techniqueValue?: number;
  readonly hiddenParameter?: number;
  readonly mastery?: number;
  readonly qualityTier?: number;
};

export type AttributeProcessBatchCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: AttributeProcessBatchSpec;
};

export type AttributeProcessBatchHandlerResult =
  | {
      readonly status: 'accepted';
      readonly event: W2AEventOf<'AttributeBatchProduced'>;
      readonly batchId: string;
      readonly coordinates: Readonly<Record<string, number>>;
      readonly spec: AttributeProcessBatchSpec;
    }
  | { readonly status: 'rejected'; readonly reason: string };

function settingOf(law: CombinationLaw, spec: AttributeProcessBatchSpec): AttributeLawSetting {
  return {
    techniqueValue: spec.techniqueValue ?? law.technique.value,
    hiddenParameter: spec.hiddenParameter ?? 0,
    mastery: spec.mastery ?? 1,
  };
}

/**
 * Produce one attribute batch from a process output. The named inputs must be points of the
 * definition; a legacy good without coordinates cannot feed an attribute law.
 */
export function handleAttributeBatchProducedCommand(input: {
  readonly command: AttributeProcessBatchCommand;
  readonly terms: AttributeSpaceTerms;
  readonly laws: readonly CombinationLaw[];
  readonly nextSequence: number;
}): AttributeProcessBatchHandlerResult {
  const spec = input.command.payload;
  try {
    if (!isName(spec.ownerId)) throw new Error('attribute-process:owner');
    if (!isName(spec.commodity)) throw new Error('attribute-process:commodity');
    if (!isFinite(spec.quantity) || spec.quantity <= 0)
      throw new Error('attribute-process:quantity');
    const law = input.laws.find((candidate) => candidate.lawId === spec.lawId);
    if (law === undefined) throw new Error(`attribute-process:unknown-law:${spec.lawId}`);
    if (law.outputCommodity !== spec.commodity)
      throw new Error(`attribute-process:law-output-mismatch:${spec.lawId}`);
    const points = new Map(input.terms.points.map((point) => [point.commodity, point.coordinates]));
    const inputs: AttributeLawInput[] = [];
    for (const entry of spec.inputs) {
      if (!isName(entry.commodity)) throw new Error('attribute-process:input-commodity');
      if (!isFinite(entry.quantity) || entry.quantity <= 0)
        throw new Error(`attribute-process:input-quantity:${entry.commodity}`);
      const coordinates = points.get(entry.commodity);
      if (coordinates === undefined)
        throw new Error(`attribute-process:input-without-point:${entry.commodity}`);
      inputs.push({ commodity: entry.commodity, quantity: entry.quantity, coordinates });
    }
    const evaluation = evaluateCombinationLaw({
      law,
      dimensions: input.terms.dimensions,
      inputs,
      quantity: spec.quantity,
      setting: settingOf(law, spec),
    });
    const outputPoint = input.terms.points.find((point) => point.commodity === spec.commodity);
    if (outputPoint === undefined)
      throw new Error(`attribute-process:output-without-point:${spec.commodity}`);
    const key = quantizeAttributeKey(
      {
        commodity: spec.commodity,
        attributes: evaluation.coordinates,
        qualityTier: spec.qualityTier ?? outputPoint.qualityTier ?? 0,
      },
      attributeBatchDimensions(input.terms),
    );
    const batchId = attributeBatchId(spec.ownerId, key);
    const event: W2AEventOf<'AttributeBatchProduced'> = createEventEnvelope({
      id: `${input.command.id}:attribute-batch`,
      simulationId: input.command.simulationId,
      commandId: input.command.id,
      type: 'AttributeBatchProduced',
      occurredAt: input.command.issuedAt,
      sequence: input.nextSequence,
      payload: {
        batchId,
        commodity: spec.commodity,
        at: input.command.issuedAt,
        key,
        ownerId: spec.ownerId,
        quantity: spec.quantity,
        ...(spec.placeId === undefined ? {} : { placeId: spec.placeId }),
        ...(spec.processId === undefined ? {} : { processId: spec.processId }),
      },
    });
    return {
      status: 'accepted',
      event,
      batchId,
      coordinates: evaluation.coordinates,
      spec,
    };
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export type AttributeRevealCommandPayload = {
  readonly batchId: string;
  readonly timing: 'on-use' | 'on-inspection';
  readonly remoteOrder?: boolean;
  /** The inspector's place when the command carries it; otherwise the agent's location is read. */
  readonly actorPlaceId?: string;
};

export type AttributeRevealCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: AttributeRevealCommandPayload;
};

export type AttributeRevealHandlerResult =
  | { readonly status: 'accepted'; readonly event: W2AEventOf<'AttributeRevealed'> }
  | { readonly status: 'rejected'; readonly reason: string };

/**
 * Reveal one batch's hidden value. `on-use` reveals to the actor; `on-inspection` requires the
 * actor and the batch at the same place and a non-remote order. An unknown batch is rejected so a
 * reveal can never create a batch that no process produced.
 */
export function handleAttributeRevealCommand(input: {
  readonly command: AttributeRevealCommand;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): AttributeRevealHandlerResult {
  const payload = input.command.payload;
  const ledger: AttributeBatchLedger | undefined = input.projection.materials?.attributeBatches;
  const entry = ledger === undefined ? undefined : attributeBatchEntry(ledger, payload.batchId);
  if (entry === undefined)
    return { status: 'rejected', reason: `attribute-reveal-unknown-batch:${payload.batchId}` };
  const actorPlaceId =
    payload.actorPlaceId ?? input.projection.agents[input.command.actorId]?.locationId ?? undefined;
  const decision = decideAttributeReveal({
    timing: payload.timing,
    actorId: input.command.actorId,
    ...(actorPlaceId === undefined ? {} : { actorPlaceId }),
    ...(entry.placeId === undefined ? {} : { batchPlaceId: entry.placeId }),
    ...(payload.remoteOrder === undefined ? {} : { remoteOrder: payload.remoteOrder }),
  });
  if (!decision.accepted) return { status: 'rejected', reason: decision.reason };
  const event: W2AEventOf<'AttributeRevealed'> = createEventEnvelope({
    id: `${input.command.id}:attribute-reveal`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'AttributeRevealed',
    occurredAt: input.command.issuedAt,
    sequence: input.nextSequence,
    payload: {
      batchId: payload.batchId,
      commodity: entry.commodity,
      at: input.command.issuedAt,
      revealedTiming: decision.timing,
      revealedToId: decision.revealedToId,
    },
  });
  return { status: 'accepted', event };
}

/** Price an export batch by its real attributes; an import is quoted at the nominal point. */
export function quoteAttributeBatchExport(input: {
  readonly entry: AttributeBatchLedgerEntry;
  readonly quantity: number;
  readonly terms: AttributeSpaceTerms;
  readonly pricing: HedonicPricing;
  readonly spreadBps?: number;
}): AttributePortQuote {
  return quoteAttributeExport({
    commodity: input.entry.commodity,
    quantity: input.quantity,
    pricing: input.pricing,
    terms: input.terms,
    attributes: input.entry.attributes,
    ...(input.entry.qualityTier === undefined ? {} : { qualityTier: input.entry.qualityTier }),
    ...(input.spreadBps === undefined ? {} : { spreadBps: input.spreadBps }),
  });
}
