/**
 * `heterogeneous-brain-v1`: the operator-side tier contract (W4 Wave 0, RFC W4 §4 AC1–AC7, D15).
 *
 * A tier decides only when a resident wakes and which model it runs on. It is a pure function of
 * committed state, the `w4.brainTiers` policy and the instant; it never enters the world log. Each
 * change is one line of the operator ledger (`brain-tier-ledger.jsonl`), and runs with different
 * tier or model configurations are reported apart (AC7). AC3: only `roundSchedule.ts`,
 * `attention.ts` and the resident runner may import `brainTier/`; no world rule reads a tier.
 *
 * Types and version constants only; block Ⅲ owns this directory after Wave 0.
 */
import type { OpenAgentBrainTier } from '@aivilization/agent-runtime';
import type { W4SignificantEventKind } from '@aivilization/world';

export const BRAIN_TIER_LEDGER_VERSION = 'brain-ledger-v2' as const;
export const BRAIN_TIER_LEDGER_FILE = 'brain-tier-ledger.jsonl' as const;

export type BrainTier = OpenAgentBrainTier;

/** Why a resident holds its tier; ordered A (office > bank seat > other seat > event) then B, C. */
export const BRAIN_TIER_REASONS = [
  'public-office',
  'bank-seat',
  'organisation-seat',
  'significant-event',
  'default',
  'quiet-routine',
  'migrant-light-session',
] as const;
export type BrainTierReason = (typeof BRAIN_TIER_REASONS)[number];

/** One resident's assignment at an instant (the aggregate root lives here, not in the world). */
export type BrainTierAssignment = {
  readonly residentId: string;
  readonly tier: BrainTier;
  readonly reason: BrainTierReason;
  /** True when an A-tier resident overflowed the cap and runs the B model with A's wake rules. */
  readonly overflow?: true;
  readonly at: number;
};

/** One operator-ledger line: who, when, from which tier to which, and why. */
export type BrainTierLedgerLine = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly residentId: string;
  readonly from: BrainTier | null;
  readonly to: BrainTier;
  readonly reason: BrainTierReason;
  readonly at: number;
  /** Block Ⅲ (appended): the line's kind; absent reads as `tier`. */
  readonly kind?: 'tier';
  /** The committed revision the tier was computed on (state before the evaluating commit). */
  readonly revision?: number;
  /** An A-tier resident beyond the cap: A's wake rules, B's model. */
  readonly overflow?: true;
  /** Which evaluation wrote it: the wake rule (no cap) or a wake's routing (cap applied). */
  readonly basis?: BrainTierBasis;
};

/** The two evaluations: planning a wake (the cap does not matter) and routing one (it does). */
export type BrainTierBasis = 'wake-rule' | 'routing';

/** Block Ⅲ: a significant event found in a commit (the history the tier function reads). */
export type BrainSignificantLedgerLine = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly kind: 'significant';
  readonly residentId: string;
  readonly event: W4SignificantEventKind;
  readonly at: number;
  /** The commit (journal sequence) that carried the fact. */
  readonly revision: number;
};

/** Block Ⅲ: a tier-C resident's wake brought forward to the B latency (AC5). */
export type BrainPromotionLedgerLine = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly kind: 'promotion';
  readonly residentId: string;
  readonly event: W4SignificantEventKind;
  readonly at: number;
  readonly wakeAt: number;
  /** The commit that moved the wake. */
  readonly revision: number;
};

/** Block Ⅲ: one wake the runner started, with the tier and model it ran on (AC7, cost layer). */
export type BrainWakeLedgerLine = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly kind: 'wake';
  readonly residentId: string;
  readonly tier: BrainTier;
  readonly model: string;
  /** The run configuration this wake belongs to (`brainRoutingId`); runs apart report apart. */
  readonly routingId: string;
  readonly at: number;
  readonly revision: number;
  readonly calls?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  /** resident-harness-v2: the wake reason's category (`wakeReasonCategory`), `reply-wake` for one. */
  readonly reason?: string;
};

/** The ledger's progress marker: every commit up to `revision` was scanned for significance. */
export type BrainHeadLedgerLine = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly kind: 'head';
  readonly revision: number;
  readonly policyDigest: string;
};

export type BrainLedgerLine =
  | BrainTierLedgerLine
  | BrainSignificantLedgerLine
  | BrainPromotionLedgerLine
  | BrainWakeLedgerLine
  | BrainHeadLedgerLine;

/** `--brain-tiers FILE`: the model per tier, written into the run manifest (never world data). */
export type BrainTierRouting = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly models: Readonly<Record<BrainTier, string>>;
  /** `--brain-routing uniform`: one model for all tiers; wake rules and logs unchanged. */
  readonly uniform?: true;
  /**
   * What each tier reads (owner-approved 2026-12-12): `continuing-v1` keeps one conversation per
   * resident, `dossier-v1` gives every wake a bounded dossier. Absent: the run's own setting for
   * every tier. A run setting like the models; the town never sees it.
   */
  readonly promptPolicies?: Readonly<Partial<Record<BrainTier, BrainPromptPolicy>>>;
  /**
   * memory-continuity-v1: one memory per resident across every tier (soft compaction instead of a
   * handoff). A run setting for all tiers at once, so a resident moving between tiers keeps it.
   * Absent: the run's own setting.
   */
  readonly memoryPolicy?: BrainMemoryPolicy;
};
export const BRAIN_PROMPT_POLICIES = ['continuing-v1', 'dossier-v1'] as const;
export type BrainPromptPolicy = (typeof BRAIN_PROMPT_POLICIES)[number];
export const BRAIN_MEMORY_POLICIES = ['memory-continuity-v1', 'resident-memory-v2'] as const;
export type BrainMemoryPolicy = (typeof BRAIN_MEMORY_POLICIES)[number];
