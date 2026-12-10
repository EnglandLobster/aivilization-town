/**
 * The W2b projection slices (integration wiring for D2 and T2).
 *
 * Each family attaches one optional slice to the world projection; a slice exists only after its
 * first committed fact, so a town with the features off (and every legacy journal) serializes
 * byte-for-byte as before. `projection.ts` is not edited: the slices are declared here and the
 * appliers register themselves through `worldAppliers.ts` (RFC W2b §8).
 */
import type { InventionRegistryState, KnowledgeCopy } from '@aivilization/knowledge';
import type { ResearchTrialSetting } from '@aivilization/materials';
import type { MasteryLedger } from '@aivilization/society';
import type { WorldProjection } from './projection';

/** One started or completed trial, kept so a registration can cite its own committed fact. */
export type ResearchTrialRecord = {
  readonly setting: ResearchTrialSetting;
  readonly startedAt: number;
  readonly completed?: {
    readonly researcherId: string;
    readonly parentArtifactId: string;
    readonly lawId: string;
    readonly technique: Readonly<Record<string, number>>;
    readonly substitutions: readonly { readonly commodity: string; readonly quantity: number }[];
    readonly outputCommodity: string;
    readonly quantity: number;
    readonly at: number;
  };
};

export type ResearchProjectionState = {
  readonly trials: Readonly<Record<string, ResearchTrialRecord>>;
};

export type RegistryProjectionState = {
  readonly registry: InventionRegistryState;
  /** Refusals are facts too: a review rejection leaves the reason and moves no money. */
  readonly refusals: Readonly<
    Record<string, { readonly registrantId: string; readonly reason: string; readonly at: number }>
  >;
};

export type TransferProjectionState = {
  readonly copies: Readonly<Record<string, KnowledgeCopy>>;
  readonly licenses: Readonly<
    Record<
      string,
      {
        readonly artifactId: string;
        readonly holderId: string;
        readonly fee: number;
        readonly at: number;
      }
    >
  >;
};

export type MasteryProjectionState = MasteryLedger;

/** The optional W2b slices; absence is the feature-off state. */
export type W2bProjectionSlice = {
  readonly w2bResearch?: ResearchProjectionState;
  readonly w2bRegistry?: RegistryProjectionState;
  readonly w2bTransfer?: TransferProjectionState;
  readonly w2bMastery?: MasteryProjectionState;
};

export type W2bProjection = WorldProjection & W2bProjectionSlice;

/** The sanctioned widening: an applier that owns a slice reads it from the shared projection. */
export const asW2b = (projection: WorldProjection): W2bProjection => projection;

export const emptyResearchState = (): ResearchProjectionState => ({ trials: {} });

export const emptyTransferState = (): TransferProjectionState => ({ copies: {}, licenses: {} });

export function researchStateOf(projection: WorldProjection): ResearchProjectionState | undefined {
  return asW2b(projection).w2bResearch;
}

export function registryStateOf(projection: WorldProjection): RegistryProjectionState | undefined {
  return asW2b(projection).w2bRegistry;
}

export function transferStateOf(projection: WorldProjection): TransferProjectionState | undefined {
  return asW2b(projection).w2bTransfer;
}

export function masteryStateOf(projection: WorldProjection): MasteryProjectionState | undefined {
  return asW2b(projection).w2bMastery;
}
