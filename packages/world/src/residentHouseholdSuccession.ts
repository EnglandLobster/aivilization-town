import type { WorldProjection } from './projection';

/**
 * Stage 2 household succession (`household-registry-v1`). The order is the one recorded by the
 * town, applied after the deceased's own `resident-succession-arrangements-v1` cash instruction.
 * Amounts are split in integer micros; an equal share's leftover micros go to the first resident
 * ID in ascending order, so no unit is lost and replay is deterministic. This module only plans the
 * existing estate cash batch; it creates no event type and moves no balance itself.
 *
 * Evidence level: `脚本`.
 */

export type HouseholdSuccessionStep = 'succession' | 'partner' | 'kin-equal' | 'custody';

export type HouseholdEstateSuccession = {
  readonly order: readonly HouseholdSuccessionStep[];
  /** Active partners recorded at the instant of death. */
  readonly partnerIds: readonly string[];
  /** Active kin recorded at the instant of death. */
  readonly kinIds: readonly string[];
  /** Beneficiaries who are themselves due in the same instant and must not receive first. */
  readonly excludedIds?: readonly string[];
};

export type HouseholdEstateClaim = {
  readonly beneficiaryId: string;
  /** The written maximum for this cash instruction, in micros; absent means the whole remainder. */
  readonly maxAmountMicros?: number;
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

const MICROS = 1_000_000;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Equal integer split; the first IDs in ascending order receive the leftover micros. */
function equalMicros(
  totalMicros: number,
  ids: readonly string[],
): readonly { readonly id: string; readonly micros: number }[] {
  const unique = [...new Set(ids)].sort(cmp);
  if (!unique.length) return [];
  const base = Math.floor(totalMicros / unique.length);
  let left = totalMicros - base * unique.length;
  return unique.map((id) => {
    const extra = left > 0 ? 1 : 0;
    left -= extra;
    return { id, micros: base + extra };
  });
}

/**
 * Applies the recorded order. A step with at least one available beneficiary consumes the
 * remaining cash; the `succession` step may only consume its written caps, so the rest continues
 * to partner, kin, then custody.
 */
export function planHouseholdEstateCash(input: {
  readonly total: number;
  readonly order: readonly HouseholdSuccessionStep[];
  readonly ownClaims?: readonly HouseholdEstateClaim[];
  readonly partnerIds: readonly string[];
  readonly kinIds: readonly string[];
  readonly available: (residentId: string) => boolean;
}): HouseholdEstatePlan {
  if (!Number.isFinite(input.total) || input.total < 0)
    throw Error('invalid-household-estate-total');
  let remaining = Math.round(input.total * MICROS);
  const on = (id: string) => input.available(id);
  const shares: HouseholdEstateShare[] = [];
  const push = (beneficiaryId: string, micros: number, step: HouseholdEstateShare['step']) => {
    if (micros <= 0) return;
    shares.push({ beneficiaryId, amount: micros / MICROS, step });
  };
  for (const step of input.order) {
    if (remaining <= 0) break;
    if (step === 'succession') {
      for (const claim of [...(input.ownClaims ?? [])].sort((a, b) =>
        cmp(a.beneficiaryId, b.beneficiaryId),
      )) {
        if (remaining <= 0) break;
        if (!on(claim.beneficiaryId)) continue;
        const cap =
          claim.maxAmountMicros === undefined
            ? remaining
            : Math.max(0, Math.min(remaining, claim.maxAmountMicros));
        const amount = Math.min(remaining, cap);
        push(claim.beneficiaryId, amount, 'succession');
        remaining -= amount;
      }
      continue;
    }
    if (step === 'partner') {
      for (const share of equalMicros(
        remaining,
        input.partnerIds.filter((id) => on(id)),
      ))
        push(share.id, share.micros, 'partner');
      if (input.partnerIds.some((id) => on(id))) remaining = 0;
      continue;
    }
    if (step === 'kin-equal') {
      for (const share of equalMicros(
        remaining,
        input.kinIds.filter((id) => on(id)),
      ))
        push(share.id, share.micros, 'kin-equal');
      if (input.kinIds.some((id) => on(id))) remaining = 0;
      continue;
    }
  }
  return { shares, custody: remaining / MICROS };
}

/**
 * The dead resident's own cash instructions that actually triggered with this population event.
 * The arrangement is the authority; a title or a household link is not.
 */
export function householdEstateClaims(
  world: WorldProjection,
  residentId: string,
  populationEventId: string,
): readonly HouseholdEstateClaim[] {
  const claims: HouseholdEstateClaim[] = [];
  for (const arrangement of Object.values(world.residentExits?.arrangements.arrangements ?? {})
    .filter(
      (a) =>
        a.ownerId === residentId &&
        a.status === 'triggered' &&
        a.trigger?.fact.residentId === residentId &&
        a.trigger.fact.eventId === populationEventId,
    )
    .sort((a, b) => cmp(a.id, b.id))) {
    for (const [index, binding] of arrangement.bindings.entries())
      if (binding.kind === 'personal-cash' && binding.duty === 'cash-settlement') {
        const availability = arrangement.trigger?.resources[index];
        if (availability !== undefined && !availability.eligible) continue;
        claims.push({
          beneficiaryId: arrangement.beneficiaryId,
          ...(binding.maximumAmountMicros === undefined
            ? {}
            : { maxAmountMicros: binding.maximumAmountMicros }),
        });
      }
  }
  return claims;
}
