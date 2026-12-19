/**
 * Opening tuning for the 150/300 county-g2 bands (owner request 2026-12-14: turn the opening into a
 * good opening).
 *
 * What the 2026-12-13 owner decision left out was the town's ordinary working life: `owners-only`
 * started every firm with its proprietor alone (one partnership hand elsewhere), so 49 of the 90
 * working-age adults in the 150 band had no job and the town's shops were one-person stalls with
 * no capital for a second hand. This module adjusts only opening facts, before any rule runs:
 *
 * - staffing: each private firm opens with the hands a small county business of its trade needs
 *   (`G2_PRIVATE_STAFFING_AT_150`, doubled in the 300 band), assigned deterministically from adults
 *   the opening leaves without work; state-owned power and water keep their opening setup;
 * - firm capital: working capital scaled with the band and with each firm's opening payroll
 *   (`HIRING_BUFFER_CENTS_PER_EMPLOYEE`), so a firm can pay its people and its first inputs;
 * - household deposits: balances by what a person is in town (proprietor, wage earner, elder,
 *   person without work, student) instead of one flat lottery for every adult, calibrated to the
 *   sample county's per-capita household deposits of about 3.5–5 万元 (`TOWN_SNAPSHOT_2024.md`;
 *   `snapshot-2024-calibration.md`: 新田 ~48,700 元 per resident), so the town has plain
 *   differences between poor and better-off households without extremes;
 * - homes: households are packed within each home's opening capacity (`g2HomeCapacity`): 20 beds
 *   per home in the 150 band and 40 in the 300 band, about 94% taken, so a lodger fits while a
 *   new household has reason to apply for land and build (the housing check, 2026-12-14).
 *
 * The 40-resident fishbowl is assembled by hand from roles and already carries its own working
 * households and three people without work; only its homes are packed to 6 beds each in
 * `fishbowl.ts`. No goods, recipes, prices, wages, rents, taxes or decisions change.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import { deepFreeze } from '../deepFreeze';
import { g2OpeningTenantHouseholds } from './tenure';
import {
  COUNTY_V2_ENTERPRISE_TEMPLATES,
  COUNTY_V2_RESIDENCE_LOCATIONS,
  countyV2BlockOf,
  countyV2OccupationWage,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2FoundingFact,
  type CountyV2Household,
  type CountyV2Opening,
  type CountyV2Resident,
} from '../countyTown2024V2';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

/**
 * Hands each private firm opens with in the 150 band (the 300 band doubles them with the town).
 * A small county shop keeps one helper; the mill, eateries, transport team, building trades and
 * the cooperative farm carry a few more. The state-owned substation and waterworks stay as founded.
 */
export const G2_PRIVATE_STAFFING_AT_150: Readonly<Record<string, number>> = deepFreeze({
  'farm-coop': 6,
  mill: 2,
  'noodle-shop': 2,
  restaurant: 2,
  grocery: 1,
  supermarket: 3,
  brickworks: 2,
  'cement-works': 2,
  carpentry: 2,
  tofu: 1,
  slaughter: 1,
  'oil-press': 1,
  transport: 3,
  textile: 2,
  garment: 2,
  hardware: 1,
  'repair-shop': 1,
  teahouse: 1,
  tavern: 1,
  inn: 1,
  gym: 1,
  barber: 1,
  vocational: 1,
});

/** Working capital carried per opening employee: roughly two to three weeks of a county hand's wage. */
export const HIRING_BUFFER_CENTS_PER_EMPLOYEE = 300_000;

/** Target share of working-age adults kept without a fixed opening job (10–15% range). */
export const G2_TARGET_UNEMPLOYED_ADULT_SHARE = 0.12;

/**
 * Beds in each residence at opening: 20 for the 150 band (8 homes, 160 beds, 94% taken) and 40
 * for 300 (320 beds, 94% taken); the 40 fishbowl gets 6 per home (48 beds, 83% taken). The
 * housing check (2026-12-14) found the old 40-bed county homes less than half full at 150, so no
 * household had a reason to apply for land or build; these leave each home a spare bed or two
 * for a lodger while keeping new couples and arrivals short of room.
 */
export function g2HomeCapacity(n: number): number {
  return Math.ceil((n * 20) / 150);
}

/** Repack households into the town's homes within each home's capacity. */
export function packG2Homes(
  households: readonly CountyV2Household[],
  capacities: ReadonlyMap<string, number>,
  homeOrder: readonly string[] = COUNTY_V2_RESIDENCE_LOCATIONS,
): Map<string, string> {
  const occupied = new Map<string, number>();
  const assignment = new Map<string, string>();
  const order = [...households].sort(
    (left, right) =>
      right.memberIds.length - left.memberIds.length ||
      left.householdId.localeCompare(right.householdId, 'en'),
  );
  for (const household of order) {
    const size = household.memberIds.length;
    let bestHome: string | undefined;
    let bestRoom = -1;
    for (const home of homeOrder) {
      const capacity = capacities.get(home) ?? 0;
      const room = capacity - (occupied.get(home) ?? 0);
      if (room < size) continue;
      if (room > bestRoom) {
        bestRoom = room;
        bestHome = home;
      }
    }
    if (bestHome === undefined) throw new Error(`county-g2-homes-full:${household.householdId}`);
    occupied.set(bestHome, (occupied.get(bestHome) ?? 0) + size);
    assignment.set(household.householdId, bestHome);
  }
  return assignment;
}

function shuffled<T>(items: readonly T[], rng: { nextFloat(): number }): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng.nextFloat() * (index + 1));
    [out[index], out[other]] = [out[other]!, out[index]!];
  }
  return out;
}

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
export function applyG2OpeningTierCash(opening: CountyV2Opening, seed: string): CountyV2Opening {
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

/** Attach the opening's private hands and working capital, then set household cash by station. */
export function withG2OpeningTune(opening: CountyV2Opening, seed: string): CountyV2Opening {
  const scale = opening.n / 150;
  const rng = createSeededRandom(`${seed}:g2-opening-tune:${opening.n}`);
  const templateOf = new Map(COUNTY_V2_ENTERPRISE_TEMPLATES.map((entry) => [entry.id, entry]));

  // Adults the opening leaves without work, in a seeded order so no id order carries the jobs.
  const pool = shuffled(
    opening.residents
      .filter(
        (resident) =>
          resident.lifeStage === 'adult' &&
          !resident.retired &&
          resident.job === null &&
          resident.employerId === null,
      )
      .map((resident) => resident.id),
    rng,
  );
  // Reserve ~12% of working-age adults unassigned so the opening retains real job-seeking pressure.
  const totalWorkingAdults = opening.residents.filter(
    (resident) => resident.lifeStage === 'adult' && !resident.retired,
  ).length;
  const reserveUnemployed = Math.round(totalWorkingAdults * G2_TARGET_UNEMPLOYED_ADULT_SHARE);
  const maxAssignable = Math.max(0, pool.length - reserveUnemployed);
  let cursor = 0;
  const assignments = new Map<string, { enterpriseId: string; occupationName: string }>();
  const addedContracts: CountyV2EmploymentContract[] = [];

  const staffedEnterprises = opening.enterprises.map((enterprise): CountyV2Enterprise => {
    const template = templateOf.get(enterprise.id);
    const target =
      template === undefined
        ? 0
        : Math.round((G2_PRIVATE_STAFFING_AT_150[enterprise.id] ?? 0) * scale);
    const existing = enterprise.employeeIds.length;
    const needed = Math.max(0, target - existing);
    const added: string[] = [];
    for (let slot = 0; slot < needed && cursor < maxAssignable; slot += 1) {
      const employeeId = pool[cursor]!;
      cursor += 1;
      added.push(employeeId);
      const index = existing + slot;
      const occupationName =
        template!.workerJobs[index % template!.workerJobs.length] ??
        template!.workerJobs[0] ??
        template!.ownerJob;
      assignments.set(employeeId, { enterpriseId: enterprise.id, occupationName });
      addedContracts.push({
        contractId: `ctv2-c-${enterprise.id}-${employeeId}`,
        employeeId,
        employerId: enterprise.id,
        employerKind: 'private',
        occupationName,
        industryTag: enterprise.industryTag,
        workplaceId: enterprise.placeId,
        dailyWage: countyV2OccupationWage(occupationName),
        weeklyHours: 40,
        shift: enterprise.id === 'noodle-shop' ? 'split' : 'day',
        termMs: 2 * YEAR_MS,
      });
    }
    const employeeIds = [...enterprise.employeeIds, ...added];
    const cash =
      enterprise.ownership === 'state-owned'
        ? enterprise.cash
        : Math.round(
            enterprise.cash * scale + employeeIds.length * HIRING_BUFFER_CENTS_PER_EMPLOYEE,
          );
    return { ...enterprise, employeeIds, cash };
  });
  const enterpriseById = new Map(
    staffedEnterprises.map((enterprise) => [enterprise.id, enterprise]),
  );
  const employmentContracts = [...opening.employmentContracts, ...addedContracts];
  const contractByEmployee = new Map(
    employmentContracts
      .filter(
        (contract) => contract.employerKind === 'private' || contract.employerKind === 'public',
      )
      .map((contract) => [contract.employeeId, contract]),
  );

  let residents = opening.residents.map((resident): CountyV2Resident => {
    const assignment = assignments.get(resident.id);
    if (assignment === undefined) return resident;
    return {
      ...resident,
      background: 'private wage or own account',
      job: assignment.occupationName,
      employerId: assignment.enterpriseId,
      employerKind: 'private',
      locationId: resident.residenceLocationId,
    };
  });

  // Homes packed within each residence's opening capacity; every home keeps a bed or two free.
  const capacities = new Map(
    COUNTY_V2_RESIDENCE_LOCATIONS.map((home) => [home, g2HomeCapacity(opening.n)]),
  );
  const homeOfHousehold = packG2Homes(opening.households, capacities);
  const households: CountyV2Household[] = opening.households.map((household) => ({
    ...household,
    residenceLocationId: homeOfHousehold.get(household.householdId)!,
  }));
  const householdById = new Map(households.map((household) => [household.householdId, household]));
  residents = residents.map((resident) => {
    const home = homeOfHousehold.get(resident.householdId)!;
    return {
      ...resident,
      residenceLocationId: home,
      locationId: resident.locationId === resident.residenceLocationId ? home : resident.locationId,
    };
  });

  // Colleagues at the same firm and neighbours in the repacked homes are opening relations too.
  const relationships = opening.relationships.filter((relation) => relation.kind !== 'neighbour');
  const existingColleague = new Set(
    relationships
      .filter((relation) => relation.kind === 'colleague')
      .map((relation) =>
        relation.fromId < relation.toId
          ? `${relation.fromId}|${relation.toId}`
          : `${relation.toId}|${relation.fromId}`,
      ),
  );
  for (const enterprise of staffedEnterprises) {
    const staff = [enterprise.ownerId, ...enterprise.employeeIds].sort((a, b) =>
      a.localeCompare(b, 'en'),
    );
    for (let left = 0; left < staff.length; left += 1)
      for (let right = left + 1; right < staff.length; right += 1) {
        const key = `${staff[left]}|${staff[right]}`;
        if (existingColleague.has(key)) continue;
        existingColleague.add(key);
        relationships.push({ fromId: staff[left]!, toId: staff[right]!, kind: 'colleague' });
      }
  }
  const byBlock = new Map<string, string[]>();
  for (const household of households) {
    const block = countyV2BlockOf(household.residenceLocationId);
    const list = byBlock.get(block) ?? [];
    for (const memberId of household.memberIds) if (list.length < 8) list.push(memberId);
    byBlock.set(block, list);
  }
  for (const members of byBlock.values())
    for (let left = 0; left < members.length; left += 1)
      for (let right = left + 1; right < members.length; right += 1)
        relationships.push({
          fromId: members[left]!,
          toId: members[right]!,
          kind: 'neighbour',
        });
  const related = new Map(residents.map((resident) => [resident.id, new Set<string>()]));
  for (const relation of relationships) {
    related.get(relation.fromId)?.add(relation.toId);
    related.get(relation.toId)?.add(relation.fromId);
  }
  residents = residents.map((resident) => ({
    ...resident,
    relatedIds: [...(related.get(resident.id) ?? [])].sort((a, b) => a.localeCompare(b, 'en')),
  }));

  // Household cash by three-tier county-town station (single source of truth for tenant households):
  // 1. Propertied owners / proprietors: 15,000–35,000 yuan, own home (0 rent).
  // 2. Ordinary homeowner wage earners: 3,000–9,000 yuan, own home (0 rent).
  // 3. Tenant adults / starting youth & job-seekers: 600–2,500 yuan, real monthly rent lease.
  // Minors keep pocket money (100–600 yuan); retired elders keep modest savings (4,000–12,000 own,
  // 1,500–3,500 tenant).
  const interimOpening: CountyV2Opening = {
    ...opening,
    households,
    residents,
    enterprises: staffedEnterprises,
    employmentContracts,
  };
  const tenantHouseholds = g2OpeningTenantHouseholds(interimOpening, seed);
  const ownerByResident = new Map<string, CountyV2Enterprise>();
  for (const enterprise of staffedEnterprises) ownerByResident.set(enterprise.ownerId, enterprise);
  const balances = new Map<string, number>();
  for (const resident of [...residents].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
    const owner = ownerByResident.get(resident.id);
    const isTenant = tenantHouseholds.has(resident.householdId);
    let balance: number;
    if (resident.ageDays < 18 * 365) {
      balance = within(rng, 10_000, 60_000);
    } else if (resident.retired || resident.ageDays >= 60 * 365) {
      balance = isTenant ? within(rng, 150_000, 350_000) : within(rng, 400_000, 1_200_000);
    } else if (owner !== undefined) {
      balance =
        owner.ownership === 'state-owned'
          ? within(rng, 1_200_000, 2_200_000)
          : within(rng, 1_500_000, 3_500_000);
    } else if (isTenant || resident.job === null) {
      balance = within(rng, 60_000, 250_000);
    } else {
      const dailyWage =
        contractByEmployee.get(resident.id)?.dailyWage ??
        countyV2OccupationWage(resident.job) ??
        12_000;
      void dailyWage;
      balance = within(rng, 300_000, 900_000);
    }
    balances.set(resident.id, balance);
  }
  // Keep every resident funded for the opening weeks without resetting the realistic starter tier.
  residents = residents.map((resident) => ({
    ...resident,
    balance: balances.get(resident.id) ?? resident.balance,
  }));

  const foundingFacts: CountyV2FoundingFact[] = opening.foundingFacts.map((fact) => {
    if (fact.kind === 'resident-founded') {
      const resident = residents.find((entry) => entry.id === fact.subject);
      if (resident === undefined) return fact;
      return {
        ...fact,
        detail: {
          ...fact.detail,
          displayName: resident.displayName,
          householdId: resident.householdId,
          ageDays: resident.ageDays,
          lifeStage: resident.lifeStage,
          job: resident.job,
          employerId: resident.employerId,
          balance: resident.balance,
        },
      };
    }
    if (fact.kind === 'enterprise-founded') {
      const enterprise = enterpriseById.get(fact.subject);
      if (enterprise === undefined) return fact;
      return {
        ...fact,
        detail: {
          ...fact.detail,
          employeeIds: enterprise.employeeIds,
          cash: enterprise.cash,
        },
      };
    }
    if (fact.kind === 'household-registered') {
      const household = householdById.get(fact.subject);
      if (household === undefined) return fact;
      return {
        ...fact,
        detail: { ...fact.detail, residenceLocationId: household.residenceLocationId },
      };
    }
    return fact;
  });
  if (addedContracts.length > 0) {
    const addedFacts: CountyV2FoundingFact[] = addedContracts.map((contract) => ({
      id: `ctv2-fact-contract-${contract.contractId}`,
      kind: 'employment-started',
      at: 0,
      subject: contract.employeeId,
      detail: {
        employerId: contract.employerId,
        employerKind: contract.employerKind,
        occupationName: contract.occupationName,
        dailyWage: contract.dailyWage,
      },
    }));
    let lastContract = -1;
    for (let index = 0; index < foundingFacts.length; index += 1) {
      if (foundingFacts[index]!.kind === 'employment-started') lastContract = index;
    }
    foundingFacts.splice(lastContract + 1, 0, ...addedFacts);
  }

  const householdCash = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const enterpriseCash = staffedEnterprises.reduce((sum, enterprise) => sum + enterprise.cash, 0);
  const openingBalanceSheet = {
    ...opening.openingBalanceSheet,
    accounts: opening.openingBalanceSheet.accounts.map((account) =>
      account.sector === 'household'
        ? { ...account, cash: householdCash, deposits: Math.round(householdCash * 0.35) }
        : account.sector === 'enterprise'
          ? { ...account, cash: enterpriseCash, deposits: Math.round(enterpriseCash * 0.2) }
          : account,
    ),
  };

  return deepFreeze({
    ...opening,
    households,
    residents,
    enterprises: staffedEnterprises,
    employmentContracts,
    relationships,
    foundingFacts,
    openingBalanceSheet,
  });
}
