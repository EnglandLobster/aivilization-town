/**
 * appointed-governance-v1: the town's base numbers for an official's own dossier (a few lines, the
 * official's duty, not shown to ordinary residents). Read side only, from committed state.
 */
import { yuanForDisplay } from '@aivilization/economy';
import type { OpenSocietyState } from '../types';
import { countWorkingAgeEmployment } from './townStats';

/** Satiety below this is "going hungry" (the same line the hunger relief uses). */
export const HUNGRY_BELOW = 35;

export type TownNumbers = {
  readonly treasuryCents: number;
  readonly hungryHouseholds: number;
  readonly unemployed: number;
  readonly arrearsHouseholds: number;
  readonly firmsOutOfStock: number;
};

export function townNumbers(
  state: OpenSocietyState,
  householdOf: (residentId: string) => string,
): TownNumbers {
  const w = state.world;
  const hungry = new Set<string>();
  for (const [id, a] of Object.entries(w.agents)) {
    if (state.residents[id]?.gone !== undefined) continue;
    if ((a.physiology?.satiety ?? 100) < HUNGRY_BELOW) hungry.add(householdOf(id));
  }
  const { unemployedCount: unemployed } = countWorkingAgeEmployment(state);
  const arrears = new Set<string>();
  for (const id of state.agreements?.openObligations ?? []) {
    const o = state.agreements!.obligations[id]!;
    if (o.source.kind === 'utility' && w.agents[o.debtorId] !== undefined)
      arrears.add(householdOf(o.debtorId));
  }
  const empty = new Set<string>();
  for (const o of Object.values(w.residentCommerce?.offers ?? {}))
    if (o.active && (o.shelf ?? 0) <= 0 && o.sellerAccount?.id !== undefined)
      empty.add(o.sellerAccount.id);
  return {
    treasuryCents: Math.round(w.treasury ?? 0),
    hungryHouseholds: hungry.size,
    unemployed,
    arrearsHouseholds: arrears.size,
    firmsOutOfStock: empty.size,
  };
}

export const yuanText = (cents: number) => String(Number(yuanForDisplay(cents).toFixed(2)));
