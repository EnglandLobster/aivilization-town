/**
 * The fishbowl's opening circumstances (`opening-circumstances-v1`): the situation each household
 * is in when the town opens, written as facts. Debts and bills have a named creditor, an amount
 * and a due day; firms selling the same thing stand side by side; three people without work want
 * the one post the clinic is filling; two tradesmen want the same empty shopfront; and one old
 * account is still disputed, each side in their own words. Nothing says what anyone should do.
 *
 * People, firms, places, goods and posts are written as references and read out under their
 * registered names (`Registered`): what the opening does not have cannot be said, and a town whose
 * circumstances name such a thing is not founded.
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
import { COUNTY_PLACES, type CountyOpening } from './base';
import { FISHBOWL_PUBLIC_OPENINGS, fishbowlDailyWage } from './fishbowl';
import { homeParcelOf } from './tenure';

const DAY_MS = 86_400_000;

/** What the opening has, by reference: each answers with the registered name or refuses. */
type Registered = {
  /** A resident, by role. */
  readonly person: (role: string) => string;
  readonly firm: (id: string) => string;
  /** A good the firm opens with or makes. */
  readonly goodOf: (firmId: string, good: string) => string;
  /** The goods both firms open with, for sale over a counter. */
  readonly goodsOfBoth: (a: string, b: string) => string;
};

type ObligationPlan = {
  readonly id: string;
  readonly kind: OpeningObligationKind;
  readonly debtor: string;
  readonly creditor: string;
  readonly principal: number;
  readonly rateBps: number;
  readonly dueDay: number;
  readonly label: (of: Registered) => string;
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
    label: () => '租住的屋子欠了两个月房租',
  },
  {
    id: 'tuition-h01',
    kind: 'school-fee',
    debtor: 'h01.father',
    creditor: 'h16.man',
    principal: 160_000,
    rateBps: 0,
    dueDay: 3,
    label: (of) => `女儿${of.person('h01.daughter')}在${of.firm('vocational')}上课的学费`,
  },
  {
    id: 'flour-h03',
    kind: 'trade-credit',
    debtor: 'h03.father',
    creditor: 'h01.father',
    principal: 240_000,
    rateBps: 0,
    dueDay: 4,
    label: (of) =>
      `${of.firm('supermarket')}赊的${of.goodOf('mill', '面粉')}和${of.goodOf('mill', '大米')}货款`,
  },
  {
    id: 'medicine-h04',
    kind: 'medicine',
    debtor: 'h04.father',
    creditor: 'h09.mother',
    principal: 42_000,
    rateBps: 0,
    dueDay: 5,
    label: (of) =>
      `母亲${of.person('h04.grandmother')}在${of.firm('grocery')}赊${of.goodOf('grocery', '药品')}的钱`,
  },
  {
    id: 'tofu-h11',
    kind: 'trade-credit',
    debtor: 'h11.mother',
    creditor: 'h04.father',
    principal: 90_000,
    rateBps: 0,
    dueDay: 5,
    label: (of) => `${of.firm('restaurant')}赊的${of.goodOf('tofu', '豆腐')}货款`,
  },
  {
    id: 'medicine-h13',
    kind: 'medicine',
    debtor: 'h13.father',
    creditor: 'h09.mother',
    principal: 26_000,
    rateBps: 0,
    dueDay: 6,
    label: (of) =>
      `母亲${of.person('h13.grandmother')}在${of.firm('grocery')}赊${of.goodOf('grocery', '药品')}的钱`,
  },
  {
    id: 'wedding-h07',
    kind: 'private-loan',
    debtor: 'h07.husband',
    creditor: 'h03.father',
    principal: 300_000,
    rateBps: 1_800,
    dueDay: 7,
    label: () => '结婚时借的钱（年息一分八）',
  },
  {
    id: 'tools-h02',
    kind: 'private-loan',
    debtor: 'h02.father',
    creditor: 'h08.man',
    principal: 200_000,
    rateBps: 0,
    dueDay: 8,
    label: (of) => `${of.firm('carpentry')}上回置办${of.goodOf('carpentry', '工具')}借的钱`,
  },
  {
    id: 'stock-h09',
    kind: 'private-loan',
    debtor: 'h09.mother',
    creditor: 'h16.man',
    principal: 400_000,
    rateBps: 1_200,
    dueDay: 9,
    label: (of) => `${of.firm('grocery')}进货借的钱（年息一分二）`,
  },
  {
    id: 'share-h15',
    kind: 'family-loan',
    debtor: 'h15.elder',
    creditor: 'h10.husband',
    principal: 500_000,
    rateBps: 0,
    dueDay: 10,
    label: (of) => `入伙${of.firm('noodle-shop')}向父亲借的钱`,
  },
];

type CompetitionPlan = {
  readonly id: string;
  readonly roles: readonly string[];
} & (
  | { readonly kind: 'same-goods'; readonly subject: (of: Registered) => string }
  /** After the one shop the town has empty there. */
  | { readonly kind: 'same-place'; readonly placeId: string }
  | { readonly kind: 'same-post'; readonly placeId: string; readonly post: string }
);

const COMPETITIONS: readonly CompetitionPlan[] = [
  {
    id: 'cooked-food',
    kind: 'same-goods',
    roles: ['h13.father', 'h11.mother'],
    subject: (of) =>
      `现做的吃食，${of.firm('noodle-shop')}做${of.goodOf('noodle-shop', '一碗面')}，${of.firm('restaurant')}做${of.goodOf('restaurant', '熟食')}`,
  },
  {
    id: 'daily-goods',
    kind: 'same-goods',
    roles: ['h09.mother', 'h03.father'],
    subject: (of) =>
      `${of.goodsOfBoth('grocery', 'supermarket')}，${of.firm('grocery')}和${of.firm('supermarket')}都卖`,
  },
  {
    id: 'clinic-nurse',
    kind: 'same-post',
    roles: ['h07.wife', 'h12.single', 'h15.younger'],
    placeId: 'county-clinic',
    post: '护士',
  },
  {
    id: 'hardware-shopfront',
    kind: 'same-place',
    roles: ['h08.man', 'h02.father'],
    placeId: 'county-hardware',
  },
];

const DISPUTES = [
  {
    id: 'canteen-furniture',
    amount: 60_000,
    seller: { role: 'h02.father', firm: 'carpentry' },
    buyer: { role: 'h11.mother', firm: 'restaurant' },
    good: '家具',
  },
] as const;

function registered(
  opening: CountyOpening,
  idOfRole: Readonly<Record<string, string>>,
): Registered & {
  readonly id: (role: string) => string;
  readonly emptyShop: (placeId: string) => string;
  readonly vacantPost: (placeId: string, post: string) => string;
} {
  const absent = (what: string): never => {
    throw new Error(`fishbowl-circumstance-names-nothing:${what}`);
  };
  const id = (role: string) => idOfRole[role] ?? absent(role);
  const firmOf = (firmId: string) =>
    opening.enterprises.find((one) => one.id === firmId) ?? absent(firmId);
  const placeName = (placeId: string) =>
    COUNTY_PLACES.find((one) => one.locationId === placeId)?.name ?? absent(placeId);
  return {
    id,
    person: (role) =>
      opening.residents.find((one) => one.id === id(role))?.displayName ?? absent(role),
    firm: (firmId) => firmOf(firmId).name,
    goodOf: (firmId, good) =>
      (firmOf(firmId).inventory[good] ?? 0) > 0 ? good : absent(`${firmId}:${good}`),
    goodsOfBoth: (a, b) => {
      const goods = Object.keys(firmOf(a).inventory).filter(
        (good) => (firmOf(b).inventory[good] ?? 0) > 0,
      );
      return goods.length === 0 ? absent(`${a}+${b}`) : goods.join('、');
    },
    emptyShop: (placeId) =>
      opening.enterprises.some((one) => one.placeId === placeId)
        ? absent(placeId)
        : placeName(placeId),
    vacantPost: (placeId, post) =>
      (FISHBOWL_PUBLIC_OPENINGS[post] ?? 0) > 0 &&
      opening.publicEmployers.some((one) => one.placeId === placeId)
        ? `${placeName(placeId)}在招的${post}`
        : absent(`${placeId}:${post}`),
  };
}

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
  const of = registered(opening, idOfRole);
  const { id } = of;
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
      label: plan.label(of),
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
      subject:
        entry.kind === 'same-goods'
          ? entry.subject(of)
          : entry.kind === 'same-place'
            ? `${of.emptyShop(entry.placeId)}（${entry.placeId}）的空铺面，镇上在招租`
            : of.vacantPost(entry.placeId, entry.post),
      ...('placeId' in entry ? { placeId: entry.placeId } : {}),
      ...('post' in entry ? { post: entry.post } : {}),
    })),
    referenceIncomes: adults.flatMap((resident) => {
      const income = referenceIncome(opening, resident.id, rng);
      return income === undefined ? [] : [{ residentId: resident.id, monthlyIncome: income }];
    }),
    disputes: DISPUTES.map(({ id: disputeId, amount, seller, buyer, good }) => ({
      id: `g2-dp-${disputeId}`,
      amount,
      subject: `${of.firm(buyer.firm)}向${of.firm(seller.firm)}买${of.goodOf(seller.firm, good)}的尾款`,
      accounts: [
        {
          residentId: id(seller.role),
          says: `货年前就送到了，尾款 ${amount / 100} 元一直没给`,
        },
        { residentId: id(buyer.role), says: '当时讲好的价钱里就含了尾款，早结清了' },
      ],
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
