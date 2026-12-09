/**
 * Deterministic `w2a-track-k` export artifact: the county attribute definition, the v3 proof
 * report and the golden-town v2 scenario summary with a compact event trace.
 *
 * It is written to `specs/data/w2a-attributes/attribute-space-v1-export.json` and pinned by a test,
 * so the "what ran" evidence can be inspected without running the test suite. It is a scripted
 * fixture, not a live-town result.
 */
import type { WorldEvent } from '@aivilization/world';
import { auditGoldenDefinitionV3 } from './attributeSpaceV1';
import {
  countyV2AttributeDefinition,
  type CountyV2AttributeDefinition,
} from './countyV2AttributeDefinition';
import { runGoldenTownV2AttributeScenario } from './goldenTownV2Scenario';

export const W2A_TRACK_K_EXPORT_VERSION = 'w2a-track-k-export-v1' as const;

export type W2aTrackKEventTrace = {
  readonly type: string;
  readonly id: string;
  readonly at: number;
  readonly sequence: number;
  readonly commodity?: string;
  readonly batchId?: string;
  readonly timing?: string;
};

function eventTrace(event: WorldEvent): W2aTrackKEventTrace {
  const base = { type: event.type, id: event.id, at: event.occurredAt, sequence: event.sequence };
  if (event.type === 'AttributeBatchProduced')
    return {
      ...base,
      commodity: event.payload.commodity,
      batchId: event.payload.batchId,
    };
  if (event.type === 'AttributeRevealed')
    return {
      ...base,
      commodity: event.payload.commodity,
      batchId: event.payload.batchId,
      ...(event.payload.revealedTiming === undefined
        ? {}
        : { timing: event.payload.revealedTiming }),
    };
  if (event.type === 'PortTradeSettledV3') return { ...base, commodity: event.payload.commodity };
  return base;
}

export type W2aTrackKExport = {
  readonly version: typeof W2A_TRACK_K_EXPORT_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly definition: CountyV2AttributeDefinition;
  readonly audit: ReturnType<typeof auditGoldenDefinitionV3>;
  readonly scenario: {
    readonly eventCount: number;
    readonly eventTypes: readonly string[];
    readonly byteIdentical: boolean;
    readonly liveDigest: string;
    readonly replayDigest: string;
    readonly mergedNoodleQuantity: number;
    readonly ledgerCardinality: number;
    readonly hiddenTierCount: number;
    readonly inspectionRevealedTo: string;
    readonly useRevealedTo: string;
    readonly remoteInspectionRejected: string;
    readonly exportQuote: ReturnType<typeof runGoldenTownV2AttributeScenario>['exportQuote'];
    readonly nominalExportQuote: ReturnType<
      typeof runGoldenTownV2AttributeScenario
    >['nominalExportQuote'];
    readonly trace: readonly W2aTrackKEventTrace[];
  };
};

/** Build the deterministic export. Pure: same JSON on every run. */
export function goldenTownV2AttributeExport(): W2aTrackKExport {
  const definition = countyV2AttributeDefinition();
  const scenario = runGoldenTownV2AttributeScenario(definition);
  return {
    version: W2A_TRACK_K_EXPORT_VERSION,
    evidence: 'scripted-fixture',
    definition,
    audit: auditGoldenDefinitionV3(definition),
    scenario: {
      eventCount: scenario.eventCount,
      eventTypes: scenario.eventTypes,
      byteIdentical: scenario.byteIdentical,
      liveDigest: scenario.liveDigest,
      replayDigest: scenario.replayDigest,
      mergedNoodleQuantity: scenario.mergedNoodleQuantity,
      ledgerCardinality: scenario.ledgerCardinality,
      hiddenTierCount: scenario.hiddenTierCount,
      inspectionRevealedTo: scenario.inspectionRevealedTo,
      useRevealedTo: scenario.useRevealedTo,
      remoteInspectionRejected: scenario.remoteInspectionRejected,
      exportQuote: scenario.exportQuote,
      nominalExportQuote: scenario.nominalExportQuote,
      trace: scenario.events.map(eventTrace),
    },
  };
}
