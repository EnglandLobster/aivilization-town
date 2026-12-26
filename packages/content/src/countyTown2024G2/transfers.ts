/**
 * Generation-2 fiscal transfers (`definition-transfers-v2`, owner authorization 2026-12-15).
 *
 * The county-v2 schedule paid a monthly superior grant (420 元 per resident, 9,000 元 per office)
 * and monthly household remittances; a seven-day live run never crossed the 30-day boundary, so
 * those rules posted nothing (lr30 BoP: 0 `DefinitionTransferPosted`). Real county governments
 * finance most of their budget from higher-level transfers; the county calibration volume
 * (`specs/data/snapshot-2024-calibration.md`, 安远县 2024 final accounts) records 上级补助收入
 * 314,572 万元 for 34.33 万 residents = 9,163 元 per resident per year = 25.10 元 per resident per
 * day. We keep that per-capita benchmark and pay it daily:
 *   perCapita = 2,510 cents/day = 25.10 元/人/天 ≈ 9,161.50 元/人/年.
 *
 * This is a new policy version and rule id: `definition-transfers-v1` and all v2/v2b/v3
 * definitions keep their old monthly schedule unchanged. The per-office component is not added
 * because the county's 上级补助收入 per-capita figure already includes all higher-level transfers;
 * household remittances keep their original monthly rules in the same v2 schedule.
 */
import type { DefinitionTransferSchedule } from '@aivilization/economy';
import type { TownDefinition } from '@aivilization/world';
import { countyV2RemittanceRules, type CountyOpening } from './base';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_SUPERIOR_GRANT_DAILY = deepFreeze({
  ruleId: 'superior-grant-daily-v2',
  kind: 'superior-grant' as const,
  cadence: 'daily' as const,
  perCapita: 2_510,
  // A county whose treasury cannot meet wages, running costs and basic services is lent part of its
  // coming transfers by the level above (库款调度, for the 三保), and has it held back later. How
  // much and how fast is a repository choice: a month's grants at most, a fifth of each day's back.
  advance: { version: 'superior-advance-v1' as const, mostGrantDays: 30, heldBackBps: 2_000 },
  source:
    '安远县 2024 上级补助收入 314,572 万元 ÷ 34.33 万人 = 9,163 元/人/年 ÷ 365 = 25.10 元/人/天 (specs/data/snapshot-2024-calibration.md §7b)',
});

/** The generation-2 transfer schedule for one opening (daily superior grant + monthly remittances). */
export function countyG2TransferSchedule(opening: CountyOpening): DefinitionTransferSchedule {
  return deepFreeze({
    version: 'definition-transfers-v2' as const,
    currency: 'CNY',
    rules: [COUNTY_G2_SUPERIOR_GRANT_DAILY, ...countyV2RemittanceRules(opening)],
  });
}

/** Replace a G2 definition's transfers with the versioned daily superior-grant schedule. */
export function withG2Transfers(
  definition: TownDefinition,
  opening: CountyOpening,
): TownDefinition {
  if (definition.w1 === undefined) return definition;
  return {
    ...definition,
    w1: { ...definition.w1, transfers: countyG2TransferSchedule(opening) },
  };
}
