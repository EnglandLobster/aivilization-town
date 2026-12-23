/**
 * Residents of the rehearsal who want the town to be bigger: one builds a shop that sells, one a
 * workshop that makes something, one a house with a tenant, each the whole way from a public
 * parcel; a fourth rents an empty shop of the town's. What a brief has to tell them (that something waits for the mayor, that they may build,
 * what a finished building is good for) they do as their own brief wrote it (`dealers.ts`).
 */
import {
  legalCapacityOf,
  type OpenSocietyManifest,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { builtPlaces, permitsOf, propertyRegistryOf, w3PropertyStateOf } from '@aivilization/world';
import { holderOf, isAt, type Deal, type Step } from './dealers';
import type { Call } from './follower';

type State = OpenSocietyRuntime['state'];

/** One more than will build: whoever becomes mayor may not grant land to themselves. */
const CANDIDATES = 5;
/** An empty shop of the town's. */
const TO_LET = 'county-furniture';
const SAVINGS_CENTS = 15_000_000;
const AREA_SQM = 40;
// One day to get the land and the permit, one for the work.
const BUILT = {
  hours: 48,
  fills: { max_budget_yuan: 80_000, amount_yuan: 5_000, firm_name: '新开的店' },
};
const wait: Call = { name: 'wait_until', args: { summary: '等着', until_time: '1 小时后' } };

/** Shopkeepers with one shop, those with the fullest shelves first. */
export function shopkeepers(world: State['world']): readonly string[] {
  const firms = Object.values(world.enterprises);
  const most = (firm: (typeof firms)[number]) => Math.max(0, ...Object.values(firm.inventory));
  return firms
    .filter((firm) => firm.placeId !== undefined)
    .filter((firm) => firms.filter((one) => one.ownerAgentId === firm.ownerAgentId).length === 1)
    .sort((a, b) => most(b) - most(a) || (a.enterpriseId < b.enterpriseId ? -1 : 1))
    .map((firm) => String(firm.ownerAgentId));
}

/** The town as founded, but those who may build have the savings for it. */
export function withSavingsToBuild(manifest: OpenSocietyManifest): OpenSocietyManifest {
  const world = manifest.initialWorld;
  if (world === undefined) return manifest;
  const builders = shopkeepers(world).slice(-CANDIDATES);
  const agents = { ...world.agents };
  for (const id of builders)
    agents[id] = { ...agents[id]!, balance: agents[id]!.balance + SAVINGS_CENTS };
  return {
    ...manifest,
    initialWorld: {
      ...world,
      agents,
      moneySupply: world.moneySupply + SAVINGS_CENTS * builders.length,
    },
  };
}

/** From a public parcel to a finished building one stands in. */
function building(
  who: string,
  parcelId: string,
  use: string,
): { readonly steps: readonly Step[]; readonly place: (state: State) => string | undefined } {
  const holds = (state: State) =>
    Object.values(propertyRegistryOf(state.world).records).some(
      (one) => one.parcelId === parcelId && one.rightKind === 'use-right' && one.holderId === who,
    );
  const asked = (state: State) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      (one) =>
        one.proposerId === who &&
        one.status === 'open' &&
        one.legs.some((leg) => leg.kind === 'act' && leg.operation === 'land.grant'),
    );
  const permit = (state: State) =>
    Object.values(permitsOf(state.world)).find((one) => one.parcelId === parcelId);
  const begun = (state: State) => {
    const { open = {}, completed = {} } = w3PropertyStateOf(state.world).construction ?? {};
    return [...Object.values(open), ...Object.values(completed)].some(
      (work) => work.parcelId === parcelId,
    );
  };
  const place = (state: State) =>
    builtPlaces(state.world).find((one) => one.parcelId === parcelId)?.locationId;
  const told = (state: State) => {
    const attention = state.residents[who]?.attention;
    const finished = `building-finished:${parcelId}`;
    return (
      attention?.delivered.includes(finished) === true ||
      attention?.pending.some((one) => `${one.type}:${one.key}` === finished) === true
    );
  };
  return {
    place,
    steps: [
      {
        who,
        brings: `申请 ${parcelId}`,
        reached: (state) => holds(state) || asked(state) !== undefined,
        call: () => ({
          name: 'manage_property',
          args: { action: 'land_grant', parcel_id: parcelId },
        }),
      },
      {
        who: 'mayor',
        brings: '镇长同意批地',
        reached: holds,
        written: (state) => new RegExp(`ref_id="${asked(state)?.id}", answer="accept"`, 'u'),
      },
      {
        who,
        brings: '申请许可',
        reached: (state) => permit(state) !== undefined,
        call: () => ({
          name: 'manage_property',
          args: {
            action: 'permit_apply',
            parcel_id: parcelId,
            building_use: use,
            area_sqm: AREA_SQM,
          },
        }),
      },
      {
        who: 'mayor',
        brings: '镇长批准许可',
        reached: (state) => permit(state)?.status === 'granted',
        written: (state) =>
          new RegExp(`permit_id="${permit(state)?.permitId}", decision="grant"`, 'u'),
      },
      {
        who,
        brings: '开工',
        reached: begun,
        written: () => new RegExp(`action="build", parcel_id="${parcelId}"`, 'u'),
      },
      {
        who,
        brings: '到期镇上自己完工，叫醒房主',
        reached: (state) => place(state) !== undefined && told(state),
        call: () => wait,
      },
      {
        who,
        brings: '到了新楼',
        reached: (state) => isAt(state, who, place(state)),
        call: (state) => ({ name: 'go_to', args: { destination: place(state)! } }),
      },
    ],
  };
}

function dealsFor(
  runtime: OpenSocietyRuntime,
  candidates: readonly string[],
  mayor: string,
): readonly Deal[] {
  const { state } = runtime;
  const isAdult = (id: string) => legalCapacityOf(state, id) === 'full';
  const [shopkeeper, maker, landlord, renter] = [...candidates].filter((id) => id !== mayor);
  const owners = new Set(Object.values(state.world.enterprises).map((e) => String(e.ownerAgentId)));
  const [passerBy, customer, tenant] = Object.keys(state.world.agents)
    .sort()
    .filter((id) => isAdult(id) && !owners.has(id))
    .slice(-3);
  if (renter === undefined || tenant === undefined) return [];
  const firmAt = (now: State, place: string | undefined) =>
    Object.values(now.world.enterprises).find(
      (one) => place !== undefined && one.placeId === place && one.status !== 'closed',
    );
  const opened = (who: string, place: (state: State) => string | undefined): Step => ({
    who,
    brings: '在新楼里开店',
    reached: (now) => firmAt(now, place(now)) !== undefined,
    written: (now) => new RegExp(`action="found".*place_id="${place(now)}"`, 'u'),
  });
  const buyIn = (
    who: string,
    place: (state: State) => string | undefined,
    commodity: string,
  ): Step => ({
    who,
    brings: `进了${commodity}`,
    reached: (now) => (firmAt(now, place(now))?.inventory[commodity] ?? 0) > 0,
    call: (now) => ({
      name: 'port_or_intertown_trade',
      args: {
        action: 'import',
        commodity,
        quantity: 20,
        as_enterprise_id: firmAt(now, place(now))!.enterpriseId,
      },
    }),
  });
  const shop = building(shopkeeper!, 'parcel-grant-centre-1', 'commercial');
  /** From an opened shop to its first sale. */
  const sells = (
    who: string,
    place: (state: State) => string | undefined,
    buyer: string,
  ): readonly Step[] => {
    const shelf = (now: State) =>
      Object.values(now.world.residentCommerce?.offers ?? {}).find(
        (offer) =>
          offer.active &&
          offer.placeId === place(now) &&
          offer.sellerAccount?.id === firmAt(now, place(now))?.enterpriseId &&
          (offer.shelf ?? 0) >= 1,
      );
    return [
      buyIn(who, place, '大米'),
      {
        who,
        brings: '货上了柜台',
        reached: (now) => shelf(now) !== undefined,
        call: (now) => ({
          name: 'set_shop_policy',
          args: {
            firm_id: firmAt(now, place(now))!.enterpriseId,
            skus: [{ commodity: '大米', retail_price_yuan: 7, target_shelf: 10 }],
          },
        }),
      },
      {
        who: buyer,
        brings: '客人到店',
        reached: (now) => isAt(now, buyer, place(now)),
        call: (now) => ({ name: 'go_to', args: { destination: place(now)! } }),
      },
      {
        who: buyer,
        brings: '卖出第一单',
        reached: (now) => (firmAt(now, place(now))?.cumulativeSales ?? 0) > 0,
        call: (now) => ({
          name: 'market_buy',
          args: { item_or_offer_id: shelf(now)!.id, quantity: 1 },
        }),
      },
    ];
  };
  const works = building(maker!, 'parcel-grant-east-1', 'industrial');
  const house = building(landlord!, 'parcel-grant-west-1', 'residential');
  const lease = (now: State) =>
    Object.values(now.agreements?.agreements ?? {}).find(
      (one) => one.proposerId === tenant && one.counterpartyId === landlord,
    );
  return [
    {
      ...BUILT,
      name: '盖商铺：从批地到卖出第一单',
      steps: [
        ...shop.steps,
        opened(shopkeeper!, shop.place),
        ...sells(shopkeeper!, shop.place, customer!),
      ],
    },
    {
      ...BUILT,
      name: '租空铺：从签约付租到卖出第一单',
      steps: [
        {
          who: renter,
          brings: '到了空铺',
          reached: (now) => isAt(now, renter, TO_LET),
          call: () => ({ name: 'go_to', args: { destination: TO_LET } }),
        },
        {
          who: renter,
          brings: '开店，付了第一个月租金',
          reached: (now) => {
            const { leases, currentLeaseByParcel, rentFacts } = now.w1!.leases;
            const firmId = firmAt(now, TO_LET)?.enterpriseId;
            return Object.values(currentLeaseByParcel).some(
              (id) =>
                leases[id]!.lesseeId === firmId &&
                rentFacts.some((fact) => fact.leaseId === id && fact.paid),
            );
          },
          call: () => ({
            name: 'manage_enterprise',
            args: {
              action: 'found',
              firm_name: '租来的店',
              amount_yuan: 5_000,
              industry_tag: 'retail',
              place_id: TO_LET,
            },
          }),
        },
        ...sells(renter, () => TO_LET, passerBy!),
      ],
    },
    {
      ...BUILT,
      name: '盖厂房：从批地到出第一批货',
      steps: [
        ...works.steps,
        opened(maker!, works.place),
        {
          who: maker!,
          brings: '定下产线',
          reached: (now) => firmAt(now, works.place(now))?.productionRecipeId === 'make-tofu',
          call: (now) => ({
            name: 'manage_enterprise',
            args: {
              action: 'set_line',
              firm_id: firmAt(now, works.place(now))!.enterpriseId,
              recipe_id: 'make-tofu',
            },
          }),
        },
        ...['大豆', '电', '包装耗材', '运输服务'].map((good) => buyIn(maker!, works.place, good)),
        {
          who: maker!,
          brings: '出第一批货',
          reached: (now) =>
            (firmAt(now, works.place(now))?.inventory['豆腐'] ?? 0) > 0 ||
            Object.values(now.world.residentCommerce?.offers ?? {}).some(
              (offer) =>
                offer.sellerAccount?.id === firmAt(now, works.place(now))?.enterpriseId &&
                (offer.shelf ?? 0) > 0,
            ),
          call: (now) => ({
            name: 'work_shift',
            args: {
              action: 'start',
              firm_id: firmAt(now, works.place(now))!.enterpriseId,
              hours: 1,
            },
          }),
        },
      ],
    },
    {
      ...BUILT,
      name: '盖住宅：从批地到租客搬进来',
      steps: [
        ...house.steps,
        {
          who: tenant,
          brings: '租客来看房',
          reached: (now) => isAt(now, tenant, house.place(now)),
          call: (now) => ({ name: 'go_to', args: { destination: house.place(now)! } }),
        },
        {
          who: tenant,
          brings: '租客提出租约',
          reached: (now) => lease(now) !== undefined,
          call: (now) => ({
            name: 'propose_agreement',
            args: {
              to_person: landlord!,
              template: 'rent',
              text: '租您新房一间，一个月二十块。',
              price_yuan: 20,
              start_time: '1 小时后',
              until_time: '30 天后',
              place_id: house.place(now)!,
            },
          }),
        },
        {
          who: landlord!,
          brings: '房主答应',
          reached: (now) => lease(now)?.status === 'accepted',
          written: (now) => new RegExp(`ref_id="${lease(now)?.id}", answer="accept"`, 'u'),
        },
        {
          who: tenant,
          brings: '租客搬进来',
          reached: (now) => now.world.agents[tenant]?.residenceLocationId === house.place(now),
          call: (now) => ({
            name: 'manage_property',
            args: { action: 'home_move', place_id: house.place(now)! },
          }),
        },
      ],
    },
  ];
}

/** Those who build or rent, and their deals, from when there is a mayor to ask. */
export function buildersOf(runtime: OpenSocietyRuntime): () => readonly Deal[] {
  const candidates = shopkeepers(runtime.state.world).slice(-CANDIDATES);
  let deals: readonly Deal[] = [];
  return () => {
    const mayor = holderOf(runtime.state, 'mayor');
    if (deals.length === 0 && mayor !== undefined) deals = dealsFor(runtime, candidates, mayor);
    return deals;
  };
}
