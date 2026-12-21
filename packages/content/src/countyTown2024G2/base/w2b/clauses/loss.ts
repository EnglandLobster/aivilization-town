/**
 * `loss-facts-v1` clause for `county-town-2024-v2b` (Track R1).
 *
 * Lost stock is valued at the port replacement prices the county already publishes; ash and scrap
 * are real ledger commodities, so a fire never deletes matter. The severity shares and the ash
 * split are definition data here: the same law, a different town, a different table.
 */
import type { W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../../../../deepFreeze';

export const COUNTY_V2B_LOSS = deepFreeze({
  version: 'loss-facts-v1',
  replacementPriceByCommodity: {
    大米: 600,
    面粉: 500,
    蔬菜: 400,
    猪肉: 3000,
    鸡蛋: 1200,
    食用油: 1800,
    豆腐: 300,
    成衣: 9000,
    鞋: 6000,
  },
  ashCommodity: '垃圾',
  scrapCommodity: '废料',
  severitySharePpm: {
    minor: 50_000,
    moderate: 200_000,
    severe: 500_000,
    catastrophic: 1_000_000,
  },
  ashSharePpm: 400_000,
} satisfies NonNullable<W2bTerms['loss']>);
export const LOSS_FACTS_CLAUSE = { feature: 'loss-facts-v1' } as const;
