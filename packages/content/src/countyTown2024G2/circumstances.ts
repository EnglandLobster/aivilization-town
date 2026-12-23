/**
 * The fishbowl's opening circumstances (`opening-circumstances-v1`): the situation each household
 * is in when the town opens, written as facts. Debts and bills have a named creditor, an amount
 * and a due day; firms selling the same thing stand side by side; three people without work want
 * the one post the clinic is filling; two tradesmen want the same empty shopfront; and one old
 * account is still disputed, each side in their own words. Nothing says what anyone should do.
 *
 * Roles are the fishbowl's (`fishbowl.ts`); a seed moves the amounts by up to a fifth and the due
 * days by up to a day, so arms of an experiment differ in detail, not in kind.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type {
  OpeningCircumstancesTerms,
  OpeningObligationKind,
  OpeningTenancy,
} from '@aivilization/world';
import type { CountyOpening } from './base';
import { fishbowlDailyWage } from './fishbowl';
import { homeParcelOf } from './tenure';

const DAY_MS = 86_400_000;

type ObligationPlan = {
  readonly id: string;
  readonly kind: OpeningObligationKind;
  readonly debtor: string;
  readonly creditor: string;
  readonly principal: number;
  readonly rateBps: number;
  readonly dueDay: number;
  readonly label: string;
};

/** Who owes whom, by role (amounts in yuan, due on the morning of the given day). */
const OBLIGATIONS: readonly ObligationPlan[] = [
  {
    id: 'rent-h12',
    kind: 'rent-arrears',
    debtor: 'h12.single',
    creditor: 'h14.widow',
    principal: 60_000,
    rateBps: 0,
    dueDay: 2,
    label: '租住的屋子欠了两个月房租',
  },
  {
    id: 'tuition-h01',
    kind: 'school-fee',
    debtor: 'h01.father',
    creditor: 'h16.man',
    principal: 160_000,
    rateBps: 0,
    dueDay: 3,
    label: '女儿在职教中心电工班的学费',
  },
  {
    id: 'flour-h03',
    kind: 'trade-credit',
    debtor: 'h03.father',
    creditor: 'h01.father',
    principal: 240_000,
    rateBps: 0,
    dueDay: 4,
    label: '超市赊的面粉和大米货款',
  },
  {
    id: 'medicine-h04',
    kind: 'medicine',
    debtor: 'h04.father',
    creditor: 'h09.mother',
    principal: 42_000,
    rateBps: 0,
    dueDay: 5,
    label: '老母亲在小卖部赊的药钱',
  },
  {
    id: 'tofu-h11',
    kind: 'trade-credit',
    debtor: 'h11.mother',
    creditor: 'h04.father',
    principal: 90_000,
    rateBps: 0,
    dueDay: 5,
    label: '食堂赊的豆腐货款',
  },
  {
    id: 'medicine-h13',
    kind: 'medicine',
    debtor: 'h13.father',
    creditor: 'h09.mother',
    principal: 26_000,
    rateBps: 0,
    dueDay: 6,
    label: '老人在小卖部赊的降压药钱',
  },
  {
    id: 'wedding-h07',
    kind: 'private-loan',
    debtor: 'h07.husband',
    creditor: 'h03.father',
    principal: 300_000,
    rateBps: 1_800,
    dueDay: 7,
    label: '结婚时借的钱（年息一分八）',
  },
  {
    id: 'tools-h02',
    kind: 'family-loan',
    debtor: 'h02.father',
    creditor: 'h08.man',
    principal: 200_000,
    rateBps: 0,
    dueDay: 8,
    label: '上回置办木工工具借的钱',
  },
  {
    id: 'stock-h09',
    kind: 'private-loan',
    debtor: 'h09.mother',
    creditor: 'h16.man',
    principal: 400_000,
    rateBps: 1_200,
    dueDay: 9,
    label: '小卖部进货借的钱（年息一分二）',
  },
  {
    id: 'share-h15',
    kind: 'family-loan',
    debtor: 'h15.elder',
    creditor: 'h10.husband',
    principal: 500_000,
    rateBps: 0,
    dueDay: 10,
    label: '入伙面馆向父亲借的钱',
  },
];

const COMPETITIONS = [
  {
    id: 'cooked-food',
    kind: 'same-goods',
    roles: ['h13.father', 'h11.mother'],
    subject: '镇上卖面食和熟食的就这两家',
  },
  {
    id: 'daily-goods',
    kind: 'same-goods',
    roles: ['h09.mother', 'h03.father'],
    subject: '日用品、粮油和药品，镇上就这两家卖',
  },
  {
    id: 'clinic-nurse',
    kind: 'same-post',
    roles: ['h07.wife', 'h12.single', 'h15.younger'],
    subject: '镇卫生院在招的一个护士岗位',
    placeId: 'county-clinic',
    post: '护士',
  },
  {
    id: 'east-shopfront',
    kind: 'same-place',
    roles: ['h08.man', 'h02.father'],
    subject: '集市东头空出来的那间铺面',
    placeId: 'county-market',
  },
] as const;

const DISPUTES = [
  {
    id: 'canteen-tables',
    amount: 60_000,
    subject: '镇食堂的八张方桌',
    accounts: [
      { role: 'h02.father', says: '桌子年前就送到了，尾款 600 元一直没给' },
      { role: 'h11.mother', says: '当时讲好的价钱里就含了尾款，早结清了' },
    ],
  },
] as const;

/** Monthly earnings in the month before the town opened, by what the person did then. */
function referenceIncome(
  opening: CountyOpening,
  residentId: string,
  rng: { nextFloat(): number },
): number | undefined {
  const resident = opening.residents.find((entry) => entry.id === residentId)!;
  if (resident.lifeStage !== 'adult' && resident.lifeStage !== 'elder') return undefined;
  const jitter = 0.85 + rng.nextFloat() * 0.3;
  const contract = opening.employmentContracts.find((entry) => entry.employeeId === residentId);
  const round = (value: number) => Math.round((value * jitter) / 5_000) * 5_000;
  if (resident.retired) return round(110_000);
  if (contract === undefined) return round(90_000);
  const owns = opening.enterprises.some((enterprise) => enterprise.ownerId === residentId);
  return round(
    fishbowlDailyWage(contract.occupationName, contract.employerKind) * 26 * (owns ? 1.3 : 1),
  );
}

export function fishbowlCircumstances(
  opening: CountyOpening,
  idOfRole: Readonly<Record<string, string>>,
  seed: string,
): OpeningCircumstancesTerms {
  const rng = createSeededRandom(`county-town-2024-g2-n40:circumstances:${seed}`);
  const id = (role: string) => {
    const found = idOfRole[role];
    if (found === undefined) throw new Error(`fishbowl-unknown-role:${role}`);
    return found;
  };
  const obligations = OBLIGATIONS.map((plan) => {
    const scale = 0.8 + rng.nextFloat() * 0.4;
    const shift = Math.floor(rng.nextFloat() * 3) - 1;
    return {
      contractId: `g2-ob-${plan.id}`,
      kind: plan.kind,
      debtorId: id(plan.debtor),
      creditorId: id(plan.creditor),
      principal: Math.round((plan.principal * scale) / 1_000) * 1_000,
      interestRateBps: plan.rateBps,
      // Due at 09:00 of the day (the first morning is day 1).
      dueAt: (Math.max(1, plan.dueDay + shift) - 1) * DAY_MS + 9 * 3_600_000,
      label: plan.label,
    };
  });
  const adults = opening.residents.filter(
    (resident) => resident.lifeStage === 'adult' || resident.lifeStage === 'elder',
  );
  return {
    version: 'opening-circumstances-v1',
    obligations,
    competitions: COMPETITIONS.map((entry) => ({
      id: `g2-cp-${entry.id}`,
      kind: entry.kind,
      contenderIds: entry.roles.map(id),
      subject: entry.subject,
      ...('placeId' in entry ? { placeId: entry.placeId } : {}),
      ...('post' in entry ? { post: entry.post } : {}),
    })),
    referenceIncomes: adults.flatMap((resident) => {
      const income = referenceIncome(opening, resident.id, rng);
      return income === undefined ? [] : [{ residentId: resident.id, monthlyIncome: income }];
    }),
    disputes: DISPUTES.map((entry) => ({
      id: `g2-dp-${entry.id}`,
      amount: entry.amount,
      subject: entry.subject,
      accounts: entry.accounts.map((account) => ({
        residentId: id(account.role),
        says: account.says,
      })),
    })),
  };
}

/**
 * Who rents from whom at the opening, by role: the tenant lives in a home the landlord owns.
 * `arrears` names the opening obligation that is this tenancy's unpaid rent and how many months it
 * is, so the monthly rent is that debt's own measure (h12 owes h14 two months for her room).
 */
const TENANCIES = [
  {
    id: 'rent-h12',
    tenant: 'h12.single',
    landlord: 'h14.widow',
    arrears: { obligation: 'rent-h12', months: 2 },
    months: 6,
  },
] as const;

/** The fishbowl's tenancies (`opening-tenure-v1`), each matched to the rent its tenant owes. */
export function fishbowlTenancies(
  opening: CountyOpening,
  idOfRole: Readonly<Record<string, string>>,
  circumstances: OpeningCircumstancesTerms,
): readonly OpeningTenancy[] {
  return TENANCIES.map((plan) => {
    const tenantId = idOfRole[plan.tenant]!;
    const landlordId = idOfRole[plan.landlord]!;
    const household = opening.households.find((entry) => entry.memberIds.includes(tenantId))!;
    const arrears = circumstances.obligations.find(
      (entry) => entry.contractId === `g2-ob-${plan.arrears.obligation}`,
    );
    if (arrears === undefined || arrears.debtorId !== tenantId || arrears.creditorId !== landlordId)
      throw new Error(`fishbowl-tenancy-arrears-mismatch:${plan.id}`);
    // The next month's rent falls due a month after the arrears do.
    const firstDueAt = arrears.dueAt + 30 * DAY_MS;
    return {
      id: `g2-tn-${plan.id}`,
      landlordId,
      tenantId,
      parcelId: homeParcelOf(household.householdId),
      locationId: household.residenceLocationId,
      monthlyRent: Math.round(arrears.principal / plan.arrears.months),
      firstDueAt,
      until: firstDueAt + (plan.months - 1) * 30 * DAY_MS + DAY_MS,
      arrearsObligationId: arrears.contractId,
    };
  });
}
