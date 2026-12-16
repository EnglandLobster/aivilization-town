/**
 * Generation-2 opening timber farm (`owner authorization 2026-12-15`).
 *
 * The county-v2 opening had no timber firm even though the town map has a north-slope woodlot
 * (`county-woodlot`) and the labor table has `log-timber` (原木 output); lr30 imported 615,758 元 of
 * boards/logs and had no local timber producer. A small county's north-slope woodland is typically
 * contracted to a household/small private forest farm rather than a public utility, so this adds
 * one small private firm there: 1 proprietor + 1 hand, the `log-timber` line, a production parcel
 * and lease, ordinary opening inputs and a small log stock. It is only capacity: the owner decides
 * prices, buyers and quantities.
 *
 * Historical v2/v2b/v3 and the 40-resident fishbowl opening stay untouched.
 */
import {
  countyV2InventoryValue,
  countyV2OccupationWage,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2FoundingFact,
  type CountyV2LandParcel,
  type CountyV2LeaseTerms,
  type CountyV2Opening,
  type CountyV2Resident,
} from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_TIMBER_ENTERPRISE_ID = 'timber-farm';
export const COUNTY_G2_TIMBER_LOCATION = 'county-woodlot';
const YEAR_MS = 365 * 86_400_000;

/** Add the small private north-slope timber farm to a 150/300 county opening. */
export function withG2TimberOpening(opening: CountyV2Opening): CountyV2Opening {
  if (opening.n === 40) return opening;
  if (opening.enterprises.some((enterprise) => enterprise.id === COUNTY_G2_TIMBER_ENTERPRISE_ID))
    return opening;
  const available = opening.residents
    .filter(
      (resident) =>
        resident.lifeStage === 'adult' &&
        !resident.retired &&
        resident.id !== undefined &&
        resident.job === null &&
        resident.employerId === null,
    )
    .sort((left, right) => left.id.localeCompare(right.id, 'en'));
  const owner = available[0];
  if (owner === undefined) return opening;
  const hand = available[1];
  const staff = [owner, ...(hand === undefined ? [] : [hand])];
  const wage = countyV2OccupationWage('木工');
  const inventory: Readonly<Record<string, number>> = {
    原木: 10,
    柴油: 50,
    电: 200,
    运输服务: 500,
    工具: 4,
  };
  const inventoryValue = countyV2InventoryValue(inventory);
  const cash = 2_000_000;
  const fixedCapitalValue = 5_000_000;
  const monthlyRent = 120_000;
  const enterprise: CountyV2Enterprise = {
    id: COUNTY_G2_TIMBER_ENTERPRISE_ID,
    name: '北坡小林场',
    chain: 'building',
    industryTag: 'timber',
    form: 'sole',
    ownerId: owner.id,
    partnerIds: [],
    placeId: COUNTY_G2_TIMBER_LOCATION,
    employeeIds: hand === undefined ? [] : [hand.id],
    cash,
    fixedCapitalValue,
    monthlyRent,
    inventory,
    buildings: [],
    productionRecipeId: 'log-timber',
    ownership: 'private',
    note: '北坡小林场（私营家庭林场：北坡林地采伐原木；只开产能，卖给谁、卖多少由老板定）',
  };
  const staffIds = new Set(staff.map((resident) => resident.id));
  const residents: CountyV2Resident[] = opening.residents.map((resident) =>
    staffIds.has(resident.id)
      ? {
          ...resident,
          background: 'private wage or own account',
          job: '木工',
          employerId: COUNTY_G2_TIMBER_ENTERPRISE_ID,
          employerKind: 'private' as const,
          locationId:
            resident.id === owner.id ? COUNTY_G2_TIMBER_LOCATION : resident.residenceLocationId,
        }
      : resident,
  );
  const contracts: CountyV2EmploymentContract[] = staff.map((resident) => ({
    contractId: `ctv2-c-${COUNTY_G2_TIMBER_ENTERPRISE_ID}-${resident.id}`,
    employeeId: resident.id,
    employerId: COUNTY_G2_TIMBER_ENTERPRISE_ID,
    employerKind: 'private',
    occupationName: '木工',
    industryTag: 'timber',
    workplaceId: COUNTY_G2_TIMBER_LOCATION,
    dailyWage: wage,
    weeklyHours: 40,
    shift: 'day',
    termMs: 2 * YEAR_MS,
  }));
  const parcelId = `parcel-e-${COUNTY_G2_TIMBER_ENTERPRISE_ID}`;
  const parcel: CountyV2LandParcel = {
    version: 'land-tenure-v1',
    parcelId,
    owner: 'public',
    areaSqm: 6_000,
    use: 'production',
  };
  const lease: CountyV2LeaseTerms = {
    version: 'land-tenure-v1',
    leaseId: `lease-e-${COUNTY_G2_TIMBER_ENTERPRISE_ID}`,
    parcelId,
    lessorId: 'public',
    lesseeId: COUNTY_G2_TIMBER_ENTERPRISE_ID,
    use: 'production',
    from: 0,
    to: 10 * YEAR_MS,
    rentPerPeriod: monthlyRent,
    due: {
      version: 'due-schedule-v1',
      cadence: 'monthly',
      firstDueAt: 30 * 86_400_000,
      graceMs: 3 * 86_400_000,
    },
    transferable: true,
    subleaseAllowed: true,
  };
  const facts: CountyV2FoundingFact[] = [
    {
      id: `ctv2-fact-enterprise-${COUNTY_G2_TIMBER_ENTERPRISE_ID}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: COUNTY_G2_TIMBER_ENTERPRISE_ID,
      detail: {
        name: enterprise.name,
        chain: enterprise.chain,
        ownerId: enterprise.ownerId,
        employeeIds: enterprise.employeeIds,
        cash: enterprise.cash,
        inventoryValue,
        placeId: enterprise.placeId,
        ownership: 'private',
      },
    },
    ...contracts.map((contract) => ({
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
    })),
    {
      id: `ctv2-fact-lease-${lease.leaseId}`,
      kind: 'lease-signed',
      at: 0,
      subject: lease.lesseeId,
      detail: { parcelId: lease.parcelId, rentPerPeriod: lease.rentPerPeriod },
    },
  ];
  const openingBalanceSheet = {
    ...opening.openingBalanceSheet,
    accounts: opening.openingBalanceSheet.accounts.map((account) =>
      account.sector === 'enterprise'
        ? {
            ...account,
            cash: account.cash + cash,
            deposits: Math.round((account.cash + cash) * 0.2),
            inventoryValue: account.inventoryValue + inventoryValue,
            fixedCapitalValue: account.fixedCapitalValue + fixedCapitalValue,
          }
        : account,
    ),
  };
  return deepFreeze({
    ...opening,
    residents,
    enterprises: [...opening.enterprises, enterprise],
    employmentContracts: [...opening.employmentContracts, ...contracts],
    parcels: [...opening.parcels, parcel],
    leases: [...opening.leases, lease],
    foundingFacts: [...opening.foundingFacts, ...facts],
    openingBalanceSheet,
  });
}
