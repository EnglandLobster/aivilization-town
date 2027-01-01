/**
 * What people of the month-1 run put wrong at a price, done again by people of the rehearsal: a
 * card asked for by the number of the single visit beside it, a shop of the town's asked for of
 * somebody else, a debt paid by handing over the money, a dish called by the name of what the shops
 * sell. Each says it wrong first (`atFirst`), and is held to what they meant like any other slip.
 */
import {
  canMessage,
  cardOfferId,
  householdVoting,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { commerceFreedomStateOf, shopRentCents, vacantShopfronts } from '@aivilization/world';
import { isAdultHere, isAt, obligationOf, offer, SETTLED, type Deal } from './dealers';

type State = OpenSocietyRuntime['state'];
type Firm = State['world']['enterprises'][string];

/** What goes into the dish: a handful of what the family has at home. */
const GRAIN = '大米';
/** More than a month in any flat here. */
const FOR_A_SHOP_YUAN = 1_500;

export function mistakesOf(runtime: OpenSocietyRuntime): readonly Deal[] {
  const { state, manifest, townDefinition } = runtime;
  const { agents, enterprises } = state.world;
  const firms = Object.values(enterprises);
  const plain = Object.keys(agents)
    .sort()
    .filter((id) => isAdultHere(state, id))
    .filter((id) => !firms.some((one) => String(one.ownerAgentId) === id))
    // The others have their parts already (`dealsOf`, `builders.ts`).
    .slice(0, -6);
  const taken = new Set<string>();
  const one = (fits: (id: string) => boolean): string | undefined => {
    const found = plain.find((id) => agents[id]!.job !== null && !taken.has(id) && fits(id));
    if (found !== undefined) taken.add(found);
    return found;
  };
  const voterOf = householdVoting(state, manifest).voterOf;
  const cook = one((id) => (agents[id]!.inventory[GRAIN] ?? 0) >= 1);
  const citizen = one((id) => ![undefined, id].includes(voterOf(id)));
  const borrower = one(() => true);
  const lender =
    borrower === undefined
      ? undefined
      : one((id) => canMessage(state, borrower, id) && agents[id]!.balance >= 10_000);
  const customer = one(() => true);
  // Whoever has most of them: they offer what a flat of the developers' would cost too.
  const [tenant] = plain
    .filter((id) => agents[id]!.balance >= FOR_A_SHOP_YUAN * 100)
    .sort((a, b) => agents[b]!.balance - agents[a]!.balance);
  const [, empty] = vacantShopfronts(state.world, townDefinition.w1?.land.shopfronts ?? []);
  const shop = firms.find(
    (firm) =>
      firm.status === 'active' &&
      firm.placeId !== undefined &&
      isAdultHere(state, String(firm.ownerAgentId)) &&
      Object.values(firm.inventory).some((held) => held >= 10),
  );
  return [
    ...(customer === undefined || shop === undefined ? [] : [cardSold(shop, customer)]),
    ...(borrower === undefined || lender === undefined ? [] : [paidBack(borrower, lender)]),
    ...(citizen === undefined ? [] : [putForward(citizen)]),
    ...(cook === undefined ? [] : [cooked(cook)]),
    ...(tenant === undefined || empty === undefined
      ? []
      : [
          rented(
            tenant,
            empty.placeId,
            Math.max(FOR_A_SHOP_YUAN, shopRentCents(state.world, empty) / 100),
          ),
        ]),
  ];
}

/** A shop sells a visit by itself and as a card of so many; somebody takes the card and uses it once. */
function cardSold(shop: Firm, customer: string): Deal {
  const keeper = String(shop.ownerAgentId);
  const [commodity = ''] = Object.entries(shop.inventory).sort(([, a], [, b]) => b - a)[0] ?? [];
  const sold = (state: State) => commerceFreedomStateOf(state.world);
  const offered = (state: State) =>
    Object.values(sold(state)?.bundles.bundles ?? {}).find(
      ({ bundleId, sellerId }) =>
        sellerId === keeper && sold(state)?.cardOffers[bundleId] !== undefined,
    );
  const card = (state: State) =>
    Object.values(sold(state)?.bundles.cards ?? {}).find(({ buyerId }) => buyerId === customer);
  const buys = (item_or_offer_id: string) => ({ name: 'market_buy', args: { item_or_offer_id } });
  return {
    ...SETTLED,
    name: '次卡：单次和次卡一起卖，客人先报错成单次的编号，再买到次卡、用一次',
    steps: [
      {
        who: keeper,
        brings: '单次和次卡挂出来了',
        reached: (now) => offered(now) !== undefined,
        call: () => ({
          name: 'market_sell',
          args: {
            action: 'list',
            as_enterprise_id: shop.enterpriseId,
            bundle_items: [{ commodity, quantity: 1 }],
            service_text: '到店坐坐，带走一份',
            unit_price_yuan: 2,
            card_uses: 5,
            card_price_yuan: 8,
          },
        }),
      },
      {
        who: customer,
        brings: '次卡到手',
        reached: (now) => card(now) !== undefined,
        call: (now) => buys(cardOfferId(offered(now)!.bundleId)),
        atFirst: (now) => ({
          call: buys(offered(now)!.bundleId),
          way: 'other-name',
          about: 'item_or_offer_id',
        }),
      },
      {
        who: customer,
        brings: '用掉一次',
        reached: (now) => (card(now)?.remainingUses ?? 5) < 5,
        call: (now) =>
          isAt(now, customer, shop.placeId)
            ? { name: 'fulfill_order', args: { action: 'use_card', order_id: card(now)?.cardId } }
            : { name: 'go_to', args: { destination: shop.placeId } },
      },
    ],
  };
}

/** A friend lends them some money, and they hand it back before the day. */
function paidBack(borrower: string, lender: string): Deal {
  const debt = (state: State) => obligationOf(state, borrower, 'loan', '2');
  return {
    ...SETTLED,
    name: '借钱提前还：先只把钱打给债主，再说清还的是哪一笔，债就清了',
    steps: [
      ...offer(borrower, lender, 'borrow', {
        text: '先借我三十块应个急，明天一早还你。',
        amount_yuan: 30,
        repay_yuan: 31,
        due_time: '12 小时后',
      }),
      {
        who: borrower,
        brings: '钱还了，债清了',
        reached: (now) => debt(now)?.status === 'fulfilled',
        call: (now) => ({
          name: 'respond_agreement',
          args: { ref_id: debt(now)?.id, answer: 'pay' },
        }),
        atFirst: () => ({
          call: { name: 'transfer_pay', args: { to_account: lender, amount_yuan: 31 } },
          way: 'other-tool',
          about: 'ref_id',
        }),
      },
    ],
  };
}

/** Somebody who does not cast their household's vote has something to propose all the same. */
function putForward(citizen: string): Deal {
  const text = '摊位费高了，小本生意摆不起，降一点。';
  return {
    ...SETTLED,
    name: '家里不管投票的人提议案，议案在他自己名下',
    steps: [
      {
        who: citizen,
        brings: '议案提出来了',
        reached: (now) =>
          Object.values(now.world.publicGovernance?.authority.proposals ?? {}).some(
            (one) => one.authorId === citizen && one.text.includes(text),
          ),
        call: () => ({
          name: 'civic_governance',
          args: {
            action: 'propose_bill',
            policy_key: 'market.stall_fee',
            policy_value: '3',
            text,
          },
        }),
      },
    ],
  };
}

/** Somebody cooks something of their own, and first calls it by the name of what the shops sell. */
function cooked(cook: string): Deal {
  const tries = (recipe_name: string) => ({
    name: 'cook_or_craft',
    args: {
      action: 'try',
      recipe_name,
      method: 'heat',
      materials: [{ commodity: GRAIN, quantity: 1 }],
    },
  });
  return {
    ...SETTLED,
    name: '自己做的饭：先叫了店里卖的货的名字，再另起名字',
    steps: [
      {
        who: cook,
        brings: '在自己家',
        reached: (now) => isAt(now, cook, now.world.agents[cook]?.residenceLocationId ?? undefined),
        call: (now) => ({
          name: 'go_to',
          args: { destination: now.world.agents[cook]?.residenceLocationId },
        }),
      },
      {
        who: cook,
        brings: '下锅了',
        reached: (now) => (now.world.agents[cook]?.inventory[GRAIN] ?? 0) < 3,
        call: () => tries('自家焖饭'),
        atFirst: () => ({ call: tries('熟食'), way: 'other-name', about: 'recipe_name' }),
      },
    ],
  };
}

/**
 * Somebody rents an empty shop of the town's, and first thinks it is the developers' to let. What they
 * offer would rent a flat of the developers' too: it is not the money that stops them.
 */
function rented(tenant: string, place_id: string, monthlyYuan: number): Deal {
  const lease = (state: State) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      ({ proposerId, legs }) =>
        proposerId === tenant &&
        legs.some((leg) => leg.kind === 'act' && leg.operation === 'place.rent'),
    );
  const rents = {
    template: 'rent',
    place_id,
    amount_yuan: monthlyYuan,
    every_days: 30,
    times: 1,
    text: '租下这间空铺，先放点货。',
  };
  return {
    ...SETTLED,
    name: '租镇上的空铺：先认错了房东，再向镇上租，镇长签了',
    steps: [
      {
        who: tenant,
        brings: '向镇上提出租铺面',
        reached: (now) => lease(now) !== undefined,
        call: () => ({ name: 'propose_agreement', args: rents }),
        atFirst: () => ({
          call: { name: 'propose_agreement', args: { ...rents, to_person: '开发商' } },
          way: 'other-name',
          about: 'to_person',
          value: place_id,
        }),
      },
      {
        who: 'mayor',
        brings: '镇长签了',
        reached: (now) => lease(now)?.status === 'accepted',
        written: (now) => new RegExp(`ref_id="${lease(now)?.id}", answer="accept"`, 'u'),
      },
    ],
  };
}
