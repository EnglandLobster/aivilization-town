/**
 * W4 block Ⅲ's definition clauses: `w4.brain` (W4 Wave 0, RFC W4 §3, §4 AC1–AC7 and §6 S2).
 *
 * `heterogeneous-brain-v1` decides only when a resident wakes and which model it runs on; its tier
 * is a pure function of committed facts, the policy and the instant, and a tier change is operator
 * metadata (`brain-tier-ledger.jsonl`), never a world event. `scale-engine-v2` changes only how the
 * engine writes and indexes: logs and snapshots stay byte-identical. The closed set of significant
 * events that guarantee a promotion is frozen here in Wave 0. Block Ⅲ owns this file after Wave 0
 * and only appends optional fields.
 */

export const HETEROGENEOUS_BRAIN_VERSION = 'heterogeneous-brain-v1' as const;
export const SCALE_ENGINE_V2_VERSION = 'scale-engine-v2' as const;

/**
 * The closed set of significant events (RFC W4 §4): each guarantees the resident's next wake no
 * later than tier B's interrupt latency (AC5), and keeps a resident on tier A for the window.
 */
export const W4_SIGNIFICANT_EVENT_KINDS = [
  'own-insolvency-accepted',
  'employment-ended',
  'health-below-threshold',
  'large-trade',
  'election-opened',
  'became-candidate',
  'notice-concerning-self',
  'own-property-loss',
  'named-message-offer-or-summons',
  'deposit-bank-refused-or-in-resolution',
  'own-tax-arrears',
  'own-mortgage-default',
] as const;
export type W4SignificantEventKind = (typeof W4_SIGNIFICANT_EVENT_KINDS)[number];

/** `w4.brainTiers`: the tier policy's terms (the model per tier is a run setting, not data here). */
export type BrainTierTerms = {
  readonly version: typeof HETEROGENEOUS_BRAIN_VERSION;
  /** The largest tier-A share (RFC W4 §4: 10%). */
  readonly tierAShareCapBps: number;
  /** A significant event keeps a resident on tier A for this many simulated hours (24). */
  readonly significantEventWindowHours: number;
  /** Quiet simulated days before a routine-keeper may drop to tier C (3). */
  readonly tierCQuietDays: number;
  /** A trade at or above this share of the resident's cash is significant (20%). */
  readonly largeTradeShareBps: number;
  /** Health below this is significant (the definition's threshold). */
  readonly healthThreshold: number;
  /** Employees from which a controller holds an organisational seat (3). */
  readonly organisationSeatEmployees: number;
  /**
   * Block Ⅲ (optional, appended): tier B's interrupt latency in simulated minutes, the bound AC5
   * holds a promoted tier-C resident's next wake to. Absent: 60.
   */
  readonly tierBInterruptLatencyMinutes?: number;
};

/** `w4.scaleEngine`: the engine optimisations E1–E6, each byte-neutral. */
export type ScaleEngineTerms = {
  readonly version: typeof SCALE_ENGINE_V2_VERSION;
  readonly lineageInPlaceWrites: boolean;
  readonly prefetchPreCommitReads: boolean;
  readonly readOnlyPreviewOverlay: boolean;
  readonly wakeMinHeap: boolean;
  readonly partitionedPlaceIndex: boolean;
  readonly dueEntityCadences: boolean;
};

export type W4BrainTerms = {
  readonly brainTiers?: BrainTierTerms;
  readonly scaleEngine?: ScaleEngineTerms;
};

export const W4_BRAIN_KEYS = [
  'brainTiers',
  'scaleEngine',
] as const satisfies readonly (keyof W4BrainTerms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Throws `<sub-clause>:<detail>`; the caller prefixes `invalid-w4-terms:brain:`. */
export function assertW4BrainTerms(terms: W4BrainTerms): void {
  if (!isRecord(terms)) throw new Error('shape');
  for (const key of Object.keys(terms))
    if (!(W4_BRAIN_KEYS as readonly string[]).includes(key)) throw new Error(`unknown:${key}`);
  if (terms.brainTiers !== undefined) {
    const tiers = terms.brainTiers;
    if (!isRecord(tiers) || tiers.version !== HETEROGENEOUS_BRAIN_VERSION)
      throw new Error('brainTiers:version');
    if (!isBps(tiers.tierAShareCapBps) || tiers.tierAShareCapBps === 0)
      throw new Error('brainTiers:tier-a-cap');
    if (!isBps(tiers.largeTradeShareBps) || tiers.largeTradeShareBps === 0)
      throw new Error('brainTiers:large-trade');
    for (const [field, value] of [
      ['window', tiers.significantEventWindowHours],
      ['quiet-days', tiers.tierCQuietDays],
      ['organisation-seat', tiers.organisationSeatEmployees],
    ] as const)
      if (!isPositiveInteger(value)) throw new Error(`brainTiers:${field}`);
    if (typeof tiers.healthThreshold !== 'number' || !(tiers.healthThreshold >= 0))
      throw new Error('brainTiers:health');
    if (
      tiers.tierBInterruptLatencyMinutes !== undefined &&
      (!isPositiveInteger(tiers.tierBInterruptLatencyMinutes) ||
        tiers.tierBInterruptLatencyMinutes > 24 * 60)
    )
      throw new Error('brainTiers:latency');
  }
  if (terms.scaleEngine !== undefined) {
    const engine = terms.scaleEngine;
    if (!isRecord(engine) || engine.version !== SCALE_ENGINE_V2_VERSION)
      throw new Error('scaleEngine:version');
    for (const field of [
      'lineageInPlaceWrites',
      'prefetchPreCommitReads',
      'readOnlyPreviewOverlay',
      'wakeMinHeap',
      'partitionedPlaceIndex',
      'dueEntityCadences',
    ] as const)
      if (typeof engine[field] !== 'boolean') throw new Error(`scaleEngine:${field}`);
  }
}
