/**
 * W5 block Ⅲ's golden beats (RFC W5 §9): one success path and one named refusal per key.
 *
 * Neither key has a resident operation or an envelope: `scale-engine-v3` changes how a town is
 * computed, `body-input-v2` the shape a body plan may be written in. So each success beat is a
 * byte-for-byte or corpus result its test pins, and each refusal is the one the key keeps:
 * an engine name the founding refuses, and a fare a plan did not consent to.
 */
import type { CivScenarioBeat } from './civBeatTypes';

export const ENGINE_BEATS: readonly CivScenarioBeat[] = [
  {
    beat: 'engine-v3-byte-neutral',
    feature: 'scale-engine-v3',
    kind: 'success',
    summary:
      'The same scripted town under v2 and under v3 (all four switches, then each one off) commits the same chain head, state and snapshot bytes, holds no overlay, and replays from genesis to the same state.',
    trace: {
      test: 'apps/worker/src/openSociety/scaleEngine/scaleEngine.test.ts',
      switches: 'previewScope,preciseBatchNarrowing,incrementalPresenceIndex,dueIndexes',
      shadow: 'AIVILIZATION_ENGINE_SHADOW=1',
    },
  },
  {
    beat: 'engine-v3-unknown-engine',
    feature: 'scale-engine-v3',
    kind: 'refusal',
    summary: 'Founding with an engine other than scale-engine-v3 is refused by name.',
    refusal: 'invalid-engine',
    trace: { command: 'residents init --engine <other>' },
  },
  {
    beat: 'body-input-v2-corpus',
    feature: 'body-input-v2',
    kind: 'success',
    summary:
      'The 35 body plans Item 27 residents wrote and W4 refused replay to at most 4 shape refusals, each rewrite listed in `normalized`; with the key off every refusal is the one W4 gave.',
    trace: {
      test: 'apps/worker/src/openSociety/body/bodyInputV2.test.ts',
      corpus: 'specs/data/w5-body/item27-body-refusals.json',
      shapeRefusalsBefore: 33,
      shapeRefusalsAfter: 4,
    },
  },
  {
    beat: 'body-input-v2-no-fare-consent',
    feature: 'body-input-v2',
    kind: 'refusal',
    summary:
      'travel "transit" becomes {mode: transit, ifUnavailable: stop} but its fare is never filled in: the plan is still incomplete until the resident writes maxFare.',
    refusal: 'body-intent-incomplete',
    trace: { missing: 'legs[0].travel.maxFare', sample: 24 },
  },
];
