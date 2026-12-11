/**
 * W4 block Ⅰ's golden-town v5 beats (W4 Wave 0 slot, RFC W4 §9).
 *
 * 开户 → 贷款记存款 → 跨行转账 → 挤兑拒付 → 窗口 → 处置与 P&A → 受保赔付与代位；全程每个提交检查 BC1–BC5.
 *
 * Owned by block Ⅰ: every key the block owns gets at least one success beat and one named
 * refusal. Empty in Wave 0; `w4MetroFixture.test.ts` checks that a beat here names only this
 * block's keys.
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_BANKING_BEATS: readonly W4ScenarioBeat[] = [];
