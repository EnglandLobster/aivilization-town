/**
 * Real 2024 central-China county residential tiers (Tier 1 -> Tier 4):
 * - Tier 1 (简陋单间/老旧租屋): base opening tier, zero exogenous hourly upkeep (preserves idle
 *   conservation for Tier 1 residents in `county-g2`).
 * - Tier 2 (普通成套两居): 15,000 yuan upgrade outlay, 6 yuan/day (~180 yuan/month) property upkeep,
 *   +8% sleep energy recovery, +1.5 mood / -1.0 stress.
 * - Tier 3 (宽敞电梯商品房): 35,000 yuan upgrade outlay, 12 yuan/day (~360 yuan/month) upkeep,
 *   +16% sleep energy recovery, +3.0 mood / -2.0 stress.
 * - Tier 4 (精装大平层/小院洋房): 80,000 yuan upgrade outlay, 24 yuan/day (~720 yuan/month) upkeep,
 *   +24% sleep energy recovery, +4.5 mood / -3.0 stress.
 *
 * Data only. Upgrade & upkeep formulas live in `@aivilization/society` and `@aivilization/world`.
 */
import type { ResidentialTierUpgradeCost, ResidentialUpkeepCost } from '@aivilization/society';
import { deepFreeze } from '../../deepFreeze';

const source = 'county-town-2024-housing-v1 (2024 central-China county 4-tier residential ladder)';

export const COUNTY_HOUSING_MAX_TIER = 4;

export const COUNTY_RESIDENTIAL_TIER_LABELS: Readonly<Record<number, string>> = deepFreeze({
  1: '简陋单间/老旧租屋',
  2: '普通成套两居',
  3: '宽敞电梯商品房',
  4: '精装大平层/小院洋房',
});

export const COUNTY_RESIDENTIAL_UPGRADE_COSTS: readonly ResidentialTierUpgradeCost[] = deepFreeze([
  {
    targetResidentialTier: 2,
    currencyCost: 1_500_000,
    minEducationScore: 0,
  },
  {
    targetResidentialTier: 3,
    currencyCost: 3_500_000,
    minEducationScore: 10,
  },
  {
    targetResidentialTier: 4,
    currencyCost: 8_000_000,
    minEducationScore: 20,
  },
]);

export const COUNTY_RESIDENTIAL_UPKEEP_COSTS: readonly (ResidentialUpkeepCost & {
  readonly source: string;
})[] = deepFreeze([
  { residentialTier: 1, currencyCostPerHour: 0, source },
  { residentialTier: 2, currencyCostPerHour: 25, source },
  { residentialTier: 3, currencyCostPerHour: 50, source },
  { residentialTier: 4, currencyCostPerHour: 100, source },
]);

export const COUNTY_RESIDENTIAL_SLEEP_MULTIPLIERS: Readonly<Record<number, number>> = deepFreeze({
  1: 1,
  2: 1.08,
  3: 1.16,
  4: 1.24,
});

export const COUNTY_RESIDENTIAL_UPGRADE_TERMS = deepFreeze({
  maxResidentialTier: COUNTY_HOUSING_MAX_TIER,
  currencyCostPerTargetTier: 1_000_000,
  costs: COUNTY_RESIDENTIAL_UPGRADE_COSTS,
  sleepRecoveryMultipliers: COUNTY_RESIDENTIAL_SLEEP_MULTIPLIERS,
});
