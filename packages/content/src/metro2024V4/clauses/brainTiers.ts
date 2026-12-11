/**
 * Block Ⅲ's `metro-town-2024-v4` clause: brain tiers and the scale engine (RFC W4 §4, §9, §10).
 *
 * Owned by block Ⅲ. `METRO_V4_BRAIN` stays `undefined` here: Wave 0's seam test pins the metro
 * skeleton with every W4 key off, and the canonical slice (and its digest) is published only by
 * W4.F, which sets `METRO_V4_BRAIN = METRO_V4_BRAIN_TERMS` in one commit. Until then a derived
 * definition (benchmarks, tests) mounts the terms below explicitly.
 *
 * `heterogeneous-brain-v1` decides only when a resident wakes and which model it runs on;
 * `scale-engine-v2` only how the engine writes and indexes. Neither changes what anyone may do.
 */
import type { W4BrainTerms } from '@aivilization/world';

export const METRO_V4_BRAIN: W4BrainTerms | undefined = undefined;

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
