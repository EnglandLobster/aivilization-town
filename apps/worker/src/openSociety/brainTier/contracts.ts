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
};

/** `--brain-tiers FILE`: the model per tier, written into the run manifest (never world data). */
export type BrainTierRouting = {
  readonly version: typeof BRAIN_TIER_LEDGER_VERSION;
  readonly models: Readonly<Record<BrainTier, string>>;
  /** `--brain-routing uniform`: one model for all tiers; wake rules and logs unchanged. */
  readonly uniform?: true;
};
