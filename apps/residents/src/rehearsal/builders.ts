/**
 * Residents of the rehearsal who want the town to be bigger. One goes from a public parcel to a
 * site where somebody they hired has been paid for the first day. A house takes ten people more
 * than a week, so three others have a building left standing nearly done (`standing.ts`): they
 * hire, finish it and make it a shop that sells, a workshop that makes something, a house with a
 * tenant. A fifth rents an empty shop of the town's. What a brief has to tell them (that something waits for the mayor, that they may build,
 * what a finished building is good for) they do as their own brief wrote it (`dealers.ts`).
 */
import {
  fittingTypes,
  legalCapacityOf,
  publishedParcel,
  withStandingBuildings,
  type StandingBuilding,
  type OpenSocietyManifest,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import {
  builtPlaces,
  comingTo,
  permitsOf,
  propertyRegistryOf,
  siteOnParcel,
} from '@aivilization/world';
import { holderOf, isAt, type Deal, type Step } from './dealers';

type State = OpenSocietyRuntime['state'];

/** One more than will build: whoever becomes mayor may not grant land to themselves. */
const CANDIDATES = 6;
/** An empty shop of the town's. */
const TO_LET = 'county-shop-1';
const SAVINGS_CENTS = 15_000_000;
const LOTS = {
  shop: 'parcel-grant-centre-1',
  works: 'parcel-grant-east-1',
  house: 'parcel-grant-west-1',
  land: 'parcel-grant-west-2',
} as const;
const BUILT = {
  hours: 48,
  fills: {
    budget_yuan: 70_000,
    daily_wage_yuan: 170,
    open_slots: 2,
    buy_from: 'cheapest',
    amount_yuan: 5_000,
    firm_name: '新开的店',
  },
};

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

/** Those who build, each with what they build; one more than do: a mayor cannot grant land to himself. */
const candidatesIn = (world: State['world']) => shopkeepers(world).slice(-CANDIDATES);

/** The town as founded, but those who may build have the savings, and three a building begun. */
export function withBuildings(manifest: OpenSocietyManifest): OpenSocietyManifest {
  const world = manifest.initialWorld;
  if (world === undefined) return manifest;
  const builders = candidatesIn(world);
  const agents = { ...world.agents };
  for (const id of builders)
    agents[id] = { ...agents[id]!, balance: agents[id]!.balance + SAVINGS_CENTS };
  const [shopkeeper, maker, landlord] = builders;
  const begun = (ownerId: string | undefined, parcelId: string, use: StandingBuilding['use']) =>
    ownerId === undefined ? [] : [{ ownerId, parcelId, use, hoursLeft: 6 }];
  return withStandingBuildings(
    {
      ...manifest,
      initialWorld: {
        ...world,
        agents,
        moneySupply: world.moneySupply + SAVINGS_CENTS * builders.length,
      },
    },
    [
      ...begun(shopkeeper, LOTS.shop, 'commercial'),
      ...begun(maker, LOTS.works, 'industrial'),
      ...begun(landlord, LOTS.house, 'residential'),
    ],
  );
}

/** Somebody hired for a site: they apply, come and work, as their brief says. */
function hired(hand: string, parcelId: string): readonly Step[] {
  const site = (state: State) => siteOnParcel(state.world, parcelId);
  const crew = (state: State) => site(state)?.enterpriseId ?? '';
  const over = (state: State) => builtPlaces(state.world).some((one) => one.parcelId === parcelId);
  return [
    {
      who: hand,
      brings: '工地招到人',
      reached: (state) =>
        over(state) ||
        state.world.enterprises[crew(state)]?.employeeAgentIds.some((id) => id === hand) === true,
      call: (state) => ({
        name: 'job_employment',
        args: { action: 'apply', firm_id: crew(state) },
      }),
    },
    {
      who: hand,
      brings: '到了工地',
      reached: (state) => over(state) || isAt(state, hand, site(state)?.place.locationId),
      written: (state) =>
        new RegExp(`go_to\\(destination="${site(state)?.place.locationId}"\\)`, 'u'),
    },
  ];
}
/** Their work on it, called as their brief writes it, until `reached`. */
const works = (hand: string, brings: string, reached: (state: State) => boolean): Step => ({
  who: hand,
  brings,
  reached,
  written: () => /^work_shift\(action="start", firm_id="crew-/u,
});

/** From a public parcel to a site where the first day's work is done and paid. */
function begins(who: string, hand: string, parcelId: string, houseType: string): readonly Step[] {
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
  const site = (state: State) => siteOnParcel(state.world, parcelId);
  return [
    {
      who,
      brings: `申请 ${parcelId}`,
      reached: (state) => holds(state) || asked(state) !== undefined,
      call: () => ({
        name: 'build_on_land',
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
        name: 'build_on_land',
        args: {
          action: 'permit_apply',
          parcel_id: parcelId,
          house_type: houseType,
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
    startsOn(who, parcelId),
    ...hired(hand, parcelId),
    works(hand, '第一个人的工钱到手，楼长高了', (state) => {
      const { workedMs = 0, enterpriseId = '' } = site(state) ?? {};
      const firm = state.world.enterprises[enterpriseId];
      return workedMs > 0 && (firm?.cumulativeWages ?? 0) > 0;
    }),
  ];
}

/** The holder has it built, by the call their brief wrote. */
const startsOn = (who: string, parcelId: string): Step => ({
  who,
  brings: '开工',
  reached: (state) => {
    const { enterpriseId = '' } = siteOnParcel(state.world, parcelId) ?? {};
    return state.world.enterprises[enterpriseId] !== undefined;
  },
  written: () => new RegExp(`action="build", parcel_id="${parcelId}"`, 'u'),
});

/** From a building left standing to a finished one its owner stands in. */
function building(
  who: string,
  hand: string,
  parcelId: string,
): { readonly steps: readonly Step[]; readonly place: (state: State) => string | undefined } {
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
      startsOn(who, parcelId),
      ...hired(hand, parcelId),
      works(hand, '干完就完工，叫醒房主', (state) => place(state) !== undefined && told(state)),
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
  const { state, townDefinition: town } = runtime;
  const isAdult = (id: string) => legalCapacityOf(state, id) === 'full';
  const [shopkeeper, maker, landlord, ...others] = candidates;
  const [renter, settler] = others.filter((id) => id !== mayor);
  const owners = new Set(Object.values(state.world.enterprises).map((e) => String(e.ownerAgentId)));
  const [passerBy, customer, tenant] = Object.keys(state.world.agents)
    .sort()
    .filter((id) => isAdult(id) && !owners.has(id))
    .slice(-3);
  const hands = Object.keys(state.world.agents)
    .sort()
    .filter((id) => isAdult(id) && !owners.has(id) && state.world.agents[id]!.job === null)
    .filter((id) => ![passerBy, customer, tenant].includes(id))
    // The first of them is hired by a shopkeeper (`dealsOf`).
    .slice(1, 5);
  if (renter === undefined || settler === undefined || tenant === undefined || hands.length < 4)
    return [];
  const [atShop, atWorks, atHouse, atLand] = hands as [string, string, string, string];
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
    call: (now) => {
      const { enterpriseId } = firmAt(now, place(now))!;
      return comingTo(now.world, enterpriseId)[commodity] !== undefined
        ? undefined
        : {
            name: 'port_trade',
            args: {
              action: 'import',
              commodity,
              quantity: 20,
              as_enterprise_id: enterpriseId,
            },
          };
    },
  });
  const shop = building(shopkeeper!, atShop, LOTS.shop);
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
  const workshop = building(maker!, atWorks, LOTS.works);
  const house = building(landlord!, atHouse, LOTS.house);
  const lease = (now: State) =>
    Object.values(now.agreements?.agreements ?? {}).find(
      (one) => one.proposerId === tenant && one.counterpartyIds[0] === landlord,
    );
  return [
    {
      ...BUILT,
      name: '盖房：从批地到发出第一天工钱',
      steps: begins(
        settler,
        atLand,
        LOTS.land,
        fittingTypes(town, publishedParcel(town, LOTS.land)!, 'residential')[0]!.houseTypeId,
      ),
    },
    {
      ...BUILT,
      name: '盖商铺：从接着盖到卖出第一单',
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
      name: '盖厂房：从接着盖到出第一批货',
      steps: [
        ...workshop.steps,
        opened(maker!, workshop.place),
        {
          who: maker!,
          brings: '定下产线',
          reached: (now) => firmAt(now, workshop.place(now))?.productionRecipeId === 'make-tofu',
          call: (now) => ({
            name: 'manage_enterprise',
            args: {
              action: 'set_line',
              firm_id: firmAt(now, workshop.place(now))!.enterpriseId,
              recipe_id: 'make-tofu',
            },
          }),
        },
        ...['大豆', '电', '包装耗材', '运输服务'].map((good) =>
          buyIn(maker!, workshop.place, good),
        ),
        {
          who: maker!,
          brings: '出第一批货',
          reached: (now) =>
            (firmAt(now, workshop.place(now))?.inventory['豆腐'] ?? 0) > 0 ||
            Object.values(now.world.residentCommerce?.offers ?? {}).some(
              (offer) =>
                offer.sellerAccount?.id === firmAt(now, workshop.place(now))?.enterpriseId &&
                (offer.shelf ?? 0) > 0,
            ),
          call: (now) => ({
            name: 'work_shift',
            args: {
              action: 'start',
              firm_id: firmAt(now, workshop.place(now))!.enterpriseId,
              hours: 1,
            },
          }),
        },
      ],
    },
    {
      ...BUILT,
      name: '盖住宅：从接着盖到租客搬进来',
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
              my_side: 'pay',
              text: '租您新房一间，一个月二十块。',
              amount_yuan: 20,
              due_time: '1 小时后',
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
