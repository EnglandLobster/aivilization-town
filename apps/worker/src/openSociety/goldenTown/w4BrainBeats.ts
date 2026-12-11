/**
 * W4 block Ⅲ's golden-town v5 beats (RFC W4 §9).
 *
 * 显著事件使 C 档升档；运维账重算 0 不一致；键关闭后日志与基线逐字节相等；scale-engine-v2 开关字节相等.
 *
 * Owned by block Ⅲ: every key the block owns gets at least one success beat and one named refusal.
 * Each beat is reproduced by `w4BrainBeats.test.ts` on a scripted town-v2 life town (the brain
 * tiers ride on the interrupt hook, which the v5 snapshot does not run); the trace values are the
 * ones that test asserts. Script evidence.
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_BRAIN_BEATS: readonly W4ScenarioBeat[] = [
  {
    beat: 'brain-c-promoted-by-named-message',
    feature: 'heterogeneous-brain-v1',
    kind: 'success',
    summary:
      'A quiet routine keeper drops to C and sleeps to the daily check; a message held by the sleep filter is a significant event and brings the wake within tier B latency in one promotion commit.',
    trace: {
      tierBefore: 'C',
      event: 'named-message-offer-or-summons',
      wakeWithinLatencyMinutes: 60,
      promotionCommit: 'system.event-wake',
    },
  },
  {
    beat: 'brain-ledger-recomputes-with-zero-disagreements',
    feature: 'heterogeneous-brain-v1',
    kind: 'success',
    summary:
      'The operator ledger (brain-ledger-v2) recomputed from the journal alone: every significant event and every tier line agree.',
    trace: { significantMismatches: 0, tierMismatches: 0 },
  },
  {
    beat: 'brain-key-off-commits-are-the-baseline',
    feature: 'heterogeneous-brain-v1',
    kind: 'success',
    summary:
      'With nobody on C the tiered town commits exactly the tier-off commits (A and B wake by the historical rule); with the key off the runtime path is the historical one.',
    trace: { commitBodiesEqual: true, stateDigestEqual: true },
  },
  {
    beat: 'brain-tiers-without-interrupt-hook-refused',
    feature: 'heterogeneous-brain-v1',
    kind: 'refusal',
    summary:
      'A policy with brain tiers but without the interrupt hook (interrupt-filter-v1) is refused at open.',
    refusal: 'invalid-open-agent-policy',
    trace: { opened: false },
  },
  {
    beat: 'scale-engine-on-off-byte-equal',
    feature: 'scale-engine-v2',
    kind: 'success',
    summary:
      'The same scripted run applied by the W2a S2 engine and by scale-engine-v2 (E1 lineage in-place writes): same chain head, state digest, snapshot bytes; genesis replay by either engine agrees.',
    trace: { headEqual: true, stateJsonEqual: true, genesisEqual: true },
  },
  {
    beat: 'scale-engine-failed-apply-poisons-lineage',
    feature: 'scale-engine-v2',
    kind: 'refusal',
    summary:
      'Under E1 a commit that fails while being applied may have written the previous state: the journal drops its in-memory chain and refuses to serve state until the town is reopened from its journal.',
    refusal: 'journal-lineage-poisoned-reopen',
    trace: { reopenedDigestEqualsBefore: true },
  },
];
