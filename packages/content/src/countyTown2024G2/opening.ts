/**
 * What people hold when a town opens, by what they are in it: a proprietor, a wage earner, a tenant
 * or someone without work, an elder, a child. Calibrated to the sample county's deposits of about
 * 3.5–5 万元 a head (`TOWN_SNAPSHOT_2024.md`; `snapshot-2024-calibration.md`: 新田 ~48,700 元), so a
 * town has plain differences between poor and better-off households without extremes.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import { deepFreeze } from '../deepFreeze';
import { g2OpeningTenantHouseholds } from './tenure';
import type { CountyOpening, CountyV2Enterprise, CountyV2FoundingFact } from './base';

function wholeYuan(cents: number): number {
  return Math.round(cents / 100) * 100;
}

function within(rng: { nextFloat(): number }, lowCents: number, highCents: number): number {
  return wholeYuan(lowCents + rng.nextFloat() * (highCents - lowCents));
}

/**
 * Assign three-tier county-town opening cash AFTER every enterprise (including state-owned
 * utilities and the e-bike appliance shop) has been founded and staffed, so owners, homeowner
 * wage earners, tenant/starting youth, and unemployed adults stay exact with zero stale owners.
 */
export function applyG2OpeningTierCash(opening: CountyOpening, seed: string): CountyOpening {
  const rng = createSeededRandom(`${seed}:g2-tier-cash:${opening.n}`);
  const tenantHouseholds = g2OpeningTenantHouseholds(opening, seed);
  const ownerByResident = new Map<string, CountyV2Enterprise>();
  for (const enterprise of opening.enterprises) ownerByResident.set(enterprise.ownerId, enterprise);
  const balances = new Map<string, number>();
  for (const resident of [...opening.residents].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
    const owner = ownerByResident.get(resident.id);
    const isTenant = tenantHouseholds.has(resident.householdId);
    let balance: number;
    if (resident.ageDays < 18 * 365) {
      balance = within(rng, 10_000, 60_000);
    } else if (owner !== undefined) {
      balance =
        owner.ownership === 'state-owned'
          ? within(rng, 1_200_000, 2_200_000)
          : within(rng, 1_500_000, 3_500_000);
    } else if (resident.retired || resident.ageDays >= 60 * 365) {
      balance = isTenant ? within(rng, 150_000, 350_000) : within(rng, 400_000, 1_200_000);
    } else if (isTenant || resident.job === null) {
      balance = within(rng, 60_000, 250_000);
    } else {
      balance = within(rng, 300_000, 900_000);
    }
    balances.set(resident.id, balance);
  }
  const residents = opening.residents.map((resident) => ({
    ...resident,
    balance: balances.get(resident.id) ?? resident.balance,
  }));
  const householdCash = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const foundingFacts: CountyV2FoundingFact[] = opening.foundingFacts.map((fact) =>
    fact.kind === 'resident-founded'
      ? {
          ...fact,
          detail: {
            ...fact.detail,
            balance: balances.get(fact.subject) ?? fact.detail['balance'],
          },
        }
      : fact,
  );
  const openingBalanceSheet = {
    ...opening.openingBalanceSheet,
    accounts: opening.openingBalanceSheet.accounts.map((account) =>
      account.sector === 'household'
        ? { ...account, cash: householdCash, deposits: Math.round(householdCash * 0.35) }
        : account,
    ),
  };
  return deepFreeze({
    ...opening,
    residents,
    foundingFacts,
    openingBalanceSheet,
  });
}
