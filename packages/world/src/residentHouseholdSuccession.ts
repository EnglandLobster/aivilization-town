import type { WorldProjection } from './projection';

/**
 * Stage 2 household succession (`household-registry-v1`). The order is the one recorded by the
 * town. Amounts are split in integer cents; an equal share's leftover cents go to the first resident
 * ID in ascending order, so no unit is lost and replay is deterministic. This module only plans the
 * existing estate cash batch; it creates no event type and moves no balance itself.
 *
 * Evidence level: `脚本`.
 */

export type HouseholdSuccessionStep = 'partner' | 'kin-equal' | 'custody';

export type HouseholdEstateSuccession = {
  readonly order: readonly HouseholdSuccessionStep[];
  /** Active partners recorded at the instant of death. */
  readonly partnerIds: readonly string[];
  /** Active kin recorded at the instant of death. */
  readonly kinIds: readonly string[];
  /** Beneficiaries who are themselves due in the same instant and must not receive first. */
  readonly excludedIds?: readonly string[];
};

export type HouseholdEstateShare = {
  readonly beneficiaryId: string;
  readonly amount: number;
  readonly step: Exclude<HouseholdSuccessionStep, 'custody'>;
};

export type HouseholdEstatePlan = {
  readonly shares: readonly HouseholdEstateShare[];
  /** What no step could claim; the existing custody rule takes it. */
  readonly custody: number;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Equal integer split; the first IDs in ascending order receive the leftover cents. */
function equalCents(
  totalCents: number,
  ids: readonly string[],
): readonly { readonly id: string; readonly cents: number }[] {
  const unique = [...new Set(ids)].sort(cmp);
  if (!unique.length) return [];
  const base = Math.floor(totalCents / unique.length);
  let left = totalCents - base * unique.length;
  return unique.map((id) => {
    const extra = left > 0 ? 1 : 0;
    left -= extra;
    return { id, cents: base + extra };
  });
}

/**
 * Applies the recorded order. A step with at least one available beneficiary consumes the
 * remaining cash: partner, then kin, then custody.
 */
export function planHouseholdEstateCash(input: {
  readonly total: number;
  readonly order: readonly HouseholdSuccessionStep[];
  readonly partnerIds: readonly string[];
  readonly kinIds: readonly string[];
  readonly available: (residentId: string) => boolean;
}): HouseholdEstatePlan {
  if (!Number.isFinite(input.total) || input.total < 0)
    throw Error('invalid-household-estate-total');
  let remaining = Math.round(input.total);
  const on = (id: string) => input.available(id);
  const shares: HouseholdEstateShare[] = [];
  const push = (beneficiaryId: string, cents: number, step: HouseholdEstateShare['step']) => {
    if (cents <= 0) return;
    shares.push({ beneficiaryId, amount: cents, step });
  };
  for (const step of input.order) {
    if (remaining <= 0) break;
    if (step === 'partner') {
      for (const share of equalCents(
        remaining,
        input.partnerIds.filter((id) => on(id)),
      ))
        push(share.id, share.cents, 'partner');
      if (input.partnerIds.some((id) => on(id))) remaining = 0;
      continue;
    }
    if (step === 'kin-equal') {
      for (const share of equalCents(
        remaining,
        input.kinIds.filter((id) => on(id)),
      ))
        push(share.id, share.cents, 'kin-equal');
      if (input.kinIds.some((id) => on(id))) remaining = 0;
      continue;
    }
  }
  return { shares, custody: remaining };
}
