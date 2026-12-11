/**
 * Block Ⅲ's `metro-town-2024-v4` clause: brain tiers and the scale engine (RFC W4 §4, §9, §10).
 *
 * Owned by block Ⅲ; W4.F mounted the terms below in the canonical definition (`METRO_V4_BRAIN`).
 *
 * `heterogeneous-brain-v1` decides only when a resident wakes and which model it runs on;
 * `scale-engine-v2` only how the engine writes and indexes. Neither changes what anyone may do.
 */
import type { W4BrainTerms } from '@aivilization/world';

/** The metro terms W4.F mounts (RFC W4 §4: A ≤ 10%, 24 h event window, 3 quiet days for C). */
export const METRO_V4_BRAIN_TERMS = {
  brainTiers: {
    version: 'heterogeneous-brain-v1',
    tierAShareCapBps: 1000,
    significantEventWindowHours: 24,
    tierCQuietDays: 3,
    largeTradeShareBps: 2000,
    healthThreshold: 30,
    organisationSeatEmployees: 3,
    tierBInterruptLatencyMinutes: 60,
  },
  scaleEngine: {
    version: 'scale-engine-v2',
    lineageInPlaceWrites: true,
    prefetchPreCommitReads: true,
    readOnlyPreviewOverlay: true,
    wakeMinHeap: true,
    partitionedPlaceIndex: true,
    dueEntityCadences: true,
  },
} as const satisfies Required<W4BrainTerms>;

/** Mounted by W4.F in the canonical definition. */
export const METRO_V4_BRAIN: W4BrainTerms | undefined = METRO_V4_BRAIN_TERMS;
