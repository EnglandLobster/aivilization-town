/**
 * W4 block Ⅲ's golden-town v5 beats (W4 Wave 0 slot, RFC W4 §9).
 *
 * 显著事件使 C 档升档；运维账重算 0 不一致；键关闭后日志与基线逐字节相等；scale-engine-v2 开关字节相等.
 *
 * Owned by block Ⅲ: every key the block owns gets at least one success beat and one named
 * refusal. Empty in Wave 0; `w4MetroFixture.test.ts` checks that a beat here names only this
 * block's keys.
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_BRAIN_BEATS: readonly W4ScenarioBeat[] = [];
