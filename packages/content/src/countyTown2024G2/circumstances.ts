/**
 * The situation each household is in when a town opens (`opening-circumstances-v1`), written as
 * facts: who owes whom for what and when it is due, which shops sell the same thing, who is after
 * the same empty shop or post, and an old account that is still disputed, each side in their own
 * words. Nothing says what anyone should do.
 *
 * All of it is drawn from the opening itself, for every town its own: a firm owes the firm whose
 * goods it really stocks, a son his own father, a tenant the one whose house they live in. What a
 * town does not have cannot be said of it.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type {
  OpeningCircumstancesTerms,
  OpeningObligationKind,
  OpeningTenancy,
} from '@aivilization/world';
import { COUNTY_PROCESS_RECIPES, type CountyOpening, type CountyV2Enterprise } from './base';
import { shuffled } from './households';
import { townPlaceNames, type TownId } from './townMap';

const DAY_MS = 86_400_000;
const NINE = 9 * 3_600_000;

type Random = { nextFloat(): number };
type Debt = {
  readonly kind: OpeningObligationKind;
  readonly debtor: string;
  readonly creditor: string;
  readonly cents: number;
  readonly rateBps?: number;
  readonly label: string;
};

/** What a firm makes. */
const madeBy = (firm: CountyV2Enterprise): readonly string[] =>
  Object.keys(
    COUNTY_PROCESS_RECIPES.recipes.find(({ id }) => id === firm.productionRecipeId)?.outputs ?? {},
  );
/** Firms that sell over a counter what others make, too. */
const COUNTERS = /^(grocery|supermarket)$/u;
const EATERIES = /^(noodle-shop|restaurant)$/u;

export type OpeningSituation = {
  readonly circumstances: OpeningCircumstancesTerms;
  /** The tenancies, with the arrears that are among the debts. */
  readonly tenancies: readonly OpeningTenancy[];
};

export function openingSituation(input: {
  readonly town: TownId;
  readonly opening: CountyOpening;
  readonly tenancies: readonly OpeningTenancy[];
  readonly seed: string;
  /** Public posts nobody holds yet. */
  readonly vacancies?: Readonly<Record<string, { readonly placeId: string }>>;
}): OpeningSituation {
  const { town, opening, seed, vacancies = {} } = input;
  const rng: Random = createSeededRandom(
    `opening-situation:${town.endowment}:${town.idPrefix}:${seed}`,
  );
  const placeName = townPlaceNames(town, opening);
  const people = new Map(opening.residents.map((one) => [one.id, one]));
  const nameOf = (id: string) => people.get(id)!.displayName;
  const homeOf = new Map(
    opening.households.flatMap((one) => one.memberIds.map((id) => [id, one.householdId] as const)),
  );
  const firms = opening.enterprises.filter((firm) => firm.ownership !== 'state-owned');
  const firm = (test: RegExp) => firms.find(({ id }) => test.test(id));
  const apart = (a: string, b: string) => homeOf.get(a) !== homeOf.get(b);
  const adults = opening.residents.filter(
    ({ lifeStage }) => lifeStage === 'adult' || lifeStage === 'elder',
  );
  const yuan = (from: number, to: number) =>
    Math.round((from + rng.nextFloat() * (to - from)) / 10) * 1_000;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng.nextFloat() * list.length)]!;

  // One firm took another's goods and has not paid yet.
  const supplies = shuffled(
    firms.flatMap((seller) =>
      madeBy(seller).flatMap((good) =>
        firms
          .filter(
            (buyer) =>
              buyer !== seller &&
              (buyer.inventory[good] ?? 0) > 0 &&
              !madeBy(buyer).includes(good) &&
              apart(buyer.ownerId, seller.ownerId),
          )
          .map((buyer) => ({ seller, buyer, good })),
      ),
    ),
    rng,
  );
  const tradeDebts = supplies.map(
    ({ seller, buyer, good }): Debt => ({
      kind: 'trade-credit',
      debtor: buyer.ownerId,
      creditor: seller.ownerId,
      cents: yuan(800, 2_600),
      label: `${buyer.name}赊的${good}货款`,
    }),
  );
  // Medicine for somebody old, on the slate at the shop that has it.
  const chemist = firms.find((one) => COUNTERS.test(one.id) && (one.inventory['药品'] ?? 0) > 0);
  const medicines =
    chemist === undefined
      ? []
      : opening.residents
          .filter(({ retired }) => retired)
          .flatMap((elder): Debt[] => {
            const child = opening.relationships
              .filter(({ kind, fromId }) => kind === 'parent' && fromId === elder.id)
              .map(({ toId }) => people.get(toId)!)
              .find((one) => one.lifeStage === 'adult');
            const payer = child?.id ?? elder.id;
            return payer === chemist.ownerId || !apart(payer, chemist.ownerId)
              ? []
              : [
                  {
                    kind: 'medicine',
                    debtor: payer,
                    creditor: chemist.ownerId,
                    cents: yuan(200, 450),
                    label: `${payer === elder.id ? '自己' : `给${nameOf(elder.id)}`}在${chemist.name}赊药的钱`,
                  },
                ];
          });
  // Lent by the old people to a son or daughter who has a home of their own.
  const familyLoans = opening.relationships.flatMap(({ kind, fromId, toId }): Debt[] => {
    const [parent, child] = [people.get(fromId)!, people.get(toId)!];
    if (kind !== 'parent' || child.lifeStage !== 'adult' || !apart(fromId, toId)) return [];
    const own = firms.find(({ ownerId }) => ownerId === toId);
    return [
      {
        kind: 'family-loan',
        debtor: toId,
        creditor: fromId,
        cents: yuan(3_000, 6_000),
        label: `${own === undefined ? pick(['看病', '修房', '置办家具']) : `${own.name}开张`}向${
          parent.gender === 'female' ? '母亲' : '父亲'
        }借的钱`,
      },
    ];
  });
  // Lent at interest, or for nothing, by somebody who had it to somebody who needed it.
  const savers = shuffled(
    adults.filter(({ retired, id }) => retired || firms.some(({ ownerId }) => ownerId === id)),
    rng,
  );
  const lenderFor = (id: string) => savers.find((one) => one.id !== id && apart(one.id, id))?.id;
  const wed = opening.households.flatMap(({ partnerIds = [] }) =>
    partnerIds.filter((id) => people.get(id)!.ageDays < 33 * 365).slice(0, 1),
  );
  const borrowers = [
    ...shuffled(firms, rng).map(({ ownerId, name }) => ({ id: ownerId, why: `${name}进货借的钱` })),
    ...wed.map((id) => ({ id, why: '结婚时借的钱' })),
    ...adults
      .filter(({ job, retired }) => job === null && !retired)
      .map(({ id }) => ({ id, why: pick(['找活路上借的盘缠', '看病借的钱', '过日子借的钱']) })),
  ];
  const loans = shuffled(borrowers, rng).flatMap(({ id, why }): Debt[] => {
    const creditor = lenderFor(id);
    if (creditor === undefined) return [];
    const rateBps = pick([0, 0, 1_200, 1_800]);
    const said = rateBps === 0 ? '' : `（年息一分${rateBps === 1_200 ? '二' : '八'}）`;
    return [
      {
        kind: 'private-loan',
        debtor: id,
        creditor,
        cents: yuan(2_000, 4_500),
        rateBps,
        label: why + said,
      },
    ];
  });
  const school = firm(/^vocational$/u);
  const fees =
    school === undefined
      ? []
      : shuffled(adults, rng)
          .filter(({ id, retired }) => !retired && apart(id, school.ownerId))
          .map(
            ({ id }): Debt => ({
              kind: 'school-fee',
              debtor: id,
              creditor: school.ownerId,
              cents: yuan(1_000, 2_000),
              label: `在${school.name}上课的学费`,
            }),
          );
  // A tenant behind with the rent of the very house they live in.
  const behind = shuffled(input.tenancies, rng)
    // Those without work first.
    .sort(
      (a, b) =>
        Number(people.get(a.tenantId)!.job !== null) - Number(people.get(b.tenantId)!.job !== null),
    )
    .slice(0, Math.max(1, Math.round(opening.n / 80)));
  const months = 2;

  const wanted = Math.round(opening.n / 5);
  const debts: Debt[] = [];
  const owing = new Set(behind.map(({ tenantId }) => tenantId));
  const add = (list: readonly Debt[], share: number) => {
    let left = Math.max(1, Math.round(wanted * share));
    for (const debt of list) {
      if (left === 0) return;
      if (owing.has(debt.debtor)) continue;
      owing.add(debt.debtor);
      debts.push(debt);
      left -= 1;
    }
  };
  add(fees, 0.1);
  add(tradeDebts, 0.35);
  add(shuffled(medicines, rng), 0.2);
  add(shuffled(familyLoans, rng), 0.15);
  add(loans, 0.3);
  const dueOn = (index: number, of: number) =>
    // From the second morning to the tenth.
    (1 + Math.round((index * 8) / Math.max(1, of - 1))) * DAY_MS + NINE;
  const order = shuffled([...debts.keys()], rng);
  const rents = behind.map((tenancy, index) => ({
    contractId: `ob-${tenancy.id}`,
    kind: 'rent-arrears' as const,
    debtorId: tenancy.tenantId,
    creditorId: tenancy.landlordId,
    principal: tenancy.monthlyRent * months,
    interestRateBps: 0,
    dueAt: (1 + index) * DAY_MS + NINE,
    label: '租住的屋子欠了两个月房租',
  }));
  const obligations = [
    ...rents,
    ...debts.map(({ kind, debtor, creditor, cents, rateBps = 0, label }, index) => ({
      contractId: `${town.idPrefix}ob-${index + 1}`,
      kind,
      debtorId: debtor,
      creditorId: creditor,
      principal: cents,
      interestRateBps: rateBps,
      dueAt: dueOn(order[index]!, debts.length),
      label,
    })),
  ];
  const arrears = new Map(rents.map((rent, index) => [behind[index]!.id, rent]));
  const tenancies = input.tenancies.map((tenancy) => {
    const owed = arrears.get(tenancy.id);
    // The next month's rent falls due a month after the arrears do.
    if (owed === undefined) return tenancy;
    const firstDueAt = owed.dueAt + 30 * DAY_MS;
    return {
      ...tenancy,
      firstDueAt,
      until: tenancy.until + firstDueAt - tenancy.firstDueAt,
      arrearsObligationId: owed.contractId,
    };
  });

  const rivals = [COUNTERS, EATERIES].flatMap((kind) => {
    const both = firms.filter(({ id }) => kind.test(id));
    const [a, b] = both;
    if (a === undefined || b === undefined || a.ownerId === b.ownerId) return [];
    const same = Object.keys(a.inventory).filter((good) => (b.inventory[good] ?? 0) > 0);
    return [
      {
        kind: 'same-goods' as const,
        contenderIds: [a.ownerId, b.ownerId],
        subject:
          kind === COUNTERS
            ? `${same.join('、')}，${a.name}和${b.name}都卖`
            : `现做的吃食，${both.map((one) => `${one.name}做${madeBy(one).join('、')}`).join('，')}`,
      },
    ];
  });
  const seekers = shuffled(
    adults.filter(({ job, retired }) => job === null && !retired),
    rng,
  ).map(({ id }) => id);
  const posts = Object.entries(vacancies).flatMap(([post, { placeId }]) =>
    seekers.length < 2
      ? []
      : [
          {
            kind: 'same-post' as const,
            contenderIds: seekers.slice(0, 3),
            subject: `${placeName(placeId)}在招的${post}`,
            placeId,
            post,
          },
        ],
  );
  const shop = 'county-shop-1';
  const hopefuls = [
    ...new Set([...seekers.slice(-1), ...shuffled(firms, rng).map((one) => one.ownerId)]),
  ];
  const places =
    hopefuls.length < 2
      ? []
      : [
          {
            kind: 'same-place' as const,
            contenderIds: hopefuls.slice(0, 2),
            subject: `${placeName(shop)}（${shop}），空着，镇上在招租`,
            placeId: shop,
          },
        ];

  // An account one side calls settled: between two firms that do deal with each other.
  const quarrels = supplies
    .filter(
      ({ seller, buyer }) =>
        !debts.some((one) => one.debtor === buyer.ownerId && one.creditor === seller.ownerId),
    )
    .slice(0, Math.max(1, Math.round(opening.n / 100)))
    .map(({ seller, buyer, good }) => {
      const amount = yuan(400, 900);
      const [says, answers] = pick([
        [`货年前就送到了，尾款 ${amount / 100} 元一直没给`, '当时讲好的价钱里就含了尾款，早结清了'],
        [`那批${good}一两不少，还差 ${amount / 100} 元`, `送来的${good}有一成是坏的，扣掉就两清了`],
        [
          `说好月底付，到现在还欠 ${amount / 100} 元`,
          `钱当面点给送货的人了，一共 ${amount / 100} 元`,
        ],
      ] as const);
      return {
        amount,
        subject: `${buyer.name}向${seller.name}买${good}的尾款`,
        accounts: [
          { residentId: seller.ownerId, says },
          { residentId: buyer.ownerId, says: answers },
        ],
      };
    });

  return {
    tenancies,
    circumstances: {
      version: 'opening-circumstances-v1',
      obligations,
      competitions: [...rivals, ...posts, ...places].map((one, index) => ({
        id: `${town.idPrefix}cp-${index + 1}`,
        ...one,
      })),
      referenceIncomes: adults.map(({ id }) => ({
        residentId: id,
        monthlyIncome: earnedLastMonth(opening, id, rng),
      })),
      disputes: quarrels.map((one, index) => ({ id: `${town.idPrefix}dp-${index + 1}`, ...one })),
    },
  };
}

/** What somebody earned in the month before the town opened, by what they did then. */
function earnedLastMonth(opening: CountyOpening, residentId: string, rng: Random): number {
  const resident = opening.residents.find((entry) => entry.id === residentId)!;
  const round = (value: number) =>
    Math.round((value * (0.85 + rng.nextFloat() * 0.3)) / 5_000) * 5_000;
  if (resident.retired) return round(110_000);
  const contract = opening.employmentContracts.find((entry) => entry.employeeId === residentId);
  if (contract === undefined) return round(90_000);
  const owns = opening.enterprises.some((enterprise) => enterprise.ownerId === residentId);
  return round(contract.dailyWage * 26 * (owns ? 1.3 : 1));
}
