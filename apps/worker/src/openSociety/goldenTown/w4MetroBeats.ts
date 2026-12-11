/**
 * W4 block Ⅱ's golden-town v5 beats (W4 Wave 0 slot, RFC W4 §9).
 *
 * 月度计征 → 扣缴 → 欠税 → 破产税顺位；转诊 → 住院 → 出院；升学；分支调拨在途不可卖；区公所越域被拒.
 *
 * Owned by block Ⅱ: every key the block owns gets at least one success beat and one named
 * refusal. Empty in Wave 0; `w4MetroFixture.test.ts` checks that a beat here names only this
 * block's keys.
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_METRO_BEATS: readonly W4ScenarioBeat[] = [];
